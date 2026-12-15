import { Command } from "@effect/ui"
import { Effect, Schema } from "effect"

import { NodeIdSchema, SessionIdSchema } from "#domain/game-state"
import { ForkGameVm } from "#services/fork-game-vm"

import { Messages } from "../app-message.ts"

export class StepMove extends Command.Service<StepMove>()("forkgame/StepMove", {
  args: { sessionId: SessionIdSchema, from: NodeIdSchema, move: Schema.Literals(["N", "S", "E", "W", "WAIT"]) },
  success: Messages,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runStepMove() {
      const vm = yield* ForkGameVm

      return ({ from, move, sessionId }) =>
        vm.step(sessionId, from, move).pipe(
          Effect.match({
            onSuccess: (node) => Messages.SucceededStepMove({ sessionId, from, move, node }),
            onFailure: (error) => Messages.FailedStepMove({ sessionId, message: error.message }),
          })
        )
    })
  )
}
