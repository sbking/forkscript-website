import { Command } from "@effect/ui"
import { Effect } from "effect"

import { SessionIdSchema } from "#domain/flow"

import { FlowVm } from "../services/flow-vm.ts"

export class CloseSession extends Command.Service<CloseSession>()("forkflow/CloseSession", {
  args: { sessionId: SessionIdSchema },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runCloseSession() {
      const vm = yield* FlowVm

      return ({ sessionId }) => vm.closeSession(sessionId)
    })
  )
}
