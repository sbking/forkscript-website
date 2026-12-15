import { Command } from "@effect/ui"
import { Effect, Schema } from "effect"

import { Bookmarks } from "#services/bookmarks"

export class WriteHash extends Command.Service<WriteHash>()("forkstory/WriteHash", {
  args: { hash: Schema.String },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* writeHashStep1() {
      const links = yield* Bookmarks

      return ({ hash }) => links.writeHash(hash)
    })
  )
}
