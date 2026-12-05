import {
  makeWorkerChannel,
  type WorkerChannelError,
  type WorkerPort,
} from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect, Option, type Scope } from "effect"

import { type FlowFailure, FlowVmError, InvalidSaveTokenError } from "../domain/Flow.ts"
import { FlowProtocol } from "./FlowProtocol.ts"
import type { FlowVmApi } from "./FlowVm.ts"

/** How long a fresh worker has to load the VM and say it listens. */
const startupTimeout = "10 seconds"

const channelFailure = (error: FlowVmError | WorkerChannelError): FlowVmError =>
  error._tag === "FlowVmError" ? error : new FlowVmError({ message: error.message })

const anyFailure = (error: FlowFailure | WorkerChannelError): FlowFailure =>
  error._tag === "WorkerChannelError" ? new FlowVmError({ message: error.message }) : error

const wakeFailure = (error: InvalidSaveTokenError | WorkerChannelError): InvalidSaveTokenError =>
  error._tag === "InvalidSaveTokenError" ? error : new InvalidSaveTokenError({ message: error.message })

/**
 * The ForkFlow VM in a module Web Worker (`worker/flow.worker.ts`, started by `spawn`), for the caller's Scope, over
 * the shared `WorkerChannel`. Interrupting a call cancels it in the worker, so a superseded audit stops searching
 * there, and an `Open` or `Wake` cancelled after the worker registered its session closes that session. Fails when
 * the worker doesn't start or answer in time; the worker is then the Scope's to close.
 */
export const makeWorkerFlowVm = (spawn: () => WorkerPort): Effect.Effect<FlowVmApi, FlowVmError, Scope.Scope> =>
  Effect.gen(function* () {
    const channel = yield* makeWorkerChannel(FlowProtocol, spawn, { name: "forkflow-vm" }).pipe(
      Effect.mapError(channelFailure)
    )
    yield* channel.ready.pipe(
      Effect.mapError(channelFailure),
      Effect.timeoutOrElse({
        duration: startupTimeout,
        orElse: () => Effect.fail(new FlowVmError({ message: "The VM worker didn't answer" })),
      }),
      Effect.withSpan("FlowVm.worker.ready")
    )
    return {
      initial: (workflowId, audit, token) =>
        channel
          .call("Initial", { workflowId, audit, token: Option.getOrNull(token) })
          .pipe(Effect.mapError(anyFailure)),
      openSession: (workflowId, token) =>
        channel
          .call(
            "Open",
            { workflowId, token: Option.getOrNull(token) },
            {
              release: ({ sessionId }) => ({ operation: "Close", payload: { sessionId } }),
            }
          )
          .pipe(Effect.mapError(anyFailure)),
      wake: (token, hint) =>
        channel
          .call(
            "Wake",
            { token, hint: Option.getOrNull(hint) },
            {
              release: ({ sessionId }) => ({ operation: "Close", payload: { sessionId } }),
            }
          )
          .pipe(Effect.mapError(wakeFailure)),
      step: (sessionId, from, choice) =>
        channel.call("Step", { sessionId, from, choice }).pipe(Effect.mapError(channelFailure)),
      walk: (sessionId, from, paths) =>
        channel.call("Walk", { sessionId, from, paths }).pipe(Effect.mapError(channelFailure)),
      seal: (sessionId, nodeId) => channel.call("Seal", { sessionId, nodeId }).pipe(Effect.mapError(channelFailure)),
      audit: (sessionId, nodeId) => channel.call("Audit", { sessionId, nodeId }).pipe(Effect.mapError(channelFailure)),
      closeSession: (sessionId) => channel.call("Close", { sessionId }).pipe(Effect.ignore),
    } satisfies FlowVmApi
  })
