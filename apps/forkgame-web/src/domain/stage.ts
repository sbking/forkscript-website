import { Schema } from "effect"

import { BoardStateSchema, DeathReasonSchema, GhostTrailSchema, MoveSchema, OutcomeSchema } from "./game-state.ts"
import { LevelDraftSchema } from "./level.ts"

export const StageCueSchema = Schema.Struct({
  seq: Schema.Int,
  kind: Schema.Literals(["snap", "step", "rewind", "forward"]),
  move: Schema.NullOr(MoveSchema),
  from: Schema.NullOr(BoardStateSchema),
})

export type StageCue = typeof StageCueSchema.Type

export const StageSceneSchema = Schema.Struct({
  level: LevelDraftSchema,
  board: BoardStateSchema,
  status: OutcomeSchema,
  reason: Schema.NullOr(DeathReasonSchema),
  cue: StageCueSchema,

  insight: Schema.NullOr(Schema.Array(Schema.Int)),
  ghosts: Schema.NullOr(Schema.Array(GhostTrailSchema)),
  softlock: Schema.Boolean,
  editing: Schema.Boolean,
})

export type StageScene = typeof StageSceneSchema.Type

export const StagePointerSchema = Schema.Struct({
  kind: Schema.Literals(["down", "move", "up", "leave", "cancel"]),
  tile: Schema.Int,
  x: Schema.Finite,
  y: Schema.Finite,
  pointerType: Schema.String,
})

export type StagePointer = typeof StagePointerSchema.Type
