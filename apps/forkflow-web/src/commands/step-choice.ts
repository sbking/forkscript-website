import { Command } from "@effect/ui"
import { Effect, Schema } from "effect"

import { NodeIdSchema, SessionIdSchema } from "#domain/flow"
import { LaneSchema } from "#domain/timeline"

import { AppMessage } from "../app-message.ts"
import { FlowVm } from "../services/flow-vm.ts"

export class StepChoice extends Command.Service<StepChoice>()("forkflow/StepChoice", {
  args: { sessionId: SessionIdSchema, from: NodeIdSchema, choice: Schema.String, lane: LaneSchema },
  success: AppMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runStepChoice() {
      const vm = yield* FlowVm

      return ({ choice, from, lane, sessionId }) =>
        vm.step(sessionId, from, choice).pipe(
          Effect.match({
            onSuccess: (node) => AppMessage.SucceededStepChoice({ sessionId, lane, node }),
            onFailure: (error) => AppMessage.FailedStepChoice({ sessionId, message: error.message }),
          })
        )
    })
  )
}
