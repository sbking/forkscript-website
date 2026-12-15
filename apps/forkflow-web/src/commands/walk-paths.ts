import { Command } from "@effect/ui"
import { Effect, Schema } from "effect"

import { NodeIdSchema, SessionIdSchema } from "#domain/flow"

import { AppMessage, WalkTargetSchema } from "../app-message.ts"
import { FlowVm } from "../services/flow-vm.ts"

export class WalkPaths extends Command.Service<WalkPaths>()("forkflow/WalkPaths", {
  args: {
    sessionId: SessionIdSchema,
    from: NodeIdSchema,
    paths: Schema.Array(Schema.Array(Schema.String)),
    target: WalkTargetSchema,
  },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runWalkPaths() {
      const vm = yield* FlowVm

      return ({ from, paths, sessionId, target }) =>
        vm.walk(sessionId, from, paths).pipe(
          Effect.match({
            onSuccess: (walked) => AppMessage.SucceededWalkPaths({ sessionId, target, paths: walked }),
            onFailure: (error) => AppMessage.FailedWalkPaths({ sessionId, message: error.message }),
          })
        )
    })
  )
}
