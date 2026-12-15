import { Command } from "@effect/ui"
import { Effect, Schema, Predicate } from "effect"

import { SessionIdSchema } from "#domain/seal-token"
import { StoryNodeIdSchema } from "#domain/story-types"
import { StoryVm } from "#services/story-vm"

import { AppMessageSchema } from "../app-message.ts"

export class ChooseStory extends Command.Service<ChooseStory>()("forkstory/ChooseStory", {
  args: { sessionId: SessionIdSchema, from: StoryNodeIdSchema, choices: Schema.Array(Schema.Int) },
  success: AppMessageSchema,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* chooseStoryStep1() {
      const vm = yield* StoryVm

      return ({ choices, from, sessionId }) =>
        vm.pathStory(sessionId, from, choices).pipe(
          Effect.match({
            onSuccess: (nodes) => AppMessageSchema.SucceededChooseStory({ sessionId, nodes }),
            onFailure: (error) =>
              AppMessageSchema.FailedChooseStory({
                sessionId,
                message: error.message,
                lost: Predicate.isTagged(error, "SessionNotFoundError"),
              }),
          })
        )
    })
  )
}
