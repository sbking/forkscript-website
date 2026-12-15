import { Command } from "@effect/ui"
import { Effect } from "effect"

import { SaveLinks } from "#services/save-links"

import { Messages } from "../app-message.ts"

export class ReadSaveLink extends Command.Service<ReadSaveLink>()("forkgame/ReadSaveLink", {
  success: Messages,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runReadSaveLink() {
      const links = yield* SaveLinks

      return () => links.readHash.pipe(Effect.map((hash) => Messages.CompletedReadSaveLink({ hash })))
    })
  )
}
