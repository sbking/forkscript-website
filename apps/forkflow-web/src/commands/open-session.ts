import { Command } from "@effect/ui"
import { Effect, Schema, Option } from "effect"

import { WorkflowIdSchema } from "#domain/flow"
import { SealTokenSchema } from "#domain/seal-token"

import { AppMessage } from "../app-message.ts"
import { FlowVm } from "../services/flow-vm.ts"

export class OpenSession extends Command.Service<OpenSession>()("forkflow/OpenSession", {
  args: { workflowId: WorkflowIdSchema, token: Schema.NullOr(SealTokenSchema), request: Schema.Int },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runOpenSession() {
      const vm = yield* FlowVm

      return ({ request, token, workflowId }) =>
        vm.openSession(workflowId, Option.fromNullishOr(token)).pipe(
          Effect.match({
            onSuccess: (session) => AppMessage.SucceededOpenSession({ request, session }),
            onFailure: (error) => AppMessage.FailedOpenSession({ request, message: error.message }),
          })
        )
    })
  )
}
