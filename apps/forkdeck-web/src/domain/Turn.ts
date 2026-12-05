/**
 * What crosses between the page and the ForkScript VM: the puzzle the guest plays (`PuzzleSpec`), the view it reports
 * at every pause (`TurnView`), and what its solvers report (`SolveReport`). The guest (`src/guest/deck.guest.ts`)
 * imports these as types; the host decodes every guest reply with these Schemas.
 */
import { Schema } from "effect"

export const CardId = Schema.Literals([
  "strike",
  "twin-slash",
  "bash",
  "heavy-blade",
  "arc-coil",
  "quick-dagger",
  "aegis",
  "venom-flask",
  "catalyst",
  "scales",
  "hourglass",
  "cogwork-fury",
  "hex",
])
export type CardId = typeof CardId.Type

export const CardType = Schema.Literals(["Attack", "Skill", "Power"])
export type CardType = typeof CardType.Type

/** A card's rules: the numbers `playTurn` resolves, in the order it resolves them. */
export const CardRules = Schema.Struct({
  id: CardId,
  name: Schema.String,
  type: CardType,
  cost: Schema.Int,
  damage: Schema.Int,
  hits: Schema.Int,
  /** How many times Strength counts per hit (Heavy Blade: 3). */
  strengthScale: Schema.Int,
  block: Schema.Int,
  strength: Schema.Int,
  vulnerable: Schema.Int,
  weak: Schema.Int,
  poison: Schema.Int,
  catalyst: Schema.Boolean,
  draw: Schema.Int,
  exhaust: Schema.Boolean,
})
export type CardRules = typeof CardRules.Type

export const RelicId = Schema.Literals(["clockwork-shuriken", "brass-pendulum", "venom-chalice", "aegis-brooch"])
export type RelicId = typeof RelicId.Type

export const Objective = Schema.Literals(["exact-lethal", "max-damage", "max-survival"])
export type Objective = typeof Objective.Type

export const SolveMode = Schema.Literals(["optimal", "expectimax"])
export type SolveMode = typeof SolveMode.Type

export const HeroState = Schema.Struct({
  hp: Schema.Int,
  maxHp: Schema.Int,
  block: Schema.Int,
  energy: Schema.Int,
  maxEnergy: Schema.Int,
  strength: Schema.Int,
  weak: Schema.Int,
  frail: Schema.Int,
})
export type HeroState = typeof HeroState.Type

export const Intent = Schema.Struct({ damage: Schema.Int, hits: Schema.Int })
export type Intent = typeof Intent.Type

export const EnemyState = Schema.Struct({
  name: Schema.String,
  hp: Schema.Int,
  maxHp: Schema.Int,
  block: Schema.Int,
  vulnerable: Schema.Int,
  weak: Schema.Int,
  poison: Schema.Int,
  thorns: Schema.Int,
  artifact: Schema.Int,
  intent: Intent,
})
export type EnemyState = typeof EnemyState.Type

export const RelicSetup = Schema.Struct({ id: RelicId, counter: Schema.Int })
export type RelicSetup = typeof RelicSetup.Type

export const RelicState = Schema.Struct({
  id: RelicId,
  counter: Schema.Int,
  every: Schema.Int,
  /** Whether the relic triggered on the card just played. */
  fired: Schema.Boolean,
  fires: Schema.Int,
})
export type RelicState = typeof RelicState.Type

/** The puzzle as the guest plays it, bound into the VM as JSON. */
export const PuzzleSpec = Schema.Struct({
  id: Schema.String,
  hero: HeroState,
  enemy: EnemyState,
  hand: Schema.Array(CardId),
  drawPile: Schema.Array(CardId),
  relics: Schema.Array(RelicSetup),
  blindDraw: Schema.Boolean,
  catalog: Schema.Record(Schema.String, CardRules),
})
export type PuzzleSpec = typeof PuzzleSpec.Type

/** A card in hand, with the numbers it would deal right now (Strength, Weak, Vulnerable and Frail applied). */
export const HandCard = Schema.Struct({
  uid: Schema.String,
  card: CardId,
  playable: Schema.Boolean,
  damage: Schema.Int,
  hits: Schema.Int,
  block: Schema.Int,
})
export type HandCard = typeof HandCard.Type

export const LogKind = Schema.Literals([
  "play",
  "damage",
  "hurt",
  "debuff",
  "block",
  "buff",
  "relic",
  "exhaust",
  "draw",
  "poison",
  "end",
])
export type LogKind = typeof LogKind.Type

export const LogEntry = Schema.Struct({ kind: LogKind, text: Schema.String })
export type LogEntry = typeof LogEntry.Type

export const TurnResult = Schema.Literals(["lethal", "dead", "survived"])
export type TurnResult = typeof TurnResult.Type

export const TurnOutcome = Schema.Struct({
  result: TurnResult,
  enemyHp: Schema.Int,
  overkill: Schema.Int,
  heroHp: Schema.Int,
  heroBlock: Schema.Int,
  damageDealt: Schema.Int,
  damageTaken: Schema.Int,
  plays: Schema.Int,
  poisonTick: Schema.Int,
})
export type TurnOutcome = typeof TurnOutcome.Type

/** Everything the table shows at one pause of `playTurn`, as the guest reported it. */
export const TurnView = Schema.Struct({
  phase: Schema.Literals(["choose", "draw", "ended"]),
  hero: HeroState,
  enemy: EnemyState,
  hand: Schema.Array(HandCard),
  drawPile: Schema.Array(CardId),
  discard: Schema.Array(CardId),
  exhaust: Schema.Array(CardId),
  relics: Schema.Array(RelicState),
  played: Schema.Array(CardId),
  attacksPlayed: Schema.Int,
  damageDealt: Schema.Int,
  log: Schema.Array(LogEntry),
  outcome: Schema.NullOr(TurnOutcome),
})
export type TurnView = typeof TurnView.Type

