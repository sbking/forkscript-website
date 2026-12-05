/**
 * The simulation engine as a service: compile the policy, run the guest program on a ForkScript VM, decode its report.
 *
 * - `layerInline(kind)` runs the TypeScript VM in this thread: the browser worker itself, the tests, and the
 *   server when the Rust runner isn't built.
 * - `SimEngineServer.layerServer` (its own module, so no browser bundle carries the child-process code) runs a request
 *   that asks for the Rust VM on the `forksim-rust-runner` binary. A bundled template falls back to the server's
 *   TypeScript VM; an edited policy never runs in the server's process.
 * - `layerBrowser(spawn, apiUrl)` posts Rust requests to the server's `api/run`, and runs TypeScript requests in a
 *   dedicated Web Worker over the shared `WorkerChannel`; an unreachable API, or a server that refused an edited
 *   policy because it has no working Rust runner, falls back to the worker. Without a worker (no `Worker` in the
 *   page, or one that wouldn't start), a bundled template still runs inline, but an edited policy is never run on
 *   the page's main thread: it fails with a typed `engine` failure instead.
 *
 * Every path ends in the same `settleSim`, so a run's report, timeout and line-mapped diagnostics read the same
 * whichever VM produced them.
 */
import {
  makeGuestRuntime,
  TypeScriptStripper,
  type VmError,
  type VmResult,
} from "@forkscript-website/forkscript-runtime"
import {
  isTerminalWorkerChannelError,
  makeWorkerChannel,
  type WorkerChannel,
  type WorkerPort,
} from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Clock, Context, Duration, Effect, Exit, Layer, Schema, Scope, Semaphore } from "effect"

import { RunBudget } from "../domain/Domains.ts"
import {
  API_REPLY_LOST_NO_WORKER,
  ApiReply,
  failedVia,
  mayHaveExecuted,
  NO_WORKER_FOR_EDIT,
  RUNNER_FAILED_NO_WORKER,
  RUST_API_UNREACHABLE,
  SimFailed,
  SimProtocol,
  SimRequest,
  type SimRun,
  type VmKind,
  WORKER_FAILED,
} from "../domain/Sim.ts"
import { compileSim, settleSim, timeoutOf } from "./SimProgram.ts"

export interface SimEngineShape {
  readonly run: (request: SimRequest) => Effect.Effect<SimRun, SimFailed>
}

/** A TypeScript VM failure in the shape both VMs report, so it settles like the Rust runner's output. */
export const vmErrorToResult = (error: VmError): VmResult => {
  if (error._tag === "VmBudgetExceededError") {
    return error.budget === "time"
      ? { ok: false, error: { kind: "TimeoutExceeded", message: error.message } }
      : { ok: true, value: null, valueTruncated: true }
  }
  return error.location === undefined
    ? { ok: false, error: { kind: error.kind, message: error.message } }
    : { ok: false, error: { kind: error.kind, message: error.message, location: error.location } }
}

const elapsedSince = (started: bigint) =>
  Effect.map(Clock.currentTimeNanos, (ended) => Math.max(0, Number(ended - started) / 1_000_000))

/** Runs requests on the TypeScript VM in this thread, labelled `kind`. */
export const makeTsRun = (kind: VmKind, stripper: TypeScriptStripper["Service"]) =>
  Effect.fn("SimEngine.runTypeScript", { attributes: { vmKind: kind } })(function* (
    request: SimRequest,
    fallback: string | null = null
  ) {
    yield* Effect.annotateCurrentSpan({ domain: request.domain, mode: request.mode, edited: request.source !== null })
    const compiled = yield* compileSim(request, { vmKind: kind, rustAvailable: false }).pipe(
      Effect.provideService(TypeScriptStripper, stripper)
    )
    const runtime = makeGuestRuntime({
      timeout: Duration.millis(compiled.timeoutMs),
      maxOutputBytes: RunBudget.maxOutputBytes,
    })
    const started = yield* Clock.currentTimeNanos
    const result = yield* runtime.execute(compiled.program, { bindings: compiled.bindings }).pipe(
      Effect.match({
        onSuccess: (value): VmResult => ({ ok: true, value }),
        onFailure: vmErrorToResult,
      })
    )
    const elapsedMs = yield* elapsedSince(started)
    // The TypeScript VM enforces the time budget and the output cap, and no heap ceiling.
    return yield* settleSim(request, compiled, result, {
      vmKind: kind,
      elapsedMs,
      rustAvailable: false,
      fallback,
      maxHeapBytes: null,
    })
  })

