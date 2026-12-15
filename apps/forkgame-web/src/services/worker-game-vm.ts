import { attachWorkerEndpoint, makeWorkerChannel } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import type {
  WorkerChannelError,
  WorkerEndpointPort,
  WorkerPort,
} from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect, Option } from "effect"

import { GameVmError } from "#domain/game-state"
import type { Level } from "#domain/level"
import type { SealToken } from "#domain/seal-token"

import type { ForkGameVmApi } from "./fork-game-vm.ts"
import { GameProtocol } from "./vm-worker-protocol.ts"

const transportFailure = (failure: WorkerChannelError) => Effect.fail(new GameVmError({ message: failure.message }))

export const connectGame = Effect.fn("ForkGameVm.connect")(function* connect(spawn: () => WorkerPort) {
  const channel = yield* makeWorkerChannel(GameProtocol, spawn, { name: "forkgame-vm", readyTimeout: "10 seconds" })
  yield* channel.ready

  const openSession = (level: Level, token: Option.Option<SealToken>) =>
    channel
      .call(
        "Open",
        { level, token: Option.getOrNull(token) },
        {
          release: ({ sessionId }) => ({ operation: "Close", payload: { sessionId } }),
        }
      )
      .pipe(Effect.catchTag("WorkerChannelError", transportFailure))

  return {
    openSession,
    wakeSave: (level, token) => openSession(level, Option.some(token)),
    step: (sessionId, from, move) =>
      channel.call("Step", { sessionId, from, move }).pipe(Effect.catchTag("WorkerChannelError", transportFailure)),
    jumpTo: (sessionId, id) =>
      channel.call("JumpTo", { sessionId, id }).pipe(Effect.catchTag("WorkerChannelError", transportFailure)),
    foresight: (sessionId, id, bounds) =>
      channel
        .call("Foresight", { sessionId, id, bounds: Option.getOrNull(bounds) })
        .pipe(Effect.catchTag("WorkerChannelError", transportFailure)),
    peekSession: (level, token) =>
      channel
        .call("Peek", { level, token: Option.getOrNull(token) })
        .pipe(Effect.catchTag("WorkerChannelError", transportFailure)),
    proveLevel: (level, bounds) =>
      channel
        .call("Prove", { level, bounds: Option.getOrNull(bounds) })
        .pipe(Effect.catchTag("WorkerChannelError", transportFailure)),
    sealSave: (sessionId, id) =>
      channel.call("Seal", { sessionId, id }).pipe(Effect.catchTag("WorkerChannelError", transportFailure)),
    closeSession: (sessionId) => channel.call("Close", { sessionId }).pipe(Effect.ignore),
  } satisfies ForkGameVmApi
})

export const serveGame = (vm: ForkGameVmApi, port?: WorkerEndpointPort) =>
  attachWorkerEndpoint(
    GameProtocol,
    {
      Open: ({ level, token }) => vm.openSession(level, Option.fromNullishOr(token)),
      Step: ({ sessionId, from, move }) => vm.step(sessionId, from, move),
      JumpTo: ({ sessionId, id }) => vm.jumpTo(sessionId, id),
      Foresight: ({ sessionId, id, bounds }) => vm.foresight(sessionId, id, Option.fromNullishOr(bounds)),
      Seal: ({ sessionId, id }) => vm.sealSave(sessionId, id),
      Peek: ({ level, token }) => vm.peekSession(level, Option.fromNullishOr(token)),
      Prove: ({ level, bounds }) => vm.proveLevel(level, Option.fromNullishOr(bounds)),
      Close: ({ sessionId }) => vm.closeSession(sessionId).pipe(Effect.as(null)),
    },
    { port }
  )
