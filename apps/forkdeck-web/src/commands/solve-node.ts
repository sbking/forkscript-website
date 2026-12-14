import { Command } from "@effect/ui"
import { Effect } from "effect"

import { solveKey } from "#domain/timeline"
import { SessionIdSchema, NodeIdSchema, SolveModeSchema, ObjectiveSchema } from "#domain/turn"
import { DeckVm } from "#services/deck-vm"

import { Messages } from "../app-message.ts"

export class SolveNode extends Command.Service<SolveNode>()("forkdeck/SolveNode", {
  args: { sessionId: SessionIdSchema, nodeId: NodeIdSchema, mode: SolveModeSchema, objective: ObjectiveSchema },
  success: Messages,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeSolveCommand() {
      const vm = yield* DeckVm

      return ({ mode, nodeId, objective, sessionId }) => {
        const key = solveKey(nodeId, mode, objective)

        return vm.solve(sessionId, nodeId, mode, objective).pipe(
          Effect.match({
            onSuccess: (report) => Messages.SucceededSolveNode({ sessionId, key, report }),
            onFailure: (error) => Messages.FailedSolveNode({ sessionId, key, message: error.message }),
          })
        )
      }
    })
  )
}
