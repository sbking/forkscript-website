import { Schema } from "effect"

import { BoardState, DeathReason, GhostTrail, Move, Outcome } from "./GameState.ts"
import { LevelShape } from "./Level.ts"

/**
 * How the stage should get from the board it shows to the next one: cut to it, animate one step (with the board it
 * started from), or sweep back or forward through the timeline. `seq` grows with every cue, so the same cue twice
 * animates twice.
 */
export const StageCue = Schema.Struct({
  seq: Schema.Int,
  kind: Schema.Literals(["snap", "step", "rewind", "forward"]),
  move: Schema.NullOr(Move),
  from: Schema.NullOr(BoardState),
})
export type StageCue = typeof StageCue.Type

/** Everything the canvas draws: the level, the board the VM reported, and the overlays the panel turned on. */
export const StageScene = Schema.Struct({
  level: LevelShape,
  board: BoardState,
  status: Outcome,
  reason: Schema.NullOr(DeathReason),
  cue: StageCue,
  /** The winning line's tiles, from the player's tile on. */
  insight: Schema.NullOr(Schema.Array(Schema.Int)),
  ghosts: Schema.NullOr(Schema.Array(GhostTrail)),
  softlock: Schema.Boolean,
  editing: Schema.Boolean,
})
export type StageScene = typeof StageScene.Type

/** A pointer fact on the board, with its tile (`-1` off the grid) and position in CSS pixels. */
export const StagePointer = Schema.Struct({
  kind: Schema.Literals(["down", "move", "up", "leave", "cancel"]),
  tile: Schema.Int,
  x: Schema.Finite,
  y: Schema.Finite,
  pointerType: Schema.String,
})
export type StagePointer = typeof StagePointer.Type