/**
 * A failure that never reached a VM, such as a worker that couldn't start. `why` is the reason the run came to the
 * browser at all (the API didn't answer, say), kept as the failure's fallback note so the page can still say so.
 */
export const engineFailure = (
  request: SimRequest,
  vmKind: VmKind,
  message: string,
  why: string | null = null,
  executed: boolean = false
) => {
  const failure = new SimFailed({
    reason: "engine",
    message,
    line: null,
    vmKind,
    elapsedMs: 0,
    timeoutMs: timeoutOf(request),
    rustAvailable: false,
    ...(executed ? { mayHaveExecuted: true } : {}),
  })
  return why === null ? failure : failedVia(failure, why)
}

export { NO_WORKER_FOR_EDIT }

/** An edited policy with no isolated worker to run it in: refused, never run on the page's main thread. */
export const noWorkerForEdit = (request: SimRequest) => engineFailure(request, "browser-ts-worker", NO_WORKER_FOR_EDIT)

/**
 * The API couldn't be reached, answered with an error status, or answered something that isn't a reply. `submitted`
 * once the request went out: from then on the server may have received and run it, whatever became of the reply.
 */
class ApiUnreachable extends Schema.TaggedError<ApiUnreachable, { readonly brand: unique symbol }>()("ApiUnreachable", {
  message: Schema.String,
  submitted: Schema.Boolean,
}) {}

/**
 * How far an edit got before it came to the browser with no worker to take it: nowhere (`none`), into the server's
 * Rust runner, which then failed (`runner`), or out to the server's API with no readable reply back (`api`).
 */
type Reached = "none" | "runner" | "api"

/**
 * Whether a message from the worker is `WorkerChannel`'s readiness handshake, `{ _tag: "Ready" }`, which the
 * worker's endpoint posts once it listens for calls.
 */
export const isReadyHandshake = (data: unknown): boolean =>
  typeof data === "object" && data !== null && (data as { readonly _tag?: unknown })._tag === "Ready"

/**
 * One browser worker and what the page knows of it: the channel to it, the Scope that closes it, whether it said
 * `Ready` (a crash after that is a run that died in a started sandbox, even on the very first `Run`), and whether it
 * has ended (crashed, or answered outside the protocol), after which no run is ever sent to it.
 */
interface Sandbox {
  readonly channel: WorkerChannel<typeof SimProtocol.operations>
  readonly scope: Scope.Closeable
  readonly state: SandboxState
}

interface SandboxState {
  ready: boolean
  ended: boolean
}

const encodeRequestJson = Schema.encodeEffect(Schema.fromJsonString(SimRequest))
const decodeReplyJson = Schema.decodeUnknownEffect(Schema.fromJsonString(ApiReply))

