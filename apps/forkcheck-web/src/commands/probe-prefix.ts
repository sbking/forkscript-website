import { Command } from "@effect/ui"
import { Effect } from "effect"

import { CheckerClient } from "#services/checker-client"

import { Messages } from "../app-message.ts"
import { slice } from "./slice.ts"

export class ProbePrefix extends Command.Service<ProbePrefix>()("forkcheck/ProbePrefix", {
  args: slice,
  success: Messages,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* probePrefix() {
      const checker = yield* CheckerClient

      return ({ request, source, maxDepth, path }) =>
        checker.probePrefix(source, path, maxDepth, 400).pipe(
          Effect.match({
            onSuccess: (result) => Messages.Probed({ request, stats: result.prefixStats }),
            onFailure: ({ message }) => Messages.FailedSlice({ request, message }),
          })
        )
    })
  )
}
