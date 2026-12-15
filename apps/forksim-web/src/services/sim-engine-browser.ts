import { isTerminalWorkerChannelError, makeWorkerChannel } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import type { WorkerChannel, WorkerPort } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect, Exit, Match, Schema, Scope, Semaphore } from "effect"
import type { Layer } from "effect"

import { timeoutOf } from "../domain/domains.ts"
import {
  API_REPLY_LOST_NO_WORKER,
  failedVia,
  mayHaveExecuted,
  NO_WORKER_FOR_EDIT,
  RUNNER_FAILED_NO_WORKER,
  RUST_API_UNREACHABLE,
  SimFailed,
  SimProtocol,
  WORKER_FAILED,
} from "../domain/sim.ts"
import type { SimRequest, SimRun, VmKind } from "../domain/sim.ts"
import { runApi } from "./sim-api.ts"
import type { SendRequest } from "./sim-api.ts"
import { SimEngine } from "./sim-engine.ts"

export const engineFailure = (
  request: SimRequest,
  vmKind: VmKind,
  message: string,
  why: string | null = null,
  executed = false
) => {
  const details = {
    reason: "engine",
    message,
    line: null,
    vmKind,
    elapsedMs: 0,
    timeoutMs: timeoutOf(request),
    rustAvailable: false,
  } as const

  const failure = new SimFailed(executed ? { ...details, mayHaveExecuted: true } : details)

  return why === null ? failure : failedVia(failure, why)
}

export { NO_WORKER_FOR_EDIT }

export const noWorkerForEdit = (request: SimRequest) => engineFailure(request, "browser-ts-worker", NO_WORKER_FOR_EDIT)

type Reached = "none" | "runner" | "api"

export const isReadyHandshake = Schema.is(Schema.TaggedStruct("Ready", {}))

interface Sandbox {
  readonly channel: WorkerChannel<typeof SimProtocol.operations>
  readonly scope: Scope.Closeable
  readonly state: SandboxState
}

interface SandboxState {
  ready: boolean
  ended: boolean
}

const ranOn = (why: string | null, where: string): string | null => (why === null ? null : `${why} · ran ${where}`)

const noting =
  (fallback: string | null) =>
  (failure: SimFailed): SimFailed =>
    fallback === null ? failure : failedVia(failure, fallback)

const refusedEdit = (request: SimRequest, why: string | null, reached: Reached): SimFailed =>
  Match.value(reached).pipe(
    Match.when("runner", () => engineFailure(request, "rust-native", RUNNER_FAILED_NO_WORKER, why, true)),
    Match.when("api", () => engineFailure(request, "rust-native", API_REPLY_LOST_NO_WORKER, why, true)),
    Match.when("none", () => engineFailure(request, "browser-ts-worker", NO_WORKER_FOR_EDIT, why)),
    Match.exhaustive
  )

const runInline = (request: SimRequest, why: string | null, reached: Reached): Effect.Effect<SimRun, SimFailed> => {
  if (request.source !== null) {
    return Effect.fail(refusedEdit(request, why === RUST_API_UNREACHABLE ? why : null, reached))
  }

  const fallback = ranOn(why, "the in-browser TS fallback (no Worker)")

  return Effect.tryPromise({
    try: () => import("./sim-engine-typescript.ts"),
    catch: () => engineFailure(request, "browser-ts-inline", "Could not load the TypeScript runtime"),
  }).pipe(
    Effect.flatMap(({ runBundledTemplate }) => runBundledTemplate(request, fallback)),
    Effect.mapError(noting(fallback))
  )
}

export interface BrowserEngineOptions {
  readonly rustAvailable?: boolean
}

