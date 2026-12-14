import { Schema } from "effect"

export const CardIdSchema = Schema.Literals([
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

export type CardId = typeof CardIdSchema.Type

export const CardTypeSchema = Schema.Literals(["Attack", "Skill", "Power"])

export type CardType = typeof CardTypeSchema.Type

export const CardRulesSchema = Schema.Struct({
  id: CardIdSchema,
  name: Schema.String,
  type: CardTypeSchema,
  cost: Schema.Int,
  damage: Schema.Int,
  hits: Schema.Int,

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

export type CardRules = typeof CardRulesSchema.Type

export const RelicIdSchema = Schema.Literals([
  "clockwork-shuriken",
  "brass-pendulum",
  "venom-chalice",
  "aegis-brooch",
  "dawn-sigil",
])

export type RelicId = typeof RelicIdSchema.Type

export const ObjectiveSchema = Schema.Literals(["exact-lethal", "max-damage", "max-survival"])

export type Objective = typeof ObjectiveSchema.Type

export const SolveModeSchema = Schema.Literals(["optimal", "expectimax"])

export type SolveMode = typeof SolveModeSchema.Type

export const HeroStateSchema = Schema.Struct({
  hp: Schema.Int,
  maxHp: Schema.Int,
  block: Schema.Int,
  energy: Schema.Int,
  maxEnergy: Schema.Int,
  strength: Schema.Int,
  weak: Schema.Int,
  frail: Schema.Int,
})

export type HeroState = typeof HeroStateSchema.Type

export const IntentSchema = Schema.Struct({ damage: Schema.Int, hits: Schema.Int })

export type Intent = typeof IntentSchema.Type

export const EnemyStateSchema = Schema.Struct({
  name: Schema.String,
  hp: Schema.Int,
  maxHp: Schema.Int,
  block: Schema.Int,
  vulnerable: Schema.Int,
  weak: Schema.Int,
  poison: Schema.Int,
  thorns: Schema.Int,
  artifact: Schema.Int,
  intent: IntentSchema,
})

export type EnemyState = typeof EnemyStateSchema.Type

export const RelicSetupSchema = Schema.Struct({ id: RelicIdSchema, counter: Schema.Int })

export type RelicSetup = typeof RelicSetupSchema.Type

export const RelicStateSchema = Schema.Struct({
  id: RelicIdSchema,
  counter: Schema.Int,
  every: Schema.Int,

  fired: Schema.Boolean,
  fires: Schema.Int,
})

export type RelicState = typeof RelicStateSchema.Type

export const PuzzleSpecSchema = Schema.Struct({
  id: Schema.String,
  hero: HeroStateSchema,
  enemy: EnemyStateSchema,
  hand: Schema.Array(CardIdSchema),
  drawPile: Schema.Array(CardIdSchema),
  relics: Schema.Array(RelicSetupSchema),
  blindDraw: Schema.Boolean,
  catalog: Schema.Record(Schema.String, CardRulesSchema),
})

export type PuzzleSpec = typeof PuzzleSpecSchema.Type

export const HandCardSchema = Schema.Struct({
  uid: Schema.String,
  card: CardIdSchema,
  playable: Schema.Boolean,
  damage: Schema.Int,
  hits: Schema.Int,
  block: Schema.Int,
})

export type HandCard = typeof HandCardSchema.Type

export const LogKindSchema = Schema.Literals([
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

export type LogKind = typeof LogKindSchema.Type

export const LogEntrySchema = Schema.Struct({ kind: LogKindSchema, text: Schema.String })

export type LogEntry = typeof LogEntrySchema.Type

export const TurnResultSchema = Schema.Literals(["lethal", "dead", "survived"])

export type TurnResult = typeof TurnResultSchema.Type

export const TurnOutcomeSchema = Schema.Struct({
  result: TurnResultSchema,
  enemyHp: Schema.Int,
  overkill: Schema.Int,
  heroHp: Schema.Int,
  heroBlock: Schema.Int,
  damageDealt: Schema.Int,
  damageTaken: Schema.Int,
  plays: Schema.Int,
  poisonTick: Schema.Int,
})

export type TurnOutcome = typeof TurnOutcomeSchema.Type

export const TurnViewSchema = Schema.Struct({
  phase: Schema.Literals(["choose", "draw", "ended"]),
  hero: HeroStateSchema,
  enemy: EnemyStateSchema,
  hand: Schema.Array(HandCardSchema),
  drawPile: Schema.Array(CardIdSchema),
  discard: Schema.Array(CardIdSchema),
  exhaust: Schema.Array(CardIdSchema),
  relics: Schema.Array(RelicStateSchema),
  played: Schema.Array(CardIdSchema),
  attacksPlayed: Schema.Int,
  damageDealt: Schema.Int,
  log: Schema.Array(LogEntrySchema),
  outcome: Schema.NullOr(TurnOutcomeSchema),
})

export type TurnView = typeof TurnViewSchema.Type

export const SolveStepSchema = Schema.Struct({
  kind: Schema.Literals(["play", "draw", "end"]),
  choice: Schema.NullOr(Schema.String),
  card: Schema.NullOr(CardIdSchema),
})

export type SolveStep = typeof SolveStepSchema.Type

export const SolveLineSchema = Schema.Struct({ steps: Schema.Array(SolveStepSchema), outcome: TurnOutcomeSchema })

export type SolveLine = typeof SolveLineSchema.Type

export const GuestStatsSchema = Schema.Struct({
  statesExplored: Schema.Int,
  worldsForked: Schema.Int,
  transpositionHits: Schema.Int,
  deadEndsPruned: Schema.Int,
  truncated: Schema.Boolean,
})

export type GuestStats = typeof GuestStatsSchema.Type

export const SolveStatsSchema = Schema.Struct({ ...GuestStatsSchema.fields, durationMs: Schema.Finite })

export type SolveStats = typeof SolveStatsSchema.Type

export const DrawBranchSchema = Schema.Struct({
  draws: Schema.Array(CardIdSchema),
  probability: Schema.Finite,
  steps: Schema.Array(SolveStepSchema),
  outcome: Schema.NullOr(TurnOutcomeSchema),
})

export type DrawBranch = typeof DrawBranchSchema.Type

export const OpeningSchema = Schema.Struct({
  choice: Schema.String,
  card: Schema.NullOr(CardIdSchema),
  lethal: Schema.Finite,
  alive: Schema.Finite,
  enemyHp: Schema.NullOr(Schema.Finite),
  heroHp: Schema.NullOr(Schema.Finite),
  damage: Schema.NullOr(Schema.Finite),
  overkill: Schema.NullOr(Schema.Finite),
  unexplored: Schema.Finite,
  worldsForked: Schema.Int,
  branches: Schema.Array(DrawBranchSchema),
})

export type Opening = typeof OpeningSchema.Type

const optimalFields = {
  mode: Schema.Literal("optimal"),
  objective: ObjectiveSchema,

  assumedDraws: Schema.Boolean,
  lines: Schema.Array(SolveLineSchema),
  openings: Schema.Array(OpeningSchema),
}

export const OptimalReportSchema = Schema.Struct({ ...optimalFields, stats: SolveStatsSchema })

export type OptimalReport = typeof OptimalReportSchema.Type

const expectimaxFields = {
  mode: Schema.Literal("expectimax"),
  objective: ObjectiveSchema,
  best: OpeningSchema,
  openings: Schema.Array(OpeningSchema),

  prefix: Schema.Array(SolveStepSchema),
  branches: Schema.Array(DrawBranchSchema),
}

export const ExpectimaxReportSchema = Schema.Struct({ ...expectimaxFields, stats: SolveStatsSchema })

export type ExpectimaxReport = typeof ExpectimaxReportSchema.Type

export const SolveReportSchema = Schema.Union([OptimalReportSchema, ExpectimaxReportSchema])

export type SolveReport = typeof SolveReportSchema.Type

export const GuestReportSchema = Schema.Union([
  Schema.Struct({ ...optimalFields, stats: GuestStatsSchema }),
  Schema.Struct({ ...expectimaxFields, stats: GuestStatsSchema }),
])

export type GuestReport = typeof GuestReportSchema.Type

export const NodeIdSchema = Schema.Int.pipe(Schema.brand("NodeId"))

export type NodeId = typeof NodeIdSchema.Type

export const SessionIdSchema = Schema.String.pipe(Schema.brand("SessionId"))

export type SessionId = typeof SessionIdSchema.Type

export const TurnNodeSchema = Schema.Struct({
  id: NodeIdSchema,
  parentId: Schema.NullOr(NodeIdSchema),
  choice: Schema.NullOr(Schema.String),
  card: Schema.NullOr(CardIdSchema),
  drew: Schema.Array(CardIdSchema),
  view: TurnViewSchema,
})

export type TurnNode = typeof TurnNodeSchema.Type

export const OpenedSessionSchema = Schema.Struct({ sessionId: SessionIdSchema, root: TurnNodeSchema })

export type OpenedSession = typeof OpenedSessionSchema.Type

export const InitialStateSchema = Schema.Struct({
  puzzleId: Schema.String,
  root: TurnViewSchema,
  report: SolveReportSchema,
})

export type InitialState = typeof InitialStateSchema.Type

export class DeckVmError extends Schema.TaggedError<DeckVmError, { readonly brand: unique symbol }>()("DeckVmError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Unknown),
}) {}
