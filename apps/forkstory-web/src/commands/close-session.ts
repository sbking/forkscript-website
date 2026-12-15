import { Command } from "@effect/ui"
import { Effect } from "effect"

import { SessionIdSchema } from "#domain/seal-token"
import { StoryVm } from "#services/story-vm"

export class CloseSession extends Command.Service<CloseSession>()("forkstory/CloseSession", {
  args: { sessionId: SessionIdSchema },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* closeSessionStep1() {
      const vm = yield* StoryVm

      return ({ sessionId }) => vm.closeSession(sessionId)
    })
  )
}
