import { Command } from "@effect/ui"
import { Effect } from "effect"

import { SessionIdSchema } from "#domain/turn"
import { DeckVm } from "#services/deck-vm"

export class CloseSession extends Command.Service<CloseSession>()("forkdeck/CloseSession", {
  args: { sessionId: SessionIdSchema },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeCloseCommand() {
      const vm = yield* DeckVm

      return ({ sessionId }) => vm.closeSession(sessionId)
    })
  )
}
