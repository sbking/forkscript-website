import { isTerminalWorkerChannelError, makeWorkerChannel } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import type { WorkerPort } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Context, Effect, Layer, Result } from "effect"
import type { Scope } from "effect"

import { SolveError } from "../domain/solve.ts"
import type { SolveReport, SolveRequest } from "../domain/solve.ts"
import { SolverEngine } from "./solver-engine.ts"
import { SolverProtocol } from "./solver-protocol.ts"

export interface SolverOperations {
  readonly kind: "worker" | "inline"

  readonly solve: (request: SolveRequest) => Effect.Effect<SolveReport, SolveError>
}

export class SolverClient extends Context.Service<SolverClient, SolverOperations>()(
  "@forkscript-website/forkgen-web/SolverClient"
) {
  static readonly layerInline: Layer.Layer<SolverClient> = Layer.effect(
    SolverClient,
    SolverEngine.pipe(Effect.map((engine) => SolverClient.of({ kind: "inline", solve: engine.solve })))
  ).pipe(Layer.provide(SolverEngine.layer))

  static readonly layerBrowser = (spawn: () => WorkerPort): Layer.Layer<SolverClient> =>
    Layer.effect(
      SolverClient,
      Effect.gen(function* setup() {
        if (globalThis.Worker === undefined) {
          const engine = yield* SolverEngine

          return SolverClient.of({ kind: "inline", solve: engine.solve })
        }

        return SolverClient.of(yield* makeWorkerSolver(spawn))
      })
    ).pipe(Layer.provide(SolverEngine.layer))
}

export const makeWorkerSolver = (
  spawn: () => WorkerPort
): Effect.Effect<SolverOperations, never, Scope.Scope | SolverEngine> =>
  Effect.gen(function* runMakeWorkerSolver() {
    const engine = yield* SolverEngine
    const inline: SolverOperations = { kind: "inline", solve: engine.solve }
    const opened = yield* Effect.result(makeWorkerChannel(SolverProtocol, spawn, { name: "forkgen-solver" }))

    if (Result.isFailure(opened)) {
      yield* Effect.logDebug("The solver worker didn't start; solving on the page", opened.failure.message)

      return inline
    }

    const channel = opened.success

    return {
      kind: "worker",
      solve: (request) =>
        channel.call("Solve", request).pipe(
          Effect.catchTag("WorkerChannelError", (failure) =>
            isTerminalWorkerChannelError(failure)
              ? engine.solve(request)
              : Effect.fail(new SolveError({ kind: "engine", message: failure.message, line: null }))
          ),
          Effect.withSpan("SolverClient.solve", { attributes: { kind: "worker", sheet: request.sheet } })
        ),
    }
  })
