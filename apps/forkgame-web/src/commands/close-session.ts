import { Command } from "@effect/ui"
import { Effect } from "effect"

import { SessionIdSchema } from "#domain/game-state"
import { ForkGameVm } from "#services/fork-game-vm"

export class CloseSession extends Command.Service<CloseSession>()("forkgame/CloseSession", {
  args: { sessionId: SessionIdSchema },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runCloseSession() {
      const vm = yield* ForkGameVm

      return ({ sessionId }) => vm.closeSession(sessionId)
    })
  )
}
