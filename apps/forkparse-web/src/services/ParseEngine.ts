/**
 * The parse engine as a service. Every run appends `return runParse(request)` to the guest engine
 * (`parse.guest.bundle.ts`) and runs it in a fresh ForkScript VM, so the bundled grammars and an edited one take
 * exactly the same path.
 *
 * In the browser runs go to a Web Worker over the shared `WorkerChannel`, so a catastrophic regex never blocks the
 * page and a superseded run is cancelled there. The server's render, the tests, and a page without Workers run inline.
 */
import { makeGuestRuntime, type VmError } from "@forkscript-website/forkscript-runtime"
import {
  isTerminalWorkerChannelError,
  makeWorkerChannel,
  type WorkerPort,
  type WorkerPortEvent,
} from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Clock, Context, Effect, Layer, Schema } from "effect"

import { GuestOutcome, ParseFailed, ParseProtocol, type ParseRequest, type ParseRun } from "../domain/Parse.ts"
import { parseEngineSource } from "../guest/parse.guest.bundle.ts"

/** How long one run may take, and how large its report may grow. */
const RunBudget = { timeout: "20 seconds", maxOutputBytes: 8 * 1024 * 1024 } as const

const program = `${parseEngineSource}\nreturn runParse(request)`

const vmFailure = (error: VmError): ParseFailed => {
  if (error._tag === "VmBudgetExceededError") {
    return new ParseFailed({
      message:
        error.budget === "time"
          ? "The parse ran past its 20 second budget."
          : "The parse's report outgrew the output budget.",
      line: null,
    })
  }
  const message = error.message.replace(/\s*\(line \d+, col \d+\)\s*$/, "")
  return new ParseFailed({ message: `${error.kind}: ${message}`, line: null })
}

const decodeOutcome = Schema.decodeUnknownEffect(GuestOutcome)

export interface ParseEngineShape {
  /** Where runs happen. */
  readonly kind: "worker" | "inline"
  /** Runs one request in a fresh VM. */
  readonly run: (request: ParseRequest) => Effect.Effect<ParseRun, ParseFailed>
}

/** Runs requests in this thread. */
export const makeInlineEngine: Effect.Effect<ParseEngineShape> = Effect.sync(() => {
  const run = Effect.fn("ParseEngine.run", { attributes: { kind: "inline" } })(function* (request: ParseRequest) {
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
            message: `The engine's report can't be read: ${error.message.split("\n")[0] ?? "not JSON data"}`,
            line: null,
          })
      )
    )
    if (outcome._tag === "Diagnostic") {
      return yield* new ParseFailed({ message: outcome.message, line: outcome.line })
    }
    const ended = yield* Clock.currentTimeMillis
    return {
      specimen: request.input._tag,
      report: outcome.report,
      elapsedMs: Math.max(0, ended - started),
    } satisfies ParseRun
  })
  return { kind: "inline", run } satisfies ParseEngineShape
})

/**
 * Runs requests in a Web Worker for the caller's Scope.
 *
 * Until the worker has said `Ready`, a worker that can't start (no Worker support, a script that fails to load or
 * throws on startup) is no worker at all: runs fall back to `inline`. Once it has said `Ready`, the channel's terminal
 * failure is sticky: a worker that crashes, even before the first run, fails every later run with `ParseFailed`,
 * rather than quietly moving a catastrophic search onto the page's thread.
 *
 * `Ready` is observed on the port itself, synchronously, ahead of the channel's own listener, so no run can see the
 * channel's failure without also seeing whether the worker ever started.
 */
export const makeWorkerEngine = (spawn: () => WorkerPort, inline: ParseEngineShape) =>
  Effect.gen(function* () {
    /** Whether this worker has ever said `Ready`: from then on its failures are the page's to report. */
    let sawReady = false
    const observed = (): WorkerPort => {
      const port = spawn()
      const onReady = (event: WorkerPortEvent) => {
        if (isReadyMessage(event.data)) sawReady = true
      }
      port.addEventListener("message", onReady)
      return {
        postMessage: (message) => port.postMessage(message),
        terminate: () => {
          port.removeEventListener("message", onReady)
          port.terminate()
        },
        addEventListener: (type, listener) => port.addEventListener(type, listener),
        removeEventListener: (type, listener) => port.removeEventListener(type, listener),
      }
    }
    const channel = yield* makeWorkerChannel(ParseProtocol, observed, { name: "parse" })
    const run = Effect.fn("ParseEngine.run", { attributes: { kind: "worker" } })(function* (request: ParseRequest) {
      return yield* channel.call("Parse", request).pipe(
        Effect.catchTag("WorkerChannelError", (error) =>
          // Never Ready: the worker couldn't start (a script that failed to load, a crash on startup). Run here instead.
          !sawReady && isTerminalWorkerChannelError(error)
            ? inline.run(request)
            : Effect.fail(new ParseFailed({ message: `The parse worker failed: ${error.message}`, line: null }))
        )
      )
    })
    return { kind: "worker", run } satisfies ParseEngineShape
  })

/** The worker endpoint's `{ _tag: "Ready" }` announcement. */
const isReadyMessage = (data: unknown): boolean =>
  typeof data === "object" && data !== null && "_tag" in data && data._tag === "Ready"

export class ParseEngine extends Context.Service<ParseEngine, ParseEngineShape>()(
  "@forkscript-website/forkparse-web/ParseEngine"
) {
  /** Runs in this thread: the server's render, the tests, and the worker itself. */
  static readonly layerInline: Layer.Layer<ParseEngine> = Layer.effect(ParseEngine, makeInlineEngine)

  /** Runs in Web Workers made by `spawn`, or inline where Workers are unavailable. The worker ends with the Layer. */
  static readonly layerBrowser = (spawn: () => WorkerPort): Layer.Layer<ParseEngine> =>
    Layer.effect(
      ParseEngine,
      Effect.gen(function* () {
        const inline = yield* makeInlineEngine
        if (typeof Worker === "undefined") return inline
        return yield* makeWorkerEngine(spawn, inline).pipe(
          Effect.catchTag("WorkerChannelError", () => Effect.succeed(inline))
        )
      })
    )
}
