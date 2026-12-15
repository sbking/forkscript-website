import { Command } from "@effect/ui"
import { Effect, Schema } from "effect"

import { SaveLinks } from "#services/save-links"

import { Messages } from "../app-message.ts"

export class WriteSealLink extends Command.Service<WriteSealLink>()("forkgame/WriteSealLink", {
  args: { hash: Schema.String, href: Schema.String },
  success: Messages,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runWriteSealLink() {
      const links = yield* SaveLinks

      return ({ hash, href }) =>
        links.writeHash(hash).pipe(
          Effect.andThen(links.copy(href)),
          Effect.map((copied) => Messages.CompletedWriteSealLink({ href, copied }))
        )
    })
  )
}
