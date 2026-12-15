import { Command } from "@effect/ui"
import { Effect, Schema } from "effect"

import { Clipboard } from "#services/clipboard"

import { Messages } from "../app-message.ts"

export class CopyReplay extends Command.Service<CopyReplay>()("forkcheck/CopyReplay", {
  args: { decisions: Schema.String },
  success: Messages,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* copyReplay() {
      const clipboard = yield* Clipboard

      return ({ decisions }) =>
        clipboard.writeText(decisions).pipe(
          Effect.match({
            onSuccess: () => Messages.Copied({ decisions }),
            onFailure: ({ message }) => Messages.CopyFailed({ message }),
          })
        )
    })
  )
}
