import type { WorkerPort } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Cause, Context, Effect, Exit, Layer, Scope } from "effect"

import type { PuzzleId } from "#domain/puzzles"
import type {
  DeckVmError,
  InitialState,
  NodeId,
  Objective,
  OpenedSession,
  SessionId,
  SolveMode,
  SolveReport,
  TurnNode,
} from "#domain/turn"

import { workerSession } from "./worker-deck-vm.ts"

export interface DeckVmApi {
  readonly initial: (
    puzzleId: PuzzleId,
    mode: SolveMode,
    objective: Objective
  ) => Effect.Effect<InitialState, DeckVmError>

  readonly openSession: (puzzleId: PuzzleId) => Effect.Effect<OpenedSession, DeckVmError>

  readonly step: (sessionId: SessionId, from: NodeId, choice: string) => Effect.Effect<TurnNode, DeckVmError>

  readonly solve: (
    sessionId: SessionId,
    nodeId: NodeId,
    mode: SolveMode,
    objective: Objective
  ) => Effect.Effect<SolveReport, DeckVmError>

  readonly closeSession: (sessionId: SessionId) => Effect.Effect<void>
}

const inlineSession = Effect.flatMap(
  Effect.promise(() => import("./inline-deck-vm.ts")),
  (module) => module.inlineSession
)

export class DeckVm extends Context.Service<DeckVm, DeckVmApi>()("@forkscript-website/forkdeck-web/DeckVm") {
  static readonly layerInline: Layer.Layer<DeckVm> = Layer.effect(DeckVm, inlineSession)

  static readonly layerWorker = (spawn: () => WorkerPort): Layer.Layer<DeckVm> =>
    Layer.effect(
      DeckVm,
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* connectWorker() {
          const startup = yield* Scope.fork(yield* Effect.scope)
          const started = yield* restore(workerSession(spawn)).pipe(Scope.provide(startup), Effect.exit)

          if (Exit.isSuccess(started)) {
            return started.value
          }

          yield* Scope.close(startup, started)

          if (Cause.hasInterruptsOnly(started.cause)) {
            return yield* Effect.interrupt
          }

          yield* Effect.logWarning(
            "The ForkDeck VM worker is unavailable; running the VM inline",
            Cause.pretty(started.cause)
          )

          return yield* restore(inlineSession)
        })
      )
    )
}
