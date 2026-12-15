import { Command } from "@effect/ui"
import { Effect } from "effect"

import { Bookmarks } from "#services/bookmarks"

import { AppMessageSchema } from "../app-message.ts"

export class ReadHash extends Command.Service<ReadHash>()("forkstory/ReadHash", { success: AppMessageSchema }) {
  static readonly layer = this.toLayer(
    Effect.gen(function* readHashStep1() {
      const links = yield* Bookmarks

      return () => links.readHash.pipe(Effect.map((hash) => AppMessageSchema.CompletedReadHash({ hash })))
    })
  )
}
