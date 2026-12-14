import { attachWorkerEndpoint } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import type { WorkerEndpointPort } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect } from "effect"

import { DeckProtocol } from "./deck-protocol.ts"
import { DeckVm } from "./deck-vm.ts"

export const attachDeck = Effect.fn("DeckVm.attachEndpoint")(function* attachDeck(port?: WorkerEndpointPort) {
  const vm = yield* DeckVm
  yield* attachWorkerEndpoint(
    DeckProtocol,
    {
      Initial: ({ mode, objective, puzzleId }) => vm.initial(puzzleId, mode, objective),
      Open: ({ puzzleId }) => vm.openSession(puzzleId),
      Step: ({ choice, from, sessionId }) => vm.step(sessionId, from, choice),
      Solve: ({ mode, nodeId, objective, sessionId }) => vm.solve(sessionId, nodeId, mode, objective),
      Close: ({ sessionId }) => Effect.as(vm.closeSession(sessionId), null),
    },
    { port }
  )
})