export class SimEngine extends Context.Service<SimEngine, SimEngineShape>()(
  "@forkscript-website/forksim-web/SimEngine"
) {
  /** The TypeScript VM in this thread, whatever engine a request asks for. */
  static readonly layerInline = (kind: VmKind): Layer.Layer<SimEngine> =>
    Layer.effect(
      SimEngine,
      Effect.gen(function* () {
        const run = makeTsRun(kind, yield* TypeScriptStripper)
        return SimEngine.of({ run: (request) => run(request) })
      })
    ).pipe(Layer.provide(TypeScriptStripper.layer))

  /**
   * The browser's engine. Rust requests go to `apiUrl`; TypeScript requests (and Rust ones the API can't take) run
   * in a Web Worker made by `spawn`, which ends with the Layer. `spawn` is `null` where the page has no `Worker`.
   * Without a worker, a bundled template runs in the page; an edited policy fails instead (see `noWorkerForEdit`).
   *
   * A worker that started and then died (a crash, a message the page couldn't read) is never asked again: the run it
   * took reports the crash, and the next run starts a fresh worker. Every worker belongs to a Scope forked from the
   * Layer's, so each one is closed when it's replaced, and whatever is left closes with the Layer.
   */
  static readonly layerBrowser = (spawn: (() => WorkerPort) | null, apiUrl: string): Layer.Layer<SimEngine> =>
    Layer.effect(
      SimEngine,
      Effect.gen(function* () {
        const stripper = yield* TypeScriptStripper
        const inline = makeTsRun("browser-ts-inline", stripper)
        const layerScope = yield* Effect.scope
        // One worker at a time is started or replaced, so two runs that find the last one dead start one between them.
        const opening = yield* Semaphore.make(1)
        // The live sandbox, or `undefined` before the next run starts one. `unavailable` once `spawn` threw: this
        // page can't construct a worker at all (no `Worker`, a Content Security Policy), so none is tried again.
        let current: Sandbox | undefined
        let unavailable = spawn === null
        const open = (make: () => WorkerPort) =>
          Effect.gen(function* () {
            const scope = yield* Scope.fork(layerScope)
            const state: SandboxState = { ready: false, ended: false }
            // Listening first, so readiness is recorded before the channel posts the first `Run`, and a crash is
            // known the moment the worker reports it, before any later run could be sent to it.
            const tracked = (): WorkerPort => {
              const port = make()
              port.addEventListener("message", (event) => {
                if (isReadyHandshake(event.data)) state.ready = true
              })
              port.addEventListener("error", () => void (state.ended = true))
              port.addEventListener("messageerror", () => void (state.ended = true))
              return port
            }
            const channel = yield* makeWorkerChannel(SimProtocol, tracked, { name: "forksim" }).pipe(
              Effect.provideService(Scope.Scope, scope),
              Effect.tapError(() => Scope.close(scope, Exit.void))
            )
            // Any other way the channel ends (a reply outside the protocol, a post that threw) marks it too.
            yield* channel.ended.pipe(
              Effect.ignore,
              Effect.andThen(Effect.sync(() => void (state.ended = true))),
              Effect.forkIn(scope)
            )
            return { channel, scope, state } satisfies Sandbox
          })
        // Closes a dead sandbox's Scope, and forgets it so the next run starts a fresh one.
        const discard = (sandbox: Sandbox) =>
          Effect.suspend(() => {
            sandbox.state.ended = true
            if (current === sandbox) current = undefined
            return Scope.close(sandbox.scope, Exit.void)
          })
        // The sandbox the next run goes to: the live one, else a fresh one, else `undefined` (no worker can be made).
        const sandboxFor: Effect.Effect<Sandbox | undefined> = opening.withPermits(1)(
          Effect.gen(function* () {
            if (current !== undefined && current.state.ended) yield* discard(current)
            if (current !== undefined || unavailable || spawn === null) return current
            current = yield* open(spawn).pipe(
              Effect.catchTag("WorkerChannelError", () =>
                Effect.sync(() => {
                  unavailable = true
                  return undefined
                })
              )
            )
            return current
          })
        )
        // The first worker starts with the Layer, so it is warm by the first run.
        yield* sandboxFor
        // The fallback note names the path the run actually took, chosen first: the worker, or the page itself.
        const ranOn = (why: string | null, where: string): string | null =>
          why === null ? null : `${why} · ran ${where}`
        // Only a bundled template may run on the page's own thread. User-edited code runs in an isolated worker or
        // not at all: a runaway edit must never be able to freeze the page.
        // A run that failed on the fallback path (a broken draft that didn't compile there, say) carries the same
        // note a run would, so the page can say where it was validated even though no report came back.
        const noting =
          (fallback: string | null) =>
          (failure: SimFailed): SimFailed =>
            fallback === null ? failure : failedVia(failure, fallback)
        // An edit no isolated worker could take. One the server's Rust runner had started before it failed, or one
        // sent to the server's API whose reply never came back readable, may have run there: it says so, rather than
        // claiming it never ran. The server runs an edit only in its Rust runner, so that is the kind either keeps.
        const refusedEdit = (request: SimRequest, why: string | null, reached: Reached): SimFailed =>
          reached === "runner"
            ? engineFailure(request, "rust-native", RUNNER_FAILED_NO_WORKER, why, true)
            : reached === "api"
              ? engineFailure(request, "rust-native", API_REPLY_LOST_NO_WORKER, why, true)
              : engineFailure(request, "browser-ts-worker", NO_WORKER_FOR_EDIT, why)
        const runInline = (
          request: SimRequest,
          why: string | null,
          reached: Reached
        ): Effect.Effect<SimRun, SimFailed> => {
          // A refused edit names why it came to the browser (the API didn't answer), and nothing more: no "ran" part.
          if (request.source !== null) {
            return Effect.fail(refusedEdit(request, why === RUST_API_UNREACHABLE ? why : null, reached))
          }
          const fallback = ranOn(why, "the in-browser TS fallback (no Worker)")
          return inline(request, fallback).pipe(Effect.mapError(noting(fallback)))
        }
        const inWorker = (
          request: SimRequest,
          why: string | null,
          reached: Reached = "none"
        ): Effect.Effect<SimRun, SimFailed> =>
          Effect.flatMap(sandboxFor, (sandbox) => {
            if (sandbox === undefined) return runInline(request, why, reached)
            const fallback = ranOn(why, "the Browser TS Worker")
            return sandbox.channel.call("Run", request).pipe(
              Effect.map((run): SimRun => {
                sandbox.state.ready = true
                return fallback === null ? run : { ...run, fallback }
              }),
              Effect.catchTag("SimFailed", (failure) => {
                // A typed failure is the worker's own answer: it started.
                sandbox.state.ready = true
                return Effect.fail(noting(fallback)(failure))
              }),
              Effect.catchTag("WorkerChannelError", (error) => {
                // A worker that never said `Ready` never took the run, whatever ended it: it couldn't be made, it
                // crashed while loading, or it posted a message the page couldn't read. The channel posts no call
                // before `Ready`, so every such error is a sandbox that failed to start, never one that crashed mid-run.
                const neverStarted = !sandbox.state.ready
                // A channel that ended can't answer again: the next run starts a fresh worker rather than reuse it.
                const done = isTerminalWorkerChannelError(error) ? discard(sandbox) : Effect.void
                if (!neverStarted) {
                  return Effect.andThen(
                    done,
                    Effect.fail(engineFailure(request, "browser-ts-worker", `${WORKER_FAILED}${error.message}`, why))
                  )
                }
                // No sandbox ever started: a bundled template runs in the page, and an edit is refused, never run on
                // the main thread, keeping why it came to the browser (the API didn't answer, say).
                return Effect.andThen(
                  done,
                  request.source === null
                    ? runInline(request, why, reached)
                    : Effect.fail(refusedEdit(request, why, reached))
                )
              })
            )
          })
        const viaApi = Effect.fn("SimEngine.runApi")(function* (request: SimRequest) {
          // Not sent yet: a request that can't be encoded never reached the server.
          const body = yield* encodeRequestJson(request).pipe(
            Effect.mapError((error) => new ApiUnreachable({ message: error.message, submitted: false }))
          )
          // Sent from here on. The page can't tell a refused connection from one dropped after the request went out,
          // nor a cut-short or unreadable reply from a server that never ran it: each may have run there.
          const text = yield* Effect.tryPromise({
            try: async (signal) => {
              const response = await fetch(apiUrl, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body,
                signal,
              })
              if (!response.ok) throw new Error(`HTTP ${response.status}`)
              return response.text()
            },
            catch: (cause) => new ApiUnreachable({ message: String(cause), submitted: true }),
          })
          const reply = yield* decodeReplyJson(text).pipe(
            Effect.mapError((error) => new ApiUnreachable({ message: error.message, submitted: true }))
          )
          return reply._tag === "SimRan" ? reply.run : yield* Effect.fail(reply)
        })
        // The server refuses to run an edited policy in its own process when it has no working Rust runner. The
        // edit then runs here, in the isolated browser worker, under the same time budget: a visitor never meets a
        // dead end because one host lacks the binary.
        const run = (request: SimRequest): Effect.Effect<SimRun, SimFailed> =>
          request.engine === "rust"
            ? viaApi(request).pipe(
                // Only the API's own replies: a failure from the worker fallback below is never caught again.
                Effect.catchTag("SimFailed", (failure) =>
                  failure.reason === "engine" && !failure.rustAvailable
                    ? inWorker(
                        request,
                        "Rust runner unavailable on server",
                        mayHaveExecuted(failure) ? "runner" : "none"
                      )
                    : Effect.fail(failure)
                ),
                Effect.catchTag("ApiUnreachable", (error) =>
                  inWorker(request, RUST_API_UNREACHABLE, error.submitted ? "api" : "none")
                )
              )
            : inWorker(request, null)
        return SimEngine.of({ run })
      })
    ).pipe(Layer.provide(TypeScriptStripper.layer))
}
