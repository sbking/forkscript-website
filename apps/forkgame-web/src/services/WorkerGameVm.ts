import { Effect, Option, Schema, type Scope } from "effect"

import {
  ForesightReport,
  type ForkGameError,
  GameVmError,
  type Move,
  type NodeId,
  OpenedSession,
  type SearchBounds,
  type SessionId,
  TimelineNode,
} from "../domain/GameState.ts"
import type { Level } from "../domain/Level.ts"
import { SealToken } from "../domain/SealToken.ts"
import type { ForkGameVmApi } from "./ForkGameVm.ts"
import { connectVmWorker, VmRequest } from "./VmWorkerProtocol.ts"

/** How long a fresh worker has to load the VM and answer its first ping. */
const startupTimeout = "10 seconds"

/**
 * The Forkgame VM in a module Web Worker (`worker/game.worker.ts`, started by `spawn`), for the caller's Scope. Each
 * call is one request; interrupting a call cancels it in the worker, so a superseded Foresight stops searching there.
 * Fails when Workers are unavailable or the worker doesn't answer in time; the worker it started is then the Scope's
 * to close.
 */
export const makeWorkerGameVm = (spawn: () => Worker): Effect.Effect<ForkGameVmApi, GameVmError, Scope.Scope> =>
  Effect.gen(function* () {
    if (typeof Worker === "undefined") return yield* new GameVmError({ message: "Web Workers are unavailable" })
    const { call } = yield* connectVmWorker(spawn)
    yield* call(VmRequest.Ping(), Schema.Literal("ready")).pipe(
      Effect.mapError((error) => new GameVmError({ message: error.message })),
      Effect.timeoutOrElse({
        duration: startupTimeout,
        orElse: () => Effect.fail(new GameVmError({ message: "The VM worker didn't answer" })),
      }),
      Effect.withSpan("ForkGameVm.worker.ready")
    )

    const openSession = Effect.fn("ForkGameVm.worker.openSession")(function* (
      level: Level,
      token: Option.Option<SealToken>
    ) {
      // Cancelled after the worker registered the session, the open's late answer closes that session.
      return yield* call(VmRequest.Open({ level, token: Option.getOrNull(token) }), OpenedSession, {
        release: ({ sessionId }) => VmRequest.Close({ sessionId }),
      }).pipe(narrow(["InvalidLevelError", "InvalidSaveTokenError", "GameVmError"]))
    })
    const step = Effect.fn("ForkGameVm.worker.step")(function* (sessionId: SessionId, from: NodeId, move: Move) {
      return yield* call(VmRequest.Step({ sessionId, from, move }), TimelineNode).pipe(
        narrow(["SessionNotFoundError", "GameVmError"])
      )
    })
    const jumpTo = Effect.fn("ForkGameVm.worker.jumpTo")(function* (sessionId: SessionId, id: NodeId) {
      return yield* call(VmRequest.JumpTo({ sessionId, id }), TimelineNode).pipe(
        narrow(["SessionNotFoundError", "GameVmError"])
      )
    })
    const foresight = Effect.fn("ForkGameVm.worker.foresight")(function* (
      sessionId: SessionId,
      id: NodeId,
      bounds: Option.Option<SearchBounds>
    ) {
      return yield* call(
        VmRequest.Foresight({ sessionId, id, bounds: Option.getOrNull(bounds) }),
        ForesightReport
      ).pipe(narrow(["SessionNotFoundError", "GameVmError"]))
    })
    const sealSave = Effect.fn("ForkGameVm.worker.sealSave")(function* (sessionId: SessionId, id: NodeId) {
      return yield* call(VmRequest.Seal({ sessionId, id }), SealToken).pipe(
        narrow(["SessionNotFoundError", "GameVmError"])
      )
    })
    const peekSession = Effect.fn("ForkGameVm.worker.peekSession")(function* (
      level: Level,
      token: Option.Option<SealToken>
    ) {
      return yield* call(VmRequest.Peek({ level, token: Option.getOrNull(token) }), TimelineNode).pipe(
        narrow(["InvalidLevelError", "InvalidSaveTokenError", "GameVmError"])
      )
    })
    const proveLevel = Effect.fn("ForkGameVm.worker.proveLevel")(function* (
      level: Level,
      bounds: Option.Option<SearchBounds>
    ) {
      return yield* call(VmRequest.Prove({ level, bounds: Option.getOrNull(bounds) }), ForesightReport).pipe(
        narrow(["InvalidLevelError", "GameVmError"])
      )
    })
    const closeSession = Effect.fn("ForkGameVm.worker.closeSession")(function* (sessionId: SessionId) {
      return yield* call(VmRequest.Close({ sessionId }), Schema.Null).pipe(Effect.ignore)
    })

    return {
      openSession,
      step,
      jumpTo,
      foresight,
      sealSave,
      wakeSave: (level, token) => openSession(level, Option.some(token)),
      peekSession,
      proveLevel,
      closeSession,
    } satisfies ForkGameVmApi
  })

/**
 * Keeps the errors an operation can fail with; any other error from the worker (one it can't produce) is a
 * protocol defect, reported as a `GameVmError`.
 */
const narrow = <const Tags extends ReadonlyArray<ForkGameError["_tag"]>>(tags: Tags) => {
  type Kept = Extract<ForkGameError, { readonly _tag: Tags[number] }>
  const kept = (error: ForkGameError): error is Kept => tags.some((tag) => tag === error._tag)
  return <A>(effect: Effect.Effect<A, ForkGameError>): Effect.Effect<A, Kept | GameVmError> =>
    Effect.mapError(effect, (error) => (kept(error) ? error : new GameVmError({ message: error.message })))
}
