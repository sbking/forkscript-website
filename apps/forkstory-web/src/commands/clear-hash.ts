import { Command } from "@effect/ui"
import { Effect } from "effect"

import { Bookmarks } from "#services/bookmarks"

export class ClearHash extends Command.Service<ClearHash>()("forkstory/ClearHash", {}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* clearHashStep1() {
      const links = yield* Bookmarks

      return () => links.clearHash
    })
  )
}
