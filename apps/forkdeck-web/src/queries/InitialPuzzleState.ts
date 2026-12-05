import { Query } from "@effect/ui"
import { Effect } from "effect"

import { PuzzleId } from "#domain/Puzzles"
import { DeckVmError, InitialState, Objective, SolveMode } from "#domain/Turn"

import { DeckVm } from "../services/DeckVm.ts"

/**
 * A puzzle's first decision and the proof from it, as the ForkScript VM reports them: the server renders the boss,
 * the hand, the relics and the proved verdict on the first response, and the page adopts the result on hydration.
 *
 * Each fetch is one bounded guest run (`DeckVm.initial`) that ends with the fetch, so a server render never leaves a
 * guest running. On the page the same run happens in the VM worker when the mode or objective changes.
 */
export class InitialPuzzleState extends Query.Service<InitialPuzzleState>()("forkdeck/InitialPuzzleState", {
  args: { puzzleId: PuzzleId, mode: SolveMode, objective: Objective },
  success: InitialState,
  error: DeckVmError,
  staleTime: "1 hour",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* DeckVm
      return ({ mode, objective, puzzleId }) => vm.initial(puzzleId, mode, objective)
    })
  )
}
