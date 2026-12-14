import { makeWorkerChannel } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import type { WorkerChannelError, WorkerPort } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect, Predicate } from "effect"
import type { Scope } from "effect"

import { DeckVmError } from "#domain/turn"

import { DeckProtocol } from "./deck-protocol.ts"
import type { DeckVmApi } from "./deck-vm.ts"

const startupTimeout = "10 seconds"

const channelFailure = (error: DeckVmError | WorkerChannelError): DeckVmError =>
  Predicate.isTagged(error, "DeckVmError") ? error : new DeckVmError({ message: error.message, cause: error })

export const workerSession = (spawn: () => WorkerPort): Effect.Effect<DeckVmApi, DeckVmError, Scope.Scope> =>
  Effect.gen(function* runWorkerSession() {
    const channel = yield* makeWorkerChannel(DeckProtocol, spawn, { name: "forkdeck-vm" }).pipe(
      Effect.mapError(channelFailure)
    )

    yield* channel.ready.pipe(
      Effect.mapError(channelFailure),
      Effect.timeoutOrElse({
        duration: startupTimeout,
        orElse: () => Effect.fail(new DeckVmError({ message: "The solver didn't answer" })),
      }),
      Effect.withSpan("DeckVm.worker.ready")
    )

    return {
      initial: (puzzleId, mode, objective) =>
        channel.call("Initial", { puzzleId, mode, objective }).pipe(Effect.mapError(channelFailure)),
      openSession: (puzzleId) =>
        channel
          .call("Open", { puzzleId }, { release: ({ sessionId }) => ({ operation: "Close", payload: { sessionId } }) })
          .pipe(Effect.mapError(channelFailure)),
      step: (sessionId, from, choice) =>
        channel.call("Step", { sessionId, from, choice }).pipe(Effect.mapError(channelFailure)),
      solve: (sessionId, nodeId, mode, objective) =>
        channel.call("Solve", { sessionId, nodeId, mode, objective }).pipe(Effect.mapError(channelFailure)),
      closeSession: (sessionId) => channel.call("Close", { sessionId }).pipe(Effect.ignore),
    } satisfies DeckVmApi
  })
