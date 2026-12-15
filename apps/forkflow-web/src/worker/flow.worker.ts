import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { attachWorkerEndpoint } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect, Option } from "effect"

import { FlowProtocol } from "../services/flow-protocol.ts"
import { FlowVm } from "../services/flow-vm.ts"

installBrowserYieldShim()

const serve = Effect.gen(function* runServe() {
  const vm = yield* FlowVm
  yield* attachWorkerEndpoint(FlowProtocol, {
    Initial: ({ audit, token, workflowId }) => vm.initial(workflowId, audit, Option.fromNullishOr(token)),
    Open: ({ seed, token, workflowId }) =>
      vm.openSession(workflowId, Option.fromNullishOr(token), Option.fromNullishOr(seed)),
    Wake: ({ hint, token }) => vm.wake(token, Option.fromNullishOr(hint)),
    Step: ({ choice, from, sessionId }) => vm.step(sessionId, from, choice),
    Walk: ({ from, paths, sessionId }) => vm.walk(sessionId, from, paths),
    Seal: ({ nodeId, sessionId }) => vm.seal(sessionId, nodeId),
    Audit: ({ nodeId, sessionId }) => vm.audit(sessionId, nodeId),
    Close: ({ sessionId }) => Effect.as(vm.closeSession(sessionId), null),
  })

  return yield* Effect.never
})

Effect.runFork(serve.pipe(Effect.provide(FlowVm.layerInline), Effect.scoped))
