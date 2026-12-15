import { Command } from "@effect/ui"
import { Effect, Schema } from "effect"

import { SearchOptions } from "#domain/studio-state"
import { CheckerClient } from "#services/checker-client"

import { Messages } from "../app-message.ts"

export class RunCheck extends Command.Service<RunCheck>()("forkcheck/RunCheck", {
  args: { request: Schema.Int, source: Schema.String, options: SearchOptions, debounce: Schema.Boolean },
  success: Messages,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runCheck() {
      const checker = yield* CheckerClient

      return ({ request, source, options, debounce }) =>
        checker.checkSource(source, options).pipe(
          Effect.delay(debounce ? "320 millis" : "0 millis"),
          Effect.match({
            onSuccess: (run) => Messages.Checked({ request, run }),
            onFailure: ({ message, line }) => Messages.FailedCheck({ request, message, line }),
          })
        )
    })
  )
}
