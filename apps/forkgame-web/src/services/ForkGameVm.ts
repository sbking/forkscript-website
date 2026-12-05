import { Cause, Context, Effect, Exit, Layer, type Option, Scope } from "effect"

import type {
  ForesightReport,
  GameVmError,
  InvalidLevelError,
  InvalidSaveTokenError,
  Move,
  NodeId,
  OpenedSession,
  ProofReport,
  SearchBounds,
  SessionId,
  SessionNotFoundError,
  TimelineNode,
} from "../domain/GameState.ts"
import type { Level } from "../domain/Level.ts"
import type { SealToken } from "../domain/SealToken.ts"
import { makeInlineGameVm } from "./InlineGameVm.ts"
import { makeWorkerGameVm } from "./WorkerGameVm.ts"

/** What the Forkgame VM offers: the service shape both the inline and the Worker implementations build. */
export interface ForkGameVmApi {
  /** Opens a level at its first turn, or wakes a sealed continuation of it. */
  readonly openSession: (
    level: Level,
    token: Option.Option<SealToken>
  ) => Effect.Effect<OpenedSession, InvalidLevelError | InvalidSaveTokenError | GameVmError>
  /** Resumes `from`'s continuation with a move. Taking the same move twice returns the existing child. */
  readonly step: (
    sessionId: SessionId,
    from: NodeId,
    move: Move
  ) => Effect.Effect<TimelineNode, SessionNotFoundError | GameVmError>
  /** Looks up a node to jump back (or forward) to. Nothing is replayed: the node keeps its own continuation. */
  readonly jumpTo: (sessionId: SessionId, id: NodeId) => Effect.Effect<TimelineNode, SessionNotFoundError | GameVmError>
  /** Searches every future of a node. Interrupting it stops the search inside the VM and keeps the session. */
  readonly foresight: (
    sessionId: SessionId,
    id: NodeId,
    bounds: Option.Option<SearchBounds>
  ) => Effect.Effect<ForesightReport, SessionNotFoundError | GameVmError>
  /** Serializes a paused turn's continuation into a portable save token. */
  readonly sealSave: (sessionId: SessionId, id: NodeId) => Effect.Effect<SealToken, SessionNotFoundError | GameVmError>
  /** Wakes a sealed continuation in a fresh session. */
  readonly wakeSave: (
    level: Level,
    token: SealToken
  ) => Effect.Effect<OpenedSession, InvalidLevelError | InvalidSaveTokenError | GameVmError>
  /**
   * Reads a level's first turn, or the turn a sealed continuation wakes to, in a temporary session that closes before
   * this returns, or when it's interrupted. Its budget is seconds, not minutes: the server render reads boards this
   * way, so a request never leaves a guest running.
   */
  readonly peekSession: (
    level: Level,
    token: Option.Option<SealToken>
  ) => Effect.Effect<TimelineNode, InvalidLevelError | InvalidSaveTokenError | GameVmError>
  /** Proves a level solvable (or not) from its opening board, in a temporary session that closes with the call. */
  readonly proveLevel: (
    level: Level,
    bounds: Option.Option<SearchBounds>
  ) => Effect.Effect<ProofReport, InvalidLevelError | GameVmError>
  /** Closes a session, aborting its continuations. */
  readonly closeSession: (sessionId: SessionId) => Effect.Effect<void>
}

/**
 * The Forkgame ForkScript VM. Every board on screen comes from it: a session holds a level's paused continuations,
 * a step resumes one with a move, Foresight searches by resuming copies, and a seal serializes one into a portable
 * save token that `wakeSave` resumes in a fresh VM without replaying a move.
 */
export class ForkGameVm extends Context.Service<ForkGameVm, ForkGameVmApi>()(
  "@forkscript-website/forkgame-web/ForkGameVm"
) {
  /** The VM in this thread: for the server render, tests, and browsers without module Workers. */
  static readonly layerInline: Layer.Layer<ForkGameVm> = Layer.effect(ForkGameVm, makeInlineGameVm)

  /**
   * The VM in a module Web Worker, so the canvas keeps animating during Foresight. Falls back to the inline VM when
   * Workers are unavailable or the worker doesn't answer. `spawn` starts the worker; the browser entry passes
   * `new Worker(new URL(...))` so the bundler sees the worker there, and the server bundle never does.
   *
   * The worker starts in a Scope of its own. When it fails to start, that Scope closes (terminating the worker and
   * removing its listeners) before the inline VM starts, so a fallback never leaves a worker behind.
   */
  static readonly layerWorker = (spawn: () => Worker): Layer.Layer<ForkGameVm> =>
    Layer.effect(
      ForkGameVm,
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const startup = yield* Scope.fork(yield* Effect.scope)
          const started = yield* restore(makeWorkerGameVm(spawn)).pipe(Scope.provide(startup), Effect.exit)
          if (Exit.isSuccess(started)) return started.value
          yield* Scope.close(startup, started)
          // Interrupted while starting: the Layer's build was cancelled, so there is nothing to fall back for.
          if (Cause.hasInterruptsOnly(started.cause)) return yield* Effect.interrupt
          yield* Effect.logWarning(
            "The Forkgame VM worker is unavailable; running the VM inline",
            Cause.pretty(started.cause)
          )
          return yield* restore(makeInlineGameVm)
        })
      )
    )
}