/**
 * One step of a line: a card played, a draw the VM forked or assumed, or ending the turn. `choice` names the physical
 * card: the hand uid a play spends, or the face-down uid a draw takes (so two copies of one card are two distinct,
 * replayable draws), or `"end"`.
 */
export const SolveStep = Schema.Struct({
  kind: Schema.Literals(["play", "draw", "end"]),
  choice: Schema.NullOr(Schema.String),
  card: Schema.NullOr(CardId),
})
export type SolveStep = typeof SolveStep.Type

export const SolveLine = Schema.Struct({ steps: Schema.Array(SolveStep), outcome: TurnOutcome })
export type SolveLine = typeof SolveLine.Type

/** What a solve cost inside the VM, as the guest counted it. */
export const GuestStats = Schema.Struct({
  statesExplored: Schema.Int,
  worldsForked: Schema.Int,
  transpositionHits: Schema.Int,
  deadEndsPruned: Schema.Int,
  truncated: Schema.Boolean,
})
export type GuestStats = typeof GuestStats.Type

export const SolveStats = Schema.Struct({ ...GuestStats.fields, durationMs: Schema.Number })
export type SolveStats = typeof SolveStats.Type

const optimalFields = {
  mode: Schema.Literal("optimal"),
  objective: Objective,
  /** Whether a blind draw was taken from the top of the pile rather than forked (Expectimax forks it). */
  assumedDraws: Schema.Boolean,
  lines: Schema.Array(SolveLine),
}

export const OptimalReport = Schema.Struct({ ...optimalFields, stats: SolveStats })
export type OptimalReport = typeof OptimalReport.Type

/**
 * One opening, valued over every draw world that follows it. Probabilities and expectations are exact when
 * `unexplored` is 0; otherwise that much probability lies in worlds the state budget cut, which count as neither lethal
 * nor survived, so `lethal` and `alive` are lower bounds. The expectations (`enemyHp`, `heroHp`, `damage`, `overkill`)
 * are over the explored worlds only, never a cut world's mid-turn HP, and `null` when no world was explored.
 */
export const Opening = Schema.Struct({
  choice: Schema.String,
  card: Schema.NullOr(CardId),
  lethal: Schema.Number,
  alive: Schema.Number,
  enemyHp: Schema.NullOr(Schema.Number),
  heroHp: Schema.NullOr(Schema.Number),
  damage: Schema.NullOr(Schema.Number),
  overkill: Schema.NullOr(Schema.Number),
  unexplored: Schema.Number,
})
export type Opening = typeof Opening.Type

/**
 * One world the winning plan meets: the unrevealed cards it drew, how likely they were, and what it plays there.
 * `outcome` is `null` for a world the state budget cut before it was played out.
 */
export const DrawBranch = Schema.Struct({
  draws: Schema.Array(CardId),
  probability: Schema.Number,
  steps: Schema.Array(SolveStep),
  outcome: Schema.NullOr(TurnOutcome),
})
export type DrawBranch = typeof DrawBranch.Type

const expectimaxFields = {
  mode: Schema.Literal("expectimax"),
  objective: Objective,
  best: Opening,
  openings: Schema.Array(Opening),
  /** The plan's plays before its first unknown draw: what to do now, whatever comes. */
  prefix: Schema.Array(SolveStep),
  branches: Schema.Array(DrawBranch),
}

export const ExpectimaxReport = Schema.Struct({ ...expectimaxFields, stats: SolveStats })
export type ExpectimaxReport = typeof ExpectimaxReport.Type

export const SolveReport = Schema.Union([OptimalReport, ExpectimaxReport])
export type SolveReport = typeof SolveReport.Type

/** A solve as the guest returns it, before the host adds the wall-clock time. */
export const GuestReport = Schema.Union([
  Schema.Struct({ ...optimalFields, stats: GuestStats }),
  Schema.Struct({ ...expectimaxFields, stats: GuestStats }),
])
export type GuestReport = typeof GuestReport.Type

export const NodeId = Schema.Int.pipe(Schema.brand("NodeId"))
export type NodeId = typeof NodeId.Type

export const SessionId = Schema.String.pipe(Schema.brand("SessionId"))
export type SessionId = typeof SessionId.Type

/** A node of the turn's timeline: a paused decision (or the end), the choice that led there, and what it drew. */
export const TurnNode = Schema.Struct({
  id: NodeId,
  parentId: Schema.NullOr(NodeId),
  choice: Schema.NullOr(Schema.String),
  card: Schema.NullOr(CardId),
  drew: Schema.Array(CardId),
  view: TurnView,
})
export type TurnNode = typeof TurnNode.Type

export const OpenedSession = Schema.Struct({ sessionId: SessionId, root: TurnNode })
export type OpenedSession = typeof OpenedSession.Type

/** A puzzle's first decision and the proof from it, as the server renders it, named by the puzzle it proves. */
export const InitialState = Schema.Struct({ puzzleId: Schema.String, root: TurnView, report: SolveReport })
export type InitialState = typeof InitialState.Type

/** The VM failed: a guest diagnostic, a budget, a session that ended, or a reply outside the protocol. */
export class DeckVmError extends Schema.TaggedError<DeckVmError, { readonly brand: unique symbol }>()("DeckVmError", {
  message: Schema.String,
}) {}
