import { Command } from "@effect/ui"
import { Effect } from "effect"

import { NodeIdSchema, SessionIdSchema } from "#domain/game-state"
import { ForkGameVm } from "#services/fork-game-vm"

import { Messages } from "../app-message.ts"

export class JumpToNode extends Command.Service<JumpToNode>()("forkgame/JumpToNode", {
  args: { sessionId: SessionIdSchema, id: NodeIdSchema },
  success: Messages,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runJumpToNode() {
      const vm = yield* ForkGameVm

      return ({ id, sessionId }) =>
        vm.jumpTo(sessionId, id).pipe(
          Effect.match({
            onSuccess: (node) => Messages.SucceededJumpToNode({ sessionId, node }),
            onFailure: (error) => Messages.FailedJumpToNode({ sessionId, message: error.message }),
          })
        )
    })
  )
}
