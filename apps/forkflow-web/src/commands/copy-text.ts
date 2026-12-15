import { Command } from "@effect/ui"
import { Effect, Schema } from "effect"

import { AppMessage } from "../app-message.ts"
import { SaveLinks } from "../services/save-links.ts"

export class CopyText extends Command.Service<CopyText>()("forkflow/CopyText", {
  args: { text: Schema.String, what: Schema.String },
  success: AppMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runCopyText() {
      const links = yield* SaveLinks

      return ({ text, what }) =>
        Effect.map(links.copy(text), (copied) => AppMessage.CompletedCopyText({ what, copied }))
    })
  )
}
