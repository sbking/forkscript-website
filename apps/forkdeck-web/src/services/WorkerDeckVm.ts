import {
  makeWorkerChannel,
  type WorkerChannelError,
  type WorkerPort,
} from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect, type Scope } from "effect"

import { DeckVmError } from "../domain/Turn.ts"
import { DeckProtocol } from "./DeckProtocol.ts"
import type { DeckVmApi } from "./DeckVm.ts"

/** How long a fresh worker has to load the VM and say it listens. */
const startupTimeout = "10 seconds"

const channelFailure = (error: DeckVmError | WorkerChannelError): DeckVmError =>
  error._tag === "DeckVmError" ? error : new DeckVmError({ message: error.message })

/**
 * The ForkDeck VM in a module Web Worker (`worker/deck.worker.ts`, started by `spawn`), for the caller's Scope, over the
 * shared `WorkerChannel`. Interrupting a call cancels it in the worker, so a superseded solve stops searching there,
 * and an `Open` cancelled after the worker registered its session closes that session. Fails when the worker doesn't
 * start or answer in time; the worker is then the Scope's to close.
 */
export const makeWorkerDeckVm = (spawn: () => WorkerPort): Effect.Effect<DeckVmApi, DeckVmError, Scope.Scope> =>
  Effect.gen(function* () {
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
