/**
 * The operations the page and the ForkDeck VM's Web Worker share, over `@forkscript-website/forkscript-runtime`'s
 * `WorkerChannel`: every payload, answer and failure is encoded and decoded with these Schemas on both ends.
 */
import { makeWorkerProtocol } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Schema } from "effect"

import { PuzzleId } from "../domain/Puzzles.ts"
import {
  DeckVmError,
  InitialState,
  NodeId,
  Objective,
  OpenedSession,
  SessionId,
  SolveMode,
  SolveReport,
  TurnNode,
} from "../domain/Turn.ts"

export const DeckProtocol = makeWorkerProtocol({
  Initial: {
    payload: Schema.Struct({ puzzleId: PuzzleId, mode: SolveMode, objective: Objective }),
    success: InitialState,
    error: DeckVmError,
  },
  Open: { payload: Schema.Struct({ puzzleId: PuzzleId }), success: OpenedSession, error: DeckVmError },
  Step: {
    payload: Schema.Struct({ sessionId: SessionId, from: NodeId, choice: Schema.String }),
    success: TurnNode,
    error: DeckVmError,
  },
  Solve: {
    payload: Schema.Struct({ sessionId: SessionId, nodeId: NodeId, mode: SolveMode, objective: Objective }),
    success: SolveReport,
    error: DeckVmError,
  },
  Close: { payload: Schema.Struct({ sessionId: SessionId }), success: Schema.Null },
})
export type DeckProtocol = typeof DeckProtocol
