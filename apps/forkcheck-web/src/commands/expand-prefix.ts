import { Command } from "@effect/ui"
import { Effect } from "effect"

import { CheckerClient } from "#services/checker-client"

import { Messages } from "../app-message.ts"
import { slice } from "./slice.ts"

export class ExpandPrefix extends Command.Service<ExpandPrefix>()("forkcheck/ExpandPrefix", {
  args: slice,
  success: Messages,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* expandPrefix() {
      const checker = yield* CheckerClient

      return ({ request, key, source, maxDepth, path }) =>
        checker.expandPrefix(source, path, maxDepth, 32).pipe(
          Effect.match({
            onSuccess: (nodes) => Messages.Expanded({ request, key, nodes }),
            onFailure: ({ message }) => Messages.FailedSlice({ request, message }),
          })
        )
    })
  )
}
