import { makeGuestRuntime, TypeScriptStripper } from "@forkscript-website/forkscript-runtime"
import type { ModelCompileError, VmError } from "@forkscript-website/forkscript-runtime"
import { makeWorkerChannel } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import type { WorkerPort } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Predicate, Clock, Context, Effect, Layer, Schema } from "effect"

import type { DemoId } from "../domain/demos.ts"
import { modelInputOf } from "../domain/demos.ts"
import { EngineReportSchema, InferenceFailed } from "../domain/engine.ts"
import type { InferenceRun } from "../domain/engine.ts"
import { InferenceProtocol } from "../domain/inference.ts"
import type { InferRequest } from "../domain/inference.ts"
import {
  bayesModelSource,
  probEngineSource,
  sonarModelSource,
  trueskillModelSource,
  wordleModelSource,
} from "../guest/prob.guest.bundle.ts"

export const bundledModelSource: Record<DemoId, string> = {
  wordle: wordleModelSource,
  sonar: sonarModelSource,
  bayes: bayesModelSource,
  trueskill: trueskillModelSource,
}

const engineLines = probEngineSource.split("\n").length

const RunBudget = { timeout: "25 seconds", maxOutputBytes: 8 * 1024 * 1024 } as const

export const modelLineOf = (programLine: number, modelLines: number): number | null => {
  const line = programLine - engineLines - 1

  return line >= 1 && line <= modelLines ? line : null
}

const compileFailure = (error: ModelCompileError): InferenceFailed =>
  new InferenceFailed({
    message: error.message,
    line: Predicate.isTagged(error, "MissingModelExportError") ? null : (error.location?.line ?? null),
  })

const vmFailure =
  (modelLines: number) =>
  (error: VmError): InferenceFailed => {
    if (Predicate.isTagged(error, "VmBudgetExceededError")) {
      return new InferenceFailed({
        message:
          error.budget === "time"
            ? "The model ran past its 25 second budget. Fewer choices, or a sampling handler, will finish sooner."
            : "The model's report outgrew the output budget.",
        line: null,
      })
    }

    const line = error.location === undefined ? null : modelLineOf(error.location.line, modelLines)
    const message = error.message.replace(/\s*\(line \d+, col \d+\)\s*$/u, "")

    return new InferenceFailed({ message: `${error.kind}: ${message}`, line })
  }

const decodeReport = Schema.decodeUnknownEffect(EngineReportSchema)

export interface InferenceEngine {
  readonly kind: "worker" | "inline"
  readonly run: (request: InferRequest) => Effect.Effect<InferenceRun, InferenceFailed>
}

export const makeInlineEngine = Effect.gen(function* makeInlineEngine() {
  const stripper = yield* TypeScriptStripper

  const run = Effect.fn("ProbEngine.run", { attributes: { kind: "inline" } })(function* run(request: InferRequest) {
    yield* Effect.annotateCurrentSpan({ demo: request.input._tag, mode: request.mode, edited: request.source !== null })
    const started = yield* Clock.currentTimeMillis
    const source = request.source ?? bundledModelSource[request.input._tag]
    const factory = yield* stripper.modelFactory(source).pipe(Effect.mapError(compileFailure))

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

  return { kind: "inline", run } satisfies InferenceEngine
})

export const makeWorkerEngine = (spawn: () => WorkerPort, inline: InferenceEngine) =>
  Effect.gen(function* runMakeWorkerEngine() {
    const channel = yield* makeWorkerChannel(InferenceProtocol, spawn, { name: "inference" })

    const run = Effect.fn("ProbEngine.run", { attributes: { kind: "worker" } })(function* run(request: InferRequest) {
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

    return { kind: "worker", run } satisfies InferenceEngine
  })

export class ProbEngine extends Context.Service<ProbEngine, InferenceEngine>()(
  "@forkscript-website/forkprob-web/ProbEngine"
) {
  static readonly layerInline = Layer.effect(
    ProbEngine,
    makeInlineEngine.pipe(Effect.provide(TypeScriptStripper.layer))
  )

  static readonly layerBrowser = (spawn: () => WorkerPort): Layer.Layer<ProbEngine> =>
    Layer.effect(
      ProbEngine,
      Effect.gen(function* run() {
        const inline = yield* makeInlineEngine

        if (!("Worker" in globalThis)) {
          return inline
        }

        return yield* makeWorkerEngine(spawn, inline).pipe(
          Effect.catchTag("WorkerChannelError", () => Effect.succeed(inline))
        )
      })
    ).pipe(Layer.provide(TypeScriptStripper.layer))
}
