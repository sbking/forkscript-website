import { Query } from "@effect/ui"
import { Effect, Schema } from "effect"

import { StoryFailure } from "#domain/Errors"
import { StoryProof, StoryView } from "#domain/GlassLedger"
import { SealToken, StoryId } from "#domain/SealToken"

import { Mode } from "../routes.ts"
import { StoryVm } from "../services/StoryVm.ts"

/** What the first response shows, read from the VM on the server. */
export const InitialStage = Schema.Struct({
  kind: Schema.Literal("story"),
  story: StoryId,
  view: StoryView,
  proof: Schema.NullOr(StoryProof),
})
export type InitialStage = typeof InitialStage.Type

/**
 * The page's first state from the VM, so the server renders the real opening passage (or bookmark) and proof for
 * either `I. The Glass Ledger` or `II. Room 4B`.
 */
export class LoadInitialStage extends Query.Service<LoadInitialStage>()("forkstory/InitialStage", {
  args: { story: StoryId, mode: Mode, save: Schema.NullOr(SealToken) },
  success: InitialStage,
  error: StoryFailure,
  staleTime: "1 hour",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* StoryVm
      return ({ mode, save, story }) =>
        Effect.all({
          view: vm.peekStory(story, save),
          proof: mode === "prove" && save === null ? vm.proveStory(story, null) : Effect.succeed(null),
        }).pipe(Effect.map(({ proof, view }) => ({ kind: "story" as const, story, view, proof })))
    })
  )
}
