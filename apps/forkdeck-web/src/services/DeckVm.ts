import type { WorkerPort } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Cause, Context, Effect, Exit, Layer, Scope } from "effect"

import type { PuzzleId } from "../domain/Puzzles.ts"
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
} from "../domain/Turn.ts"
import { makeInlineDeckVm } from "./InlineDeckVm.ts"
import { makeWorkerDeckVm } from "./WorkerDeckVm.ts"

/** What the ForkDeck VM offers: the shape both the inline and the Worker implementations build. */
export interface DeckVmApi {
  /** The puzzle's first decision and a solve from it, in a guest run that ends with the call. */
  readonly initial: (
    puzzleId: PuzzleId,
    mode: SolveMode,
    objective: Objective
  ) => Effect.Effect<InitialState, DeckVmError>
  /** Starts a live turn: one guest run holding every paused decision's continuation by node id. */
  readonly openSession: (puzzleId: PuzzleId) => Effect.Effect<OpenedSession, DeckVmError>
  /**
   * Resumes `from`'s continuation with a card uid (or `"end"`). The same choice from the same node returns the node
   * it made before: branching undo jumps there without replaying anything.
   */
  readonly step: (sessionId: SessionId, from: NodeId, choice: string) => Effect.Effect<TurnNode, DeckVmError>
  /** Solves the rest of the turn from a paused node. Interrupting it stops the search inside the VM. */
  readonly solve: (
    sessionId: SessionId,
    nodeId: NodeId,
    mode: SolveMode,
    objective: Objective
  ) => Effect.Effect<SolveReport, DeckVmError>
  /** Ends a session, aborting its continuations. */
  readonly closeSession: (sessionId: SessionId) => Effect.Effect<void>
}

/**
 * The ForkDeck ForkScript VM. Every number on the table comes from it: `playTurn` runs inside the VM, a session keeps
 * each paused decision as a continuation, and the solvers resume copies of those continuations.
 */
export class DeckVm extends Context.Service<DeckVm, DeckVmApi>()("@forkscript-website/forkdeck-web/DeckVm") {
  /** The VM in this thread: for the server render, the tests, and browsers without module Workers. */
  static readonly layerInline: Layer.Layer<DeckVm> = Layer.effect(DeckVm, makeInlineDeckVm)

  /**
   * The VM in a module Web Worker, so the table stays responsive while a solve runs. Falls back to the inline VM when
   * the worker can't start or doesn't answer. The worker starts in a Scope of its own, closed (terminating the
   * worker) before the fallback starts, so a fallback never leaves a worker behind.
   */
  static readonly layerWorker = (spawn: () => WorkerPort): Layer.Layer<DeckVm> =>
    Layer.effect(
      DeckVm,
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const startup = yield* Scope.fork(yield* Effect.scope)
          const started = yield* restore(makeWorkerDeckVm(spawn)).pipe(Scope.provide(startup), Effect.exit)
          if (Exit.isSuccess(started)) return started.value
          yield* Scope.close(startup, started)
          if (Cause.hasInterruptsOnly(started.cause)) return yield* Effect.interrupt
          yield* Effect.logWarning(
            "The ForkDeck VM worker is unavailable; running the VM inline",
            Cause.pretty(started.cause)
          )
          return yield* restore(makeInlineDeckVm)
        })
      )
    )
}
