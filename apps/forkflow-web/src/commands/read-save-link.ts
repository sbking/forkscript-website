import { Command } from "@effect/ui"
import { Effect } from "effect"

import { AppMessage } from "../app-message.ts"
import { SaveLinks } from "../services/save-links.ts"

export class ReadSaveLink extends Command.Service<ReadSaveLink>()("forkflow/ReadSaveLink", {
  success: AppMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runReadSaveLink() {
      const links = yield* SaveLinks

      return () => links.readHash.pipe(Effect.map((hash) => AppMessage.CompletedReadSaveLink({ hash })))
    })
  )
}
