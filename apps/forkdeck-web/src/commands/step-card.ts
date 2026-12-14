import { Command } from "@effect/ui"
import { Effect, Schema } from "effect"

import { SessionIdSchema, NodeIdSchema } from "#domain/turn"
import { DeckVm } from "#services/deck-vm"

import { Messages } from "../app-message.ts"

export class StepCard extends Command.Service<StepCard>()("forkdeck/StepCard", {
  args: { sessionId: SessionIdSchema, from: NodeIdSchema, choice: Schema.String },
  success: Messages,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeStepCommand() {
      const vm = yield* DeckVm

      return ({ choice, from, sessionId }) =>
        vm.step(sessionId, from, choice).pipe(
          Effect.match({
            onSuccess: (node) => Messages.SucceededStepCard({ sessionId, node }),
            onFailure: (error) => Messages.FailedStepCard({ sessionId, message: error.message }),
          })
        )
    })
  )
}
