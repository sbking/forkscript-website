import { Command } from "@effect/ui"
import { Effect, Schema, Predicate } from "effect"

import { StoryIdSchema } from "#domain/seal-token"
import { StoryVm } from "#services/story-vm"

import { AppMessageSchema } from "../app-message.ts"

export class ProveStory extends Command.Service<ProveStory>()("forkstory/ProveStory", {
  args: { request: Schema.Int, story: StoryIdSchema, source: Schema.NullOr(Schema.String) },
  success: AppMessageSchema,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* proveStoryStep1() {
      const vm = yield* StoryVm

      return ({ request, source, story }) =>
        vm.proveStory(story, source).pipe(
          Effect.match({
            onSuccess: (proof) => AppMessageSchema.SucceededProveStory({ request, story, source, proof }),
            onFailure: (error) =>
              AppMessageSchema.FailedProveStory({
                request,
                problem: {
                  message: error.message,
                  line: Predicate.isTagged(error, "ScriptCompileError") ? error.line : null,
                },
              }),
          })
        )
    })
  )
}
