import { Command } from "@effect/ui"
import { Effect, Schema } from "effect"

import { SealTokenSchema, StoryIdSchema } from "#domain/seal-token"
import { StoryVm } from "#services/story-vm"

import { AppMessageSchema } from "../app-message.ts"

export class OpenStory extends Command.Service<OpenStory>()("forkstory/OpenStory", {
  args: {
    request: Schema.Int,
    story: StoryIdSchema,
    source: Schema.NullOr(Schema.String),
    token: Schema.NullOr(SealTokenSchema),
    edited: Schema.Boolean,
    path: Schema.Array(Schema.Int),
  },
  success: AppMessageSchema,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* openStoryStep1() {
      const vm = yield* StoryVm

      return ({ edited, path, request, source, story, token }) =>
        vm.openStory(story, source, token).pipe(
          Effect.match({
            onSuccess: (opened) =>
              AppMessageSchema.SucceededOpenStory({ request, story, opened, source, token, edited, path }),
            onFailure: (error) => AppMessageSchema.FailedOpenStory({ request, message: error.message }),
          })
        )
    })
  )
}