export const layerBrowser = (
  spawn: (() => WorkerPort) | null,
  apiUrl: string,
  sendRequest: SendRequest,
  options?: BrowserEngineOptions
): Layer.Layer<SimEngine> =>
  SimEngine.layer(
    Effect.gen(function* makeBrowser() {
      const layerScope = yield* Effect.scope
      const opening = yield* Semaphore.make(1)
      let current: Sandbox | undefined
      let unavailable = spawn === null
      let rustUnavailable = options?.rustAvailable === false
      let rustKnownAvailable = options?.rustAvailable === true

      const open = (make: () => WorkerPort) =>
        Effect.gen(function* openChannel() {
          const scope = yield* Scope.fork(layerScope)
          const state: SandboxState = { ready: false, ended: false }

          const tracked = (): WorkerPort => {
            const port = make()
            port.addEventListener("message", (event) => {
              if (isReadyHandshake(event.data)) {
                state.ready = true
              }
            })
            port.addEventListener("error", () => {
              state.ended = true
            })
            port.addEventListener("messageerror", () => {
              state.ended = true
            })

            return port
          }

          const channel = yield* makeWorkerChannel(SimProtocol, tracked, { name: "forksim" }).pipe(
            Scope.provide(scope),
            Effect.tapError(() => Scope.close(scope, Exit.void))
          )

          yield* channel.ended.pipe(
            Effect.ignore,
            Effect.andThen(
              Effect.sync(() => {
                state.ended = true
              })
            ),
            Effect.forkIn(scope)
          )

          return { channel, scope, state } satisfies Sandbox
        })

      const discard = (sandbox: Sandbox) =>
        Effect.suspend(() => {
          sandbox.state.ended = true

          if (current === sandbox) {
            current = undefined
          }

          return Scope.close(sandbox.scope, Exit.void)
        })

      const sandboxFor: Effect.Effect<Sandbox | undefined> = opening.withPermits(1)(
        Effect.gen(function* sandboxFor() {
          if (current !== undefined && current.state.ended) {
            yield* discard(current)
          }

          if (current !== undefined || unavailable || spawn === null) {
            return current
          }

          current = yield* open(spawn).pipe(
            Effect.catchTag("WorkerChannelError", () =>
              Effect.sync((): undefined => {
                unavailable = true
              })
            )
          )

          return current
        })
      )

      const inWorker = (
        request: SimRequest,
        why: string | null,
        reached: Reached = "none"
      ): Effect.Effect<SimRun, SimFailed> =>
        sandboxFor.pipe(
          Effect.flatMap((sandbox) => {
            if (sandbox === undefined) {
              return runInline(request, why, reached).pipe(
                Effect.map((run): SimRun => (rustKnownAvailable ? { ...run, rustAvailable: true } : run))
              )
            }

            const fallback = ranOn(why, "the Browser TS Worker")

            return sandbox.channel.call("Run", request).pipe(
              Effect.map((run): SimRun => {
                sandbox.state.ready = true
                const withFallback = fallback === null ? run : { ...run, fallback }

                return rustKnownAvailable ? { ...withFallback, rustAvailable: true } : withFallback
              }),
              Effect.catchTags({
                SimFailed: (failure) => {
                  sandbox.state.ready = true

                  return Effect.fail(noting(fallback)(failure))
                },
                WorkerChannelError: (problem) => {
                  const neverStarted = !sandbox.state.ready
                  const done = isTerminalWorkerChannelError(problem) ? discard(sandbox) : Effect.void

                  if (!neverStarted) {
                    return Effect.andThen(
                      done,
                      Effect.fail(
                        engineFailure(request, "browser-ts-worker", `${WORKER_FAILED}${problem.message}`, why)
                      )
                    )
                  }

                  return Effect.andThen(
                    done,
                    request.source === null
                      ? runInline(request, why, reached)
                      : Effect.fail(refusedEdit(request, why, reached))
                  )
                },
              })
            )
          })
        )

      const run = Effect.fn("SimEngine.runInBrowser")((request: SimRequest): Effect.Effect<SimRun, SimFailed> => {
        if (rustUnavailable) {
          return inWorker(request, "Rust runner unavailable on server", "none")
        }

        if (request.engine !== "rust") {
          return inWorker(request, null)
        }

        return runApi(sendRequest, apiUrl, request).pipe(
          Effect.catchTags({
            SimFailed: (failure) => {
              if (failure.reason === "engine" && !failure.rustAvailable) {
                rustUnavailable = true
                rustKnownAvailable = false

                return inWorker(
                  request,
                  "Rust runner unavailable on server",
                  mayHaveExecuted(failure) ? "runner" : "none"
                )
              }

              return Effect.fail(failure)
            },
            ApiUnreachable: (failure) => {
              if (failure.status === 503) {
                rustUnavailable = true
                rustKnownAvailable = false

                return inWorker(request, "Rust runner unavailable on server", "none")
              }

              return inWorker(request, RUST_API_UNREACHABLE, failure.submitted ? "api" : "none")
            },
          })
        )
      })

      return run
    })
  )
