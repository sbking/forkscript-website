/**
 * The ForkDeck VM's module Web Worker: the inline VM behind the shared `WorkerChannel` endpoint, so solves run off the
 * page's thread. Each call runs in its own fiber; the page's cancellation interrupts it, which stops a solve inside
 * the VM and keeps the session.
 */
import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { attachWorkerEndpoint } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect } from "effect"

import { DeckProtocol } from "../services/DeckProtocol.ts"
import { makeInlineDeckVm } from "../services/InlineDeckVm.ts"

// The VM yields between bytecode slices with `setImmediate`, which a Worker lacks: install it before the VM starts.
installBrowserYieldShim()

const serve = Effect.gen(function* () {
  const vm = yield* makeInlineDeckVm
  yield* attachWorkerEndpoint(DeckProtocol, {
    Initial: ({ mode, objective, puzzleId }) => vm.initial(puzzleId, mode, objective),
    Open: ({ puzzleId }) => vm.openSession(puzzleId),
    Step: ({ choice, from, sessionId }) => vm.step(sessionId, from, choice),
    Solve: ({ mode, nodeId, objective, sessionId }) => vm.solve(sessionId, nodeId, mode, objective),
    Close: ({ sessionId }) => Effect.as(vm.closeSession(sessionId), null),
  })
  return yield* Effect.never
})

Effect.runFork(Effect.scoped(serve))
