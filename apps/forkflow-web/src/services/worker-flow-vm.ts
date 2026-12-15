import { makeWorkerChannel } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import type { WorkerChannelError, WorkerPort } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Cause, Effect, Layer, Option, Predicate } from "effect"
import type { Scope } from "effect"

import { FlowVmError, InvalidSaveTokenError } from "../domain/flow.ts"
import type { FlowFailure, WorkflowId } from "../domain/flow.ts"
import type { SealToken } from "../domain/seal-token.ts"
import { FlowProtocol } from "./flow-protocol.ts"
import { FlowVm } from "./flow-vm.ts"
import type { FlowVmApi } from "./flow-vm.ts"

const startupTimeout = "10 seconds"

const channelFailure = (error: FlowVmError | WorkerChannelError): FlowVmError =>
  Predicate.isTagged(error, "FlowVmError") ? error : new FlowVmError({ message: error.message })

const anyFailure = (error: FlowFailure | WorkerChannelError): FlowFailure =>
  Predicate.isTagged(error, "WorkerChannelError") ? new FlowVmError({ message: error.message }) : error

const wakeFailure = (error: InvalidSaveTokenError | WorkerChannelError): InvalidSaveTokenError =>
  Predicate.isTagged(error, "InvalidSaveTokenError") ? error : new InvalidSaveTokenError({ message: error.message })

export const makeWorkerFlowVm = (
  spawn: () => WorkerPort,
  seeds?: ReadonlyMap<WorkflowId, SealToken>
): Effect.Effect<FlowVmApi, FlowVmError, Scope.Scope> =>
  Effect.gen(function* runMakeWorkerFlowVm() {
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
      openSession: (workflowId, token, seed = Option.none()) =>
        channel
          .call(
            "Open",
            {
              workflowId,
              token: Option.getOrNull(token),
              seed: Option.getOrNull(Option.orElse(seed, () => Option.fromNullishOr(seeds?.get(workflowId)))),
            },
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

export const layerWorker = (spawn: () => WorkerPort, seeds?: ReadonlyMap<WorkflowId, SealToken>): Layer.Layer<FlowVm> =>
  Layer.effect(FlowVm, makeWorkerFlowVm(spawn, seeds)).pipe(
    Layer.catchCause((cause) => {
      if (Cause.hasInterruptsOnly(cause)) {
        return Layer.effect(FlowVm, Effect.interrupt)
      }

      return Layer.unwrap(
        Effect.logWarning("The ForkFlow VM worker is unavailable; running the VM inline", Cause.pretty(cause)).pipe(
          Effect.as(FlowVm.layerInlineWithSeeds(seeds))
        )
      )
    })
  )
