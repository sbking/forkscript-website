import { Command } from "@effect/ui"
import { Effect } from "effect"

import { SessionIdSchema } from "#domain/flow"
import { rootId } from "#domain/timeline"

import { AppMessage } from "../app-message.ts"
import { FlowVm } from "../services/flow-vm.ts"

export class AuditSession extends Command.Service<AuditSession>()("forkflow/AuditSession", {
  args: { sessionId: SessionIdSchema },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runAuditSession() {
      const vm = yield* FlowVm

      return ({ sessionId }) =>
        vm.audit(sessionId, rootId).pipe(
          Effect.match({
            onSuccess: (report) => AppMessage.SucceededAuditSession({ sessionId, report }),
            onFailure: (error) => AppMessage.FailedAuditSession({ sessionId, message: error.message }),
          })
        )
    })
  )
}
