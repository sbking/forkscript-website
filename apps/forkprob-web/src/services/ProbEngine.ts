/**
 * The inference engine as a service. Every run compiles the model's TypeScript with `TypeScriptStripper`, appends it
 * to the guest engine (`prob.guest.bundle.ts`) and runs both in a fresh ForkScript VM, so the bundled models and an
 * edited one take exactly the same path.
 *
 * In the browser runs go to a Web Worker over the shared `WorkerChannel`, so a long enumeration never blocks the page
 * and a superseded run is cancelled there. The server's render, the tests, and a page without Workers run inline.
 */
import {
  type ModelCompileError,
  makeGuestRuntime,
  TypeScriptStripper,
  type VmError,
} from "@forkscript-website/forkscript-runtime"
import { makeWorkerChannel, type WorkerPort } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Clock, Context, Effect, Layer, Schema } from "effect"

import type { DemoId } from "../domain/Demos.ts"
import { modelInputOf } from "../domain/Demos.ts"
import { EngineReport, InferenceFailed, type InferenceRun } from "../domain/Engine.ts"
import { InferenceProtocol, type InferRequest } from "../domain/Inference.ts"
import {
  bayesModelSource,
  probEngineSource,
  sonarModelSource,
  trueskillModelSource,
  wordleModelSource,
} from "../guest/prob.guest.bundle.ts"

/** The bundled TypeScript of each demo's model: what the Live Model editor opens with. */
export const bundledModelSource: Record<DemoId, string> = {
  wordle: wordleModelSource,
  sonar: sonarModelSource,
  bayes: bayesModelSource,
  trueskill: trueskillModelSource,
}

/** The engine's lines: the model's line 1 is this many lines plus two into the program. */
const engineLines = probEngineSource.split("\n").length

/** How long one run may take, and how large its report may grow. */
const RunBudget = { timeout: "25 seconds", maxOutputBytes: 8 * 1024 * 1024 } as const

/** The model line a VM diagnostic points at, or `null` when it points into the engine. */
export const modelLineOf = (programLine: number, modelLines: number): number | null => {
  const line = programLine - engineLines - 1
  return line >= 1 && line <= modelLines ? line : null
}

const compileFailure = (error: ModelCompileError): InferenceFailed =>
  new InferenceFailed({
    message: error.message,
    line: error._tag === "MissingModelExportError" ? null : (error.location?.line ?? null),
  })

const vmFailure =
  (modelLines: number) =>
  (error: VmError): InferenceFailed => {
    if (error._tag === "VmBudgetExceededError") {
      return new InferenceFailed({
        message:
          error.budget === "time"
            ? "The model ran past its 25 second budget. Fewer choices, or a sampling handler, will finish sooner."
            : "The model's report outgrew the output budget.",
        line: null,
      })
    }
    const line = error.location === undefined ? null : modelLineOf(error.location.line, modelLines)
    // The VM appends the program's own "(line N, col M)": the banner shows the model's line instead.
    const message = error.message.replace(/\s*\(line \d+, col \d+\)\s*$/, "")
    return new InferenceFailed({ message: `${error.kind}: ${message}`, line })
  }

const decodeReport = Schema.decodeUnknownEffect(EngineReport)

export interface ProbEngineShape {
  /** Where runs happen. */
  readonly kind: "worker" | "inline"
  /** Compiles and runs one request. */
  readonly run: (request: InferRequest) => Effect.Effect<InferenceRun, InferenceFailed>
}

/** Runs requests in this thread. */
export const makeInlineEngine = Effect.gen(function* () {
  const stripper = yield* TypeScriptStripper
  const run = Effect.fn("ProbEngine.run", { attributes: { kind: "inline" } })(function* (request: InferRequest) {
    yield* Effect.annotateCurrentSpan({ demo: request.input._tag, mode: request.mode, edited: request.source !== null })
    const started = yield* Clock.currentTimeMillis
    const source = request.source ?? bundledModelSource[request.input._tag]
    const factory = yield* stripper.modelFactory(source).pipe(Effect.mapError(compileFailure))
    // The engine calls the factory inside each handled world, so a model's module-level state is per world.
    const program =
      `${probEngineSource}\nconst __forkprobModelFactory = (${factory.source});\n` +
      "return runInference(__forkprobModelFactory, request)"
    const runtime = makeGuestRuntime({ timeout: RunBudget.timeout, maxOutputBytes: RunBudget.maxOutputBytes })
    const modelInput = modelInputOf(request.input)
    const value = yield* runtime
      .execute(program, {
        bindings: {
          request: {
            mode: request.mode,
            input: modelInput,
            samples: request.samples,
            particles: request.particles,
            seed: request.seed,
          },
        },
      })
      .pipe(Effect.mapError(vmFailure(source.split("\n").length)))
    const report = yield* decodeReport(value).pipe(
      Effect.mapError(
        (error) =>
          new InferenceFailed({
            message: `The model's result can't be reported: ${error.message.split("\n")[0] ?? "not JSON data"}`,
            line: null,
          })
      )
    )
    const ended = yield* Clock.currentTimeMillis
    return {
      demo: request.input._tag,
      inputKey: JSON.stringify(modelInput),
      report,
      elapsedMs: Math.max(0, ended - started),
      edited: request.source !== null,
      source: request.source,
    } satisfies InferenceRun
  })
  return { kind: "inline", run } satisfies ProbEngineShape
})

/** Runs requests in a Web Worker for the caller's Scope, falling back to `inline` when no worker can start. */
export const makeWorkerEngine = (spawn: () => WorkerPort, inline: ProbEngineShape) =>
  Effect.gen(function* () {
    const channel = yield* makeWorkerChannel(InferenceProtocol, spawn, { name: "inference" })
    const run = Effect.fn("ProbEngine.run", { attributes: { kind: "worker" } })(function* (request: InferRequest) {
      return yield* channel
        .call("Infer", request)
        .pipe(
          Effect.catchTag("WorkerChannelError", (error) =>
            error.reason === "SpawnFailed"
              ? inline.run(request)
              : Effect.fail(
                  new InferenceFailed({ message: `The inference worker failed: ${error.message}`, line: null })
                )
          )
        )
    })
    return { kind: "worker", run } satisfies ProbEngineShape
  })

export class ProbEngine extends Context.Service<ProbEngine, ProbEngineShape>()(
  "@forkscript-website/forkprob-web/ProbEngine"
) {
  /** Runs in this thread: the server's render, the tests, and the worker itself. */
  static readonly layerInline: Layer.Layer<ProbEngine> = Layer.effect(ProbEngine, makeInlineEngine).pipe(
    Layer.provide(TypeScriptStripper.layer)
  )

  /** Runs in Web Workers made by `spawn`, or inline where Workers are unavailable. The worker ends with the Layer. */
  static readonly layerBrowser = (spawn: () => WorkerPort): Layer.Layer<ProbEngine> =>
    Layer.effect(
      ProbEngine,
      Effect.gen(function* () {
        const inline = yield* makeInlineEngine
        if (typeof Worker === "undefined") return inline
        return yield* makeWorkerEngine(spawn, inline).pipe(
          Effect.catchTag("WorkerChannelError", () => Effect.succeed(inline))
        )
      })
    ).pipe(Layer.provide(TypeScriptStripper.layer))
}
