import { Query } from "@effect/ui"
import { Effect, Schema } from "effect"

import { StoryFailureSchema } from "#domain/errors"
import { SealTokenSchema, StoryIdSchema } from "#domain/seal-token"
import { StoryProofSchema, StoryPeekSchema } from "#domain/story-types"

import { ModeSchema } from "../routes.ts"
import { StoryVm } from "../services/story-vm.ts"

export const InitialStageSchema = Schema.Struct({
  kind: Schema.Literal("story"),
  story: StoryIdSchema,
  ...StoryPeekSchema.fields,
  proof: Schema.NullOr(StoryProofSchema),
})

export type InitialStage = typeof InitialStageSchema.Type

export class LoadInitialStage extends Query.Service<LoadInitialStage>()("forkstory/initial-stage", {
  args: { story: StoryIdSchema, mode: ModeSchema, save: Schema.NullOr(SealTokenSchema) },
  success: InitialStageSchema,
  error: StoryFailureSchema,
  staleTime: "1 hour",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* initialStageStep1() {
      const vm = yield* StoryVm

      return ({ mode, save, story }) =>
        Effect.all({
          opening: vm.peekStory(story, save),
          proof: mode === "prove" && save === null ? vm.proveStory(story, null) : Effect.succeed(null),
        }).pipe(Effect.map(({ proof, opening }) => ({ kind: "story" as const, story, ...opening, proof })))
    })
  )
}
