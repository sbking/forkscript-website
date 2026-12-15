import { Command } from "@effect/ui"
import { Effect, Schema } from "effect"

import { bookmarkQuery, formatBookmark, SealTokenSchema, sealInfo, StoryIdSchema } from "#domain/seal-token"
import type { Bookmark } from "#domain/seal-token"
import { Bookmarks } from "#services/bookmarks"

import { AppMessageSchema } from "../app-message.ts"
import type { BookmarkNotice } from "../app-message.ts"

export class PublishBookmark extends Command.Service<PublishBookmark>()("forkstory/PublishBookmark", {
  args: {
    story: StoryIdSchema,
    token: SealTokenSchema,
    title: Schema.String,
    edited: Schema.Boolean,
  },
  success: AppMessageSchema,
  mode: "switch",
  group: ["story"],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* publishBookmarkStep1() {
      const links = yield* Bookmarks

      return ({ edited, story, title, token }) =>
        Effect.gen(function* publishBookmarkStep2() {
          const bookmark: Bookmark = edited ? { token, story, edited: true } : { token, story }
          const hash = formatBookmark(bookmark)
          const href = yield* links.hrefOf(hash)
          const previewHref = yield* links.hrefOf(bookmarkQuery(bookmark))
          const { bytes, magic } = sealInfo(token)
          const notice: BookmarkNotice = { story, token, title, magic, bytes, href, previewHref, copied: false }

          return AppMessageSchema.CompletedPublishBookmark({ notice, hash })
        })
    })
  )
}
