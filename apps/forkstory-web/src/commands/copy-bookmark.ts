import { Command } from "@effect/ui"
import { Effect, Schema } from "effect"

import { StoryIdSchema } from "#domain/seal-token"
import { Bookmarks } from "#services/bookmarks"

import { AppMessageSchema } from "../app-message.ts"

export class CopyBookmark extends Command.Service<CopyBookmark>()("forkstory/CopyBookmark", {
  args: { story: StoryIdSchema, text: Schema.String, sealed: Schema.Boolean },
  success: AppMessageSchema,
  mode: "switch",
  group: ["story"],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* copyBookmarkStep1() {
      const links = yield* Bookmarks

      return ({ sealed, story, text }) =>
        Effect.map(links.copy(text), (copied) =>
          AppMessageSchema.CompletedCopyBookmark({ story, href: text, copied, sealed })
        )
    })
  )
}
