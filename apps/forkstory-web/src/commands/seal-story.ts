import { Command } from "@effect/ui"
import { Effect, Schema, Predicate } from "effect"

import { SessionIdSchema, StoryIdSchema } from "#domain/seal-token"
import { StoryNodeIdSchema } from "#domain/story-types"
import { StoryVm } from "#services/story-vm"

import { AppMessageSchema } from "../app-message.ts"

export class SealStory extends Command.Service<SealStory>()("forkstory/SealStory", {
  args: { sessionId: SessionIdSchema, story: StoryIdSchema, node: StoryNodeIdSchema, title: Schema.String },
  success: AppMessageSchema,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* sealStoryStep1() {
      const vm = yield* StoryVm

      return ({ node, sessionId, story, title }) =>
        vm.sealStory(sessionId, node).pipe(
          Effect.match({
            onSuccess: (seal) => AppMessageSchema.SucceededSealStory({ sessionId, story, token: seal.token, title }),
            onFailure: (error) =>
              AppMessageSchema.FailedSealStory({
                sessionId,
                message: error.message,
                lost: Predicate.isTagged(error, "SessionNotFoundError"),
              }),
          })
        )
    })
  )
}
