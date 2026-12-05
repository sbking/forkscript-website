/**
 * The ForkFlow VM's module Web Worker: the inline VM behind the shared `WorkerChannel` endpoint, so audits run off the
 * page's thread. Each call runs in its own fiber; the page's cancellation interrupts it, which stops an audit inside
 * the VM and keeps the session.
 */
import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { attachWorkerEndpoint } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect, Option } from "effect"

import { FlowProtocol } from "../services/FlowProtocol.ts"
import { makeInlineFlowVm } from "../services/InlineFlowVm.ts"

// The VM yields between bytecode slices with `setImmediate`, which a Worker lacks: install it before the VM starts.
installBrowserYieldShim()

const serve = Effect.gen(function* () {
  const vm = yield* makeInlineFlowVm
  yield* attachWorkerEndpoint(FlowProtocol, {
    Initial: ({ audit, token, workflowId }) => vm.initial(workflowId, audit, Option.fromNullishOr(token)),
    Open: ({ token, workflowId }) => vm.openSession(workflowId, Option.fromNullishOr(token)),
    Wake: ({ hint, token }) => vm.wake(token, Option.fromNullishOr(hint)),
    Step: ({ choice, from, sessionId }) => vm.step(sessionId, from, choice),
    Walk: ({ from, paths, sessionId }) => vm.walk(sessionId, from, paths),
    Seal: ({ nodeId, sessionId }) => vm.seal(sessionId, nodeId),
    Audit: ({ nodeId, sessionId }) => vm.audit(sessionId, nodeId),
    Close: ({ sessionId }) => Effect.as(vm.closeSession(sessionId), null),
  })
  return yield* Effect.never
})

Effect.runFork(Effect.scoped(serve))
