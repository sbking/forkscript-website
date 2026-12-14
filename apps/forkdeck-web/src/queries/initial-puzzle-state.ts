import { Query } from "@effect/ui"
import { Effect } from "effect"

import { PuzzleIdSchema } from "#domain/puzzles"
import { DeckVmError, InitialStateSchema, ObjectiveSchema, SolveModeSchema } from "#domain/turn"
import { DeckVm } from "#services/deck-vm"

export class InitialPuzzleState extends Query.Service<InitialPuzzleState>()("forkdeck/InitialPuzzleState", {
  args: { puzzleId: PuzzleIdSchema, mode: SolveModeSchema, objective: ObjectiveSchema },
  success: InitialStateSchema,
  error: DeckVmError,
  staleTime: "1 hour",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeInitialQuery() {
      const vm = yield* DeckVm

      return ({ mode, objective, puzzleId }) => vm.initial(puzzleId, mode, objective)
    })
  )
}
