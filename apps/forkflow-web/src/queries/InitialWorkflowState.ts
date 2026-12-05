import { Query } from "@effect/ui"
import { Effect, Option, Schema } from "effect"

import { FlowFailure, InitialState, WorkflowId } from "#domain/Flow"
import { SealToken } from "#domain/SealToken"

import { FlowVm } from "../services/FlowVm.ts"

/**
 * A workflow's first `wf.ask(...)` pause as the ForkScript VM reports it (or the pause a `?save=` token wakes to),
 * and in Audit Policy mode the exhaustive policy audit, so the server renders the real decision, ledger, source
 * cursor and proofs on the first response, and the page adopts them on hydration.
 *
 * Each fetch is one bounded guest run (`FlowVm.initial`) that ends with the fetch, so a server render never leaves a
 * guest running, whatever `?save=` it was handed. On the page the same run happens in the VM worker.
 */
export class InitialWorkflowState extends Query.Service<InitialWorkflowState>()("forkflow/InitialWorkflowState", {
  args: { workflowId: WorkflowId, audit: Schema.Boolean, save: Schema.NullOr(SealToken) },
  success: InitialState,
  error: FlowFailure,
  staleTime: "1 hour",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* FlowVm
      return ({ audit, save, workflowId }) => vm.initial(workflowId, audit, Option.fromNullishOr(save))
    })
  )
}
