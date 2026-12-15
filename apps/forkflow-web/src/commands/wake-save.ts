import { Command } from "@effect/ui"
import { Effect, Schema } from "effect"

import { parseSaveInput } from "#domain/seal-token"

import { AppMessage } from "../app-message.ts"
import { FlowVm } from "../services/flow-vm.ts"

export class WakeSave extends Command.Service<WakeSave>()("forkflow/WakeSave", {
  args: { text: Schema.String, request: Schema.Int },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runWakeSave() {
      const vm = yield* FlowVm

      return ({ request, text }) =>
        parseSaveInput(text).pipe(
          Effect.flatMap((link) => vm.wake(link.token, link.workflowId)),
          Effect.match({
            onSuccess: (session) => AppMessage.SucceededWakeSave({ request, session }),
            onFailure: (error) => AppMessage.FailedWakeSave({ request, message: error.message }),
          })
        )
    })
  )
}
