/**
 * Where solves run. In the browser, a module Web Worker over the shared `WorkerChannel`, so a search never blocks the
 * page and an interrupted solve (a newer seed, a toggle, a run) is cancelled inside the worker's VM. On the server, in
 * tests, and wherever Workers are unavailable or the worker has died, the same engine runs in this thread.
 */
import { TypeScriptStripper } from "@forkscript-website/forkscript-runtime"
import {
  isTerminalWorkerChannelError,
  makeWorkerChannel,
  type WorkerPort,
} from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Context, Effect, Layer, type Scope } from "effect"

import { SolveError, type SolveReport, type SolveRequest } from "../domain/Solve.ts"
import { makeSolverEngine } from "./SolverEngine.ts"
import { SolverProtocol } from "./SolverProtocol.ts"

export interface SolverClientShape {
  /** Where solves run. */
  readonly kind: "worker" | "inline"
  /** Solves one request. Interrupting it cancels the search, in the worker or here. */
  readonly solve: (request: SolveRequest) => Effect.Effect<SolveReport, SolveError>
}

export class SolverClient extends Context.Service<SolverClient, SolverClientShape>()(
  "@forkscript-website/forkgen-web/SolverClient"
) {
  /** Solves in this thread: the server render, the tests, and the worker itself. */
  static readonly layerInline: Layer.Layer<SolverClient> = Layer.effect(
    SolverClient,
    Effect.map(makeSolverEngine, (engine) => SolverClient.of({ kind: "inline", solve: engine.solve }))
  ).pipe(Layer.provide(TypeScriptStripper.layer))

  /**
   * Solves in a Web Worker `spawn` starts, for the Layer's Scope: closing it ends the channel and terminates the
   * worker. Falls back to the inline engine where Workers are unavailable (see `makeWorkerSolver` for the rest).
   */
  static readonly layerBrowser = (spawn: () => WorkerPort): Layer.Layer<SolverClient> =>
    Layer.effect(
      SolverClient,
      Effect.gen(function* () {
        if (typeof Worker === "undefined") {
          const engine = yield* makeSolverEngine
          return SolverClient.of({ kind: "inline", solve: engine.solve })
        }
        return SolverClient.of(yield* makeWorkerSolver(spawn))
      })
    ).pipe(Layer.provide(TypeScriptStripper.layer))
}

/**
 * Solves over the shared `WorkerChannel` with a worker `spawn` starts, for the current Scope. Falls back to the
 * inline engine when the worker can't start and once it has died for good; a per-call channel failure is reported as
 * an engine failure.
 */
export const makeWorkerSolver = (
  spawn: () => WorkerPort
): Effect.Effect<SolverClientShape, never, Scope.Scope | TypeScriptStripper> =>
  Effect.gen(function* () {
    const engine = yield* makeSolverEngine
    const inline: SolverClientShape = { kind: "inline", solve: engine.solve }
    const opened = yield* Effect.result(makeWorkerChannel(SolverProtocol, spawn, { name: "forkgen-solver" }))
    if (opened._tag === "Failure") {
      yield* Effect.logWarning("The solver worker didn't start; solving on the page", opened.failure.message)
      return inline
    }
    const channel = opened.success
    return {
      kind: "worker",
      solve: (request) =>
        channel.call("Solve", request).pipe(
          Effect.catchTag("WorkerChannelError", (error) =>
            isTerminalWorkerChannelError(error)
              ? engine.solve(request)
              : Effect.fail(new SolveError({ kind: "engine", message: error.message, line: null }))
          ),
          Effect.withSpan("SolverClient.solve", { attributes: { kind: "worker", sheet: request.sheet } })
        ),
    }
  })
