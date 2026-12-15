import { Command } from "@effect/ui"
import { Effect, Option } from "effect"

import { NodeIdSchema, SessionIdSchema } from "#domain/game-state"
import { ForkGameVm } from "#services/fork-game-vm"

import { Messages, SearchPurposeSchema } from "../app-message.ts"

export class RunForesight extends Command.Service<RunForesight>()("forkgame/RunForesight", {
  args: { sessionId: SessionIdSchema, nodeId: NodeIdSchema, purpose: SearchPurposeSchema },
  success: Messages,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runRunForesight() {
      const vm = yield* ForkGameVm

      return ({ nodeId, purpose, sessionId }) =>
        vm.foresight(sessionId, nodeId, Option.none()).pipe(
          Effect.match({
            onSuccess: (report) => Messages.SucceededRunForesight({ sessionId, nodeId, purpose, report }),
            onFailure: (error) => Messages.FailedRunForesight({ sessionId, nodeId, message: error.message }),
          })
        )
    })
  )
}
