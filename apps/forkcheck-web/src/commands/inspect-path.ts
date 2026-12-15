import { Command } from "@effect/ui"
import { Effect } from "effect"

import { CheckerClient } from "#services/checker-client"

import { Messages } from "../app-message.ts"
import { slice } from "./slice.ts"

export class InspectPath extends Command.Service<InspectPath>()("forkcheck/InspectPath", {
  args: slice,
  success: Messages,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* inspectPath() {
      const checker = yield* CheckerClient

      return ({ request, key, source, maxDepth, path }) =>
        checker.inspectPath(source, path, maxDepth).pipe(
          Effect.match({
            onSuccess: (spine) => Messages.Inspected({ request, key, spine }),
            onFailure: ({ message }) => Messages.FailedSlice({ request, message }),
          })
        )
    })
  )
}
