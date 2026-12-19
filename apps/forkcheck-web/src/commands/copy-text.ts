import { Command } from "@effect/ui"
import { Effect, Schema } from "effect"

import { CopyTarget } from "#domain/guide-content"
import { Clipboard } from "#services/clipboard"

import { Messages } from "../app-message.ts"

export class CopyText extends Command.Service<CopyText>()("forkcheck/CopyText", {
  args: { target: CopyTarget, text: Schema.String },
  success: Messages,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* copyText() {
      const clipboard = yield* Clipboard

      return ({ target, text }) =>
        clipboard.writeText(text).pipe(
          Effect.match({
            onSuccess: () => Messages.Copied({ target, text }),
            onFailure: ({ message }) => Messages.CopyFailed({ target, message }),
          })
        )
    })
  )
}
