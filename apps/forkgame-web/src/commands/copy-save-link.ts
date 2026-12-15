import { Command } from "@effect/ui"
import { Effect, Schema } from "effect"

import { SaveLinks } from "#services/save-links"

import { Messages } from "../app-message.ts"

export class CopySaveLink extends Command.Service<CopySaveLink>()("forkgame/CopySaveLink", {
  args: { text: Schema.String },
  success: Messages,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runCopySaveLink() {
      const links = yield* SaveLinks

      return ({ text }) => Effect.map(links.copy(text), (copied) => Messages.CompletedCopySaveLink({ copied }))
    })
  )
}
