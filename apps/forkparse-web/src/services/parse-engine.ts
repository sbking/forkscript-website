import { makeGuestRuntime } from "@forkscript-website/forkscript-runtime"
import type { VmError } from "@forkscript-website/forkscript-runtime"
import { isTerminalWorkerChannelError, makeWorkerChannel } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import type { WorkerPort, WorkerPortEvent } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Clock, Context, Effect, Layer, Predicate, Schema } from "effect"

import { GuestOutcomeSchema, ParseFailed, ParseProtocol } from "../domain/parse.ts"
import type { ParseRequest, ParseRun } from "../domain/parse.ts"
import { parseEngineSource } from "../guest/parse.guest.bundle.ts"

const RunBudget = { timeout: "20 seconds", maxOutputBytes: 8 * 1024 * 1024 } as const

const program = `${parseEngineSource}\nreturn runParse(request)`

const vmFailure = (error: VmError): ParseFailed => {
  if (Predicate.isTagged(error, "VmBudgetExceededError")) {
    return new ParseFailed({
      message:
        error.budget === "time"
          ? "The parse ran past its 20 second budget."
          : "The parse's report outgrew the output budget.",
      line: null,
    })
  }

  const message = error.message.replace(/\s*\(line \d+, col \d+\)\s*$/u, "")

  return new ParseFailed({ message: `${error.kind}: ${message}`, line: null })
}

const decodeOutcome = Schema.decodeUnknownEffect(GuestOutcomeSchema)

export interface ParseExecutor {
  readonly kind: "worker" | "inline"
  readonly run: (request: ParseRequest) => Effect.Effect<ParseRun, ParseFailed>
}

export const makeInlineEngine: Effect.Effect<ParseExecutor> = Effect.sync(() => {
  const run = Effect.fn("ParseEngine.run", { attributes: { kind: "inline" } })(function* run(request: ParseRequest) {
    yield* Effect.annotateCurrentSpan({ specimen: request.input._tag, maxBranches: request.maxBranches })
    const started = yield* Clock.currentTimeMillis
    const runtime = makeGuestRuntime({ timeout: RunBudget.timeout, maxOutputBytes: RunBudget.maxOutputBytes })

    const value = yield* runtime
      .execute(program, {
        bindings: { request: { input: { ...request.input }, maxBranches: request.maxBranches } },
      })
      .pipe(Effect.mapError(vmFailure))

    const outcome = yield* decodeOutcome(value).pipe(
      Effect.mapError(
        (error) =>
          new ParseFailed({
            message: `The parse result is incomplete. ${error.message.split("\n")[0] ?? "not JSON data"}`,
            line: null,
          })
      )
    )

    if (Predicate.isTagged(outcome, "Diagnostic")) {
      return yield* new ParseFailed({ message: outcome.message, line: outcome.line })
    }

    const ended = yield* Clock.currentTimeMillis

    return {
      specimen: request.input._tag,
      report: outcome.report,
      elapsedMs: Math.max(0, ended - started),
    } satisfies ParseRun
  })

  return { kind: "inline", run } satisfies ParseExecutor
})

export const makeWorkerEngine = (spawn: () => WorkerPort, inline: ParseExecutor) =>
  Effect.gen(function* connectWorker() {
    let sawReady = false

    const onReady = (event: WorkerPortEvent) => {
      if (Predicate.isTagged(event.data, "Ready")) {
        sawReady = true
      }
    }

    const observed = (): WorkerPort => {
      const port = spawn()
      port.addEventListener("message", onReady)

      return {
        postMessage: (message) => {
          port.postMessage(message)
        },
        terminate: () => {
          port.removeEventListener("message", onReady)
          port.terminate()
        },
        addEventListener: (type, listener) => {
          port.addEventListener(type, listener)
        },
        removeEventListener: (type, listener) => {
          port.removeEventListener(type, listener)
        },
      }
    }

    const channel = yield* makeWorkerChannel(ParseProtocol, observed, { name: "parse" })

    const run = Effect.fn("ParseEngine.run", { attributes: { kind: "worker" } })(function* run(request: ParseRequest) {
      return yield* channel
        .call("Parse", request)
        .pipe(
          Effect.catchTag("WorkerChannelError", (error) =>
            !sawReady && isTerminalWorkerChannelError(error)
              ? inline.run(request)
              : Effect.fail(new ParseFailed({ message: `The parse stopped: ${error.message}`, line: null }))
          )
        )
    })

    return { kind: "worker", run } satisfies ParseExecutor
  })

export class ParseEngine extends Context.Service<ParseEngine, ParseExecutor>()(
  "@forkscript-website/forkparse-web/parse-engine"
) {
  static readonly layerInline: Layer.Layer<ParseEngine> = Layer.effect(ParseEngine, makeInlineEngine)

  static readonly layerBrowser = (spawn: () => WorkerPort): Layer.Layer<ParseEngine> =>
    Layer.effect(
      ParseEngine,
      Effect.gen(function* layerBrowser() {
        const inline = yield* makeInlineEngine

        if (!("Worker" in globalThis)) {
          return inline
        }

        return yield* makeWorkerEngine(spawn, inline).pipe(
          Effect.catchTag("WorkerChannelError", () => Effect.succeed(inline))
        )
      })
    )
}
