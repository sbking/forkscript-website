import { makeWorkerProtocol } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Schema } from "effect"

import { PuzzleIdSchema } from "#domain/puzzles"
import {
  DeckVmError,
  InitialStateSchema,
  NodeIdSchema,
  ObjectiveSchema,
  OpenedSessionSchema,
  SessionIdSchema,
  SolveModeSchema,
  SolveReportSchema,
  TurnNodeSchema,
} from "#domain/turn"

export const DeckProtocol = makeWorkerProtocol({
  Initial: {
    payload: Schema.Struct({ puzzleId: PuzzleIdSchema, mode: SolveModeSchema, objective: ObjectiveSchema }),
    success: InitialStateSchema,
    error: DeckVmError,
  },
  Open: { payload: Schema.Struct({ puzzleId: PuzzleIdSchema }), success: OpenedSessionSchema, error: DeckVmError },
  Step: {
    payload: Schema.Struct({ sessionId: SessionIdSchema, from: NodeIdSchema, choice: Schema.String }),
    success: TurnNodeSchema,
    error: DeckVmError,
  },
  Solve: {
    payload: Schema.Struct({
      sessionId: SessionIdSchema,
      nodeId: NodeIdSchema,
      mode: SolveModeSchema,
      objective: ObjectiveSchema,
    }),
    success: SolveReportSchema,
    error: DeckVmError,
  },
  Close: { payload: Schema.Struct({ sessionId: SessionIdSchema }), success: Schema.Null },
})
