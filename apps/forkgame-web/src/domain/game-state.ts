import { Schema } from "effect"

import { GameVmError } from "./game-vm-error.ts"
import { InvalidLevelError } from "./invalid-level-error.ts"
import { InvalidSaveTokenError } from "./invalid-save-token-error.ts"
import { SessionNotFoundError } from "./session-not-found-error.ts"

export const MoveSchema = Schema.Literals(["N", "S", "E", "W", "WAIT"])

export type Move = typeof MoveSchema.Type

export const Moves: readonly Move[] = ["WAIT", "N", "S", "E", "W"]

export const OutcomeSchema = Schema.Literals(["playing", "win", "dead", "timeout"])

export type Outcome = typeof OutcomeSchema.Type

export const DeathReasonSchema = Schema.Literals(["goal", "laser", "pit", "sentinel", "out_of_turns"])

export type DeathReason = typeof DeathReasonSchema.Type

export const GuestBoardSchema = Schema.Struct({
  player: Schema.Int,
  crates: Schema.Array(Schema.Int),
  pits: Schema.Array(Schema.Int),
  doorsOpen: Schema.Boolean,
  beams: Schema.Array(Schema.Int),
  sentinels: Schema.Array(Schema.Int),
  phases: Schema.Array(Schema.Int),
  turn: Schema.Int,
  turnsLeft: Schema.Int,
})

export type GuestBoard = typeof GuestBoardSchema.Type

export const BoardStateSchema = Schema.Struct({
  grid: Schema.Array(Schema.String),
  width: Schema.Int,
  ...GuestBoardSchema.fields,
})

export type BoardState = typeof BoardStateSchema.Type

export const NodeIdSchema = Schema.Int.pipe(Schema.brand("NodeId"))

export type NodeId = typeof NodeIdSchema.Type

export const SessionIdSchema = Schema.String.pipe(Schema.brand("SessionId"))

export type SessionId = typeof SessionIdSchema.Type

export const TimelineNodeSchema = Schema.Struct({
  id: NodeIdSchema,
  parentId: Schema.NullOr(NodeIdSchema),
  move: Schema.NullOr(MoveSchema),
  turn: Schema.Int,
  board: BoardStateSchema,
  status: OutcomeSchema,
  reason: Schema.NullOr(DeathReasonSchema),
  moves: Schema.NullOr(Schema.Array(MoveSchema)),
  live: Schema.Boolean,
})

export type TimelineNode = typeof TimelineNodeSchema.Type

export const OpenedSessionSchema = Schema.Struct({
  sessionId: SessionIdSchema,
  root: TimelineNodeSchema,
})

export type OpenedSession = typeof OpenedSessionSchema.Type

export const GhostOutcomeSchema = Schema.Literals(["win", "dead", "timeout", "live", "frontier"])

export type GhostOutcome = typeof GhostOutcomeSchema.Type

export const GhostTrailSchema = Schema.Struct({
  moves: Schema.Array(MoveSchema),
  outcome: GhostOutcomeSchema,
  trail: Schema.Array(Schema.Int),
})

export type GhostTrail = typeof GhostTrailSchema.Type

export const SearchStatsSchema = Schema.Struct({
  statesExplored: Schema.Int,
  uniqueBoards: Schema.Int,
  prunedDuplicates: Schema.Int,
  deadEndsPruned: Schema.Int,
  truncated: Schema.Boolean,
  durationMs: Schema.Finite,
})

export type SearchStats = typeof SearchStatsSchema.Type

export const ForesightReportSchema = Schema.Struct({
  solvable: Schema.Boolean,
  optimalMoves: Schema.NullOr(Schema.Array(MoveSchema)),
  ghostPaths: Schema.Array(GhostTrailSchema),
  stats: SearchStatsSchema,
})

export type ForesightReport = typeof ForesightReportSchema.Type

export const ProofReportSchema = ForesightReportSchema

export type ProofReport = ForesightReport

export const SearchBoundsSchema = Schema.Struct({
  maxStates: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  maxDepth: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})

export type SearchBounds = typeof SearchBoundsSchema.Type

export const DefaultMaxStates = 20_000

export const InsightSchema = Schema.Struct({
  solvable: Schema.Boolean,
  truncated: Schema.Boolean,
  optimalMoves: Schema.Array(MoveSchema),
  trail: Schema.NullOr(Schema.Array(Schema.Int)),
  ghostPaths: Schema.NullOr(Schema.Array(GhostTrailSchema)),
  stats: SearchStatsSchema,
  turn: Schema.Int,
  derived: Schema.Boolean,
})

export type Insight = typeof InsightSchema.Type

export const EditorToolSchema = Schema.Literals([".", "#", "@", "G", "B", "S", "D", ">", "<", "^", "v", "C", "X"])

export type EditorTool = typeof EditorToolSchema.Type

export const EditorTools: readonly (readonly [EditorTool, string])[] = [
  [".", "Floor"],
  ["#", "Wall"],
  ["@", "Start"],
  ["G", "Goal"],
  ["B", "Crate"],
  ["S", "Switch"],
  ["D", "Door"],
  [">", "Laser east"],
  ["<", "Laser west"],
  ["^", "Laser north"],
  ["v", "Laser south"],
  ["C", "Crumble"],
  ["X", "Pit"],
]

export { GameVmError, InvalidLevelError, InvalidSaveTokenError, SessionNotFoundError }

export const ForkGameErrorSchema = Schema.Union([
  InvalidLevelError,
  InvalidSaveTokenError,
  GameVmError,
  SessionNotFoundError,
])

export type ForkGameError = typeof ForkGameErrorSchema.Type
