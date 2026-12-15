import { Command } from "@effect/ui"
import { Effect, Schema } from "effect"

import { WorkflowIdSchema, NodeIdSchema, SessionIdSchema } from "#domain/flow"
import { saveHash, saveSearch, sealInfo } from "#domain/seal-token"

import { AppMessage } from "../app-message.ts"
import { FlowVm } from "../services/flow-vm.ts"
import { SaveLinks } from "../services/save-links.ts"

export class SealNode extends Command.Service<SealNode>()("forkflow/SealNode", {
  args: {
    sessionId: SessionIdSchema,
    request: Schema.Int,
    nodeId: NodeIdSchema,
    workflowId: WorkflowIdSchema,
    askId: Schema.String,
    step: Schema.Int,
    line: Schema.Int,
    origin: Schema.String,
  },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runSealNode() {
      const vm = yield* FlowVm
      const links = yield* SaveLinks

      return ({ askId, line, nodeId, origin, request, sessionId, step, workflowId }) =>
        vm.seal(sessionId, nodeId).pipe(
          Effect.flatMap((token) =>
            links.pageUrl.pipe(
              Effect.map((page) => {
                const info = sealInfo(token)

                return AppMessage.SucceededSealNode({
                  sessionId,
                  request,
                  seal: {
                    token,
                    nodeId,

                    bytes: info.bytes,
                    workflowId,
                    askId,
                    step,
                    line,
                    origin,
                    hashLink: `${page}${saveHash(token, workflowId)}`,
                    previewLink: `${page}${saveSearch(token, workflowId)}`,
                  },
                })
              })
            )
          ),
          Effect.catchTag("FlowVmError", (failure) =>
            Effect.succeed(AppMessage.FailedSealNode({ sessionId, request, message: failure.message }))
          )
        )
    })
  )
}
