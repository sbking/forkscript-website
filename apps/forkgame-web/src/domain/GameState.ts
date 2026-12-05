import { Schema } from "effect"

/** One turn's input. `WAIT` spends a turn standing still. */
export const Move = Schema.Literals(["N", "S", "E", "W", "WAIT"])
export type Move = typeof Move.Type

/** Every move, in the order Foresight tries them. */
export const Moves: ReadonlyArray<Move> = ["WAIT", "N", "S", "E", "W"]

/** Where a timeline node stands: still playing (a paused continuation), or ended. */
export const Outcome = Schema.Literals(["playing", "win", "dead", "timeout"])
export type Outcome = typeof Outcome.Type

/** Why a timeline ended. `goal` is the win; the rest are deaths, or the turn limit. */
export const DeathReason = Schema.Literals(["goal", "laser", "pit", "sentinel", "out_of_turns"])
export type DeathReason = typeof DeathReason.Type

/**
 * One board as the ForkScript rules report it, compact: the moving parts and the counters. Tile ids are
 * `row * width + column`. This is the wire format of every Forkgame rules unit ever sealed, the original Forkgame's
 * included, so a woken save of any age answers in it.
 */
export const GuestBoard = Schema.Struct({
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
export type GuestBoard = typeof GuestBoard.Type

/**
 * One board as the page draws it: the rules' compact board with the level's terrain laid back under it. `grid` holds
 * the terrain (with collapsed bridges as `X`), and the player, crates, beams and sentinels are overlaid on it.
 */
export const BoardState = Schema.Struct({
  grid: Schema.Array(Schema.String),
  width: Schema.Int,
  ...GuestBoard.fields,
})
export type BoardState = typeof BoardState.Type

/** A timeline node's id, local to one session. The root is `0`. */
export const NodeId = Schema.Int.pipe(Schema.brand("NodeId"))
export type NodeId = typeof NodeId.Type

/** A VM session's id: one ForkScript run holding a level's live continuations. */
export const SessionId = Schema.String.pipe(Schema.brand("SessionId"))
export type SessionId = typeof SessionId.Type

/**
 * One node of the branching timeline. A `playing` node has a live continuation in the session (`live`), which a
 * step resumes once per move. An ended node has none, and its `moves` holds the timeline's whole history.
 */
export const TimelineNode = Schema.Struct({
  id: NodeId,
  parentId: Schema.NullOr(NodeId),
  move: Schema.NullOr(Move),
  turn: Schema.Int,
  board: BoardState,
  status: Outcome,
  reason: Schema.NullOr(DeathReason),
  moves: Schema.NullOr(Schema.Array(Move)),
  live: Schema.Boolean,
})
export type TimelineNode = typeof TimelineNode.Type

/** A freshly opened (or woken) session and its root node. */
export const OpenedSession = Schema.Struct({
  sessionId: SessionId,
  root: TimelineNode,
})
export type OpenedSession = typeof OpenedSession.Type

/** How one of Foresight's sampled futures ended: won, died, timed out, still alive, or cut off by the budget. */
export const GhostOutcome = Schema.Literals(["win", "dead", "timeout", "live", "frontier"])
export type GhostOutcome = typeof GhostOutcome.Type

/** One sampled future: its moves, and the player's tile before each (the trail starts at the current tile). */
export const GhostTrail = Schema.Struct({
  moves: Schema.Array(Move),
  outcome: GhostOutcome,
  trail: Schema.Array(Schema.Int),
})
export type GhostTrail = typeof GhostTrail.Type

/** What a breadth-first search over real continuations cost. */
export const SearchStats = Schema.Struct({
  statesExplored: Schema.Int,
  uniqueBoards: Schema.Int,
  prunedDuplicates: Schema.Int,
  deadEndsPruned: Schema.Int,
  truncated: Schema.Boolean,
  durationMs: Schema.Finite,
})
export type SearchStats = typeof SearchStats.Type

/**
 * Foresight's answer for one board: a shortest winning suffix, or proof there is none. Only `!solvable &&
 * !stats.truncated` proves a soft-lock; a truncated search means "unknown".
 */
export const ForesightReport = Schema.Struct({
  solvable: Schema.Boolean,
  optimalMoves: Schema.NullOr(Schema.Array(Move)),
  ghostPaths: Schema.Array(GhostTrail),
  stats: SearchStats,
})
export type ForesightReport = typeof ForesightReport.Type

/** The level editor's proof: Foresight from a custom level's opening board. */
export const ProofReport = ForesightReport
export type ProofReport = ForesightReport

/** Search budgets. Foresight defaults to 20,000 expanded boards and the level's remaining turns. */
export const SearchBounds = Schema.Struct({
  maxStates: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  maxDepth: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
export type SearchBounds = typeof SearchBounds.Type

/** The default Foresight budget. */
export const DefaultMaxStates = 20_000

/**
 * What the UI knows about a node's future: a searched report, or one inherited from its parent (a suffix of a
 * shortest line is still shortest, and nothing below a proven dead end can win).
 */
export const Insight = Schema.Struct({
  solvable: Schema.Boolean,
  truncated: Schema.Boolean,
  optimalMoves: Schema.Array(Move),
  trail: Schema.NullOr(Schema.Array(Schema.Int)),
  ghostPaths: Schema.NullOr(Schema.Array(GhostTrail)),
  stats: SearchStats,
  turn: Schema.Int,
  derived: Schema.Boolean,
})
export type Insight = typeof Insight.Type

/** A tile the level editor paints, with its palette name. */
export const EditorTool = Schema.Literals([".", "#", "@", "G", "B", "S", "D", ">", "<", "^", "v", "C", "X"])
export type EditorTool = typeof EditorTool.Type

export const EditorTools: ReadonlyArray<readonly [EditorTool, string]> = [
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

/** A custom level broke one of the rules the ForkScript game unit relies on. */
export class InvalidLevelError extends Schema.TaggedError<InvalidLevelError, { readonly brand: unique symbol }>()(
  "InvalidLevelError",
  {
    message: Schema.String,
  }
) {}

/** A save token isn't a sealed continuation envelope, or its continuation doesn't wake for this level. */
export class InvalidSaveTokenError extends Schema.TaggedError<
  InvalidSaveTokenError,
  { readonly brand: unique symbol }
>()("InvalidSaveTokenError", {
  message: Schema.String,
}) {}

/** The ForkScript VM failed or answered outside the game protocol. */
export class GameVmError extends Schema.TaggedError<GameVmError, { readonly brand: unique symbol }>()("GameVmError", {
  message: Schema.String,
}) {}

/** The session was closed, or never existed in this VM. */
export class SessionNotFoundError extends Schema.TaggedError<SessionNotFoundError, { readonly brand: unique symbol }>()(
  "SessionNotFoundError",
  {
    sessionId: Schema.String,
    message: Schema.String,
  }
) {
  static readonly of = (sessionId: string) =>
    new SessionNotFoundError({ sessionId, message: `Session ${sessionId} is closed` })
}

/** Everything a game VM operation can fail with. */
export const ForkGameError = Schema.Union([InvalidLevelError, InvalidSaveTokenError, GameVmError, SessionNotFoundError])
export type ForkGameError = typeof ForkGameError.Type
