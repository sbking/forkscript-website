import { Query } from "@effect/ui"
import { Effect, Option, Schema } from "effect"

import { FlowFailureSchema, InitialStateSchema, WorkflowIdSchema } from "#domain/flow"
import { SealTokenSchema } from "#domain/seal-token"

import { FlowVm } from "../services/flow-vm.ts"

export class InitialWorkflowState extends Query.Service<InitialWorkflowState>()("forkflow/InitialWorkflowState", {
  args: { workflowId: WorkflowIdSchema, audit: Schema.Boolean, save: Schema.NullOr(SealTokenSchema) },
  success: InitialStateSchema,
  error: FlowFailureSchema,
  staleTime: "1 hour",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runInitialWorkflowState() {
      const vm = yield* FlowVm

      return ({ audit, save, workflowId }) => vm.initial(workflowId, audit, Option.fromNullishOr(save))
    })
  )
}
