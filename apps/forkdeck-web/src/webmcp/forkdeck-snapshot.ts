import { Predicate, Schema } from "effect"

import { ExplainTopicSchema } from "#components/explain-content"
import { cardName, cardRules, cardText, RelicCatalog, StatusText } from "#domain/cards"
import { PuzzleIdSchema, puzzleOf } from "#domain/puzzles"
import type { Puzzle } from "#domain/puzzles"
import { modeLabels, objectiveLabels } from "#domain/table"
import type { TableMode } from "#domain/table"
import { activeNode, percent, recommendedSteps } from "#domain/timeline"
import {
  CardIdSchema,
  LogEntrySchema,
  ObjectiveSchema,
  OpeningSchema,
  SolveModeSchema,
  TurnResultSchema,
} from "#domain/turn"
import type { CardId, HeroState, EnemyState, SolveReport, SolveStep, TurnOutcome, TurnView } from "#domain/turn"

import type { AppModel } from "../app-state.ts"

export const WebMcpMode = Schema.Literals(["play", "optimal", "expectimax"])

export const tableModeOf = {
  play: "hand",
  optimal: "optimal",
  expectimax: "expectimax",
} as const satisfies Record<typeof WebMcpMode.Type, TableMode>

const webMcpModeOf = {
  hand: "play",
  optimal: "optimal",
  expectimax: "expectimax",
} as const satisfies Record<TableMode, typeof WebMcpMode.Type>

const StatusSummary = Schema.Struct({ status: Schema.String, stacks: Schema.Int, rule: Schema.String })

const HandCardSummary = Schema.Struct({
  index: Schema.Int,
  uid: Schema.String,
  card: CardIdSchema,
  name: Schema.String,
  type: Schema.String,
  cost: Schema.Int,
  playable: Schema.Boolean,
  text: Schema.String,
})

export type HandCardLine = typeof HandCardSummary.Type

const LineSummary = Schema.Struct({
  rank: Schema.Int,
  moves: Schema.Array(Schema.String),
  result: Schema.String,
})

const SolverSummary = Schema.Struct({
  mode: SolveModeSchema,
  objective: ObjectiveSchema,
  verdict: Schema.String,
  selectedLine: Schema.Int,
  nextMove: Schema.NullOr(Schema.String),
  lines: Schema.Array(LineSummary),
  openings: Schema.Array(OpeningSchema),
  statesExplored: Schema.Int,
  worldsForked: Schema.Int,
  truncated: Schema.Boolean,
})

const HeroSummary = Schema.Struct({
  hp: Schema.Int,
  maxHp: Schema.Int,
  block: Schema.Int,
  energy: Schema.Int,
  maxEnergy: Schema.Int,
  statuses: Schema.Array(StatusSummary),
})

const EnemySummary = Schema.Struct({
  name: Schema.String,
  hp: Schema.Int,
  maxHp: Schema.Int,
  block: Schema.Int,
  statuses: Schema.Array(StatusSummary),
  intent: Schema.Struct({ damage: Schema.Int, hits: Schema.Int, text: Schema.String }),
})

const OutcomeSummary = Schema.Struct({
  result: TurnResultSchema,
  enemyHp: Schema.Int,
  heroHp: Schema.Int,
  overkill: Schema.Int,
  damageDealt: Schema.Int,
  damageTaken: Schema.Int,
})

export const ForkDeckSnapshot = Schema.Struct({
  page: Schema.Literals(["table", "not-found"]),
  puzzle: Schema.Struct({
    numeral: Schema.String,
    id: PuzzleIdSchema,
    title: Schema.String,
    boss: Schema.String,
    brief: Schema.String,
    blindDraw: Schema.Boolean,
  }),
  solvedByHand: Schema.Array(Schema.String),
  mode: WebMcpMode,
  modeLabel: Schema.String,
  objective: ObjectiveSchema,
  objectiveLabel: Schema.String,
  ready: Schema.Boolean,
  busy: Schema.Boolean,
  solving: Schema.Boolean,
  autoPlay: Schema.Boolean,
  phase: Schema.Literals(["dealing", "choose", "draw", "ended"]),
  verdict: Schema.String,
  canUndo: Schema.Boolean,
  playedThisTurn: Schema.Array(Schema.String),
  hero: HeroSummary,
  relics: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      rule: Schema.String,
      counter: Schema.Int,
      every: Schema.Int,
      fires: Schema.Int,
    })
  ),
  enemy: EnemySummary,
  hand: Schema.Array(HandCardSummary),
  piles: Schema.Struct({
    drawCount: Schema.Int,
    draw: Schema.NullOr(Schema.Array(Schema.String)),
    discard: Schema.Array(Schema.String),
    exhaust: Schema.Array(Schema.String),
  }),
  log: Schema.Array(LogEntrySchema),
  outcome: Schema.NullOr(OutcomeSummary),
  solver: Schema.NullOr(SolverSummary),
  explain: Schema.Struct({ guide: Schema.Boolean, topic: Schema.NullOr(ExplainTopicSchema) }),
  notice: Schema.NullOr(Schema.String),
})

export type DeckSnapshot = typeof ForkDeckSnapshot.Type

type StatusKey = keyof typeof StatusText

const statusesOf = (entries: readonly (readonly [StatusKey, number])[]): (typeof StatusSummary.Type)[] =>
  entries.flatMap(([status, stacks]) => (stacks === 0 ? [] : [{ status, stacks, rule: StatusText[status] }]))

const moveOf = (step: SolveStep): string => {
  if (step.kind === "end") {
    return "End turn"
  }

  if (step.card === null) {
    return "Draw"
  }

  return step.kind === "draw" ? `Draw ${cardName(step.card)}` : cardName(step.card)
}

const playedMoves = (steps: readonly SolveStep[]): string[] =>
  steps.flatMap((step) => (step.kind === "draw" ? [] : [moveOf(step)]))

const lineResult = (outcome: TurnOutcome): string => {
  if (outcome.result === "lethal") {
    return `lethal, ${outcome.overkill} overkill, hero at ${outcome.heroHp} HP`
  }

  if (outcome.result === "dead") {
    return "hero falls"
  }

  return `enemy left at ${outcome.enemyHp} HP, hero at ${outcome.heroHp} HP`
}

const nextMoveOf = (report: SolveReport, line: number, view: TurnView | undefined): string | null => {
  if (view?.outcome !== null) {
    return null
  }

  const next = recommendedSteps(report, line).find((step) => step.kind !== "draw")

  return next === undefined ? null : moveOf(next)
}

const solverLines = (report: SolveReport): (typeof LineSummary.Type)[] =>
  report.mode === "optimal"
    ? report.lines.slice(0, 5).map((entry, rank) => ({
        rank,
        moves: playedMoves(entry.steps),
        result: lineResult(entry.outcome),
      }))
    : report.openings.map((opening, rank) => ({
        rank,
        moves: [opening.card === null ? "End turn" : cardName(opening.card)],
        result: `${percent(opening.lethal)} lethal, ${percent(opening.alive)} survive`,
      }))

const solverOf = (
  report: SolveReport,
  line: number,
  verdict: string,
  view: TurnView | undefined
): typeof SolverSummary.Type => ({
  mode: report.mode,
  objective: report.objective,
  verdict,
  selectedLine: line,
  nextMove: nextMoveOf(report, line, view),
  lines: solverLines(report),
  openings: report.openings,
  statesExplored: report.stats.statesExplored,
  worldsForked: report.stats.worldsForked,
  truncated: report.stats.truncated,
})

const names = (cards: readonly CardId[]): string[] => cards.map(cardName)

const heroOf = (hero: HeroState): typeof HeroSummary.Type => ({
  hp: hero.hp,
  maxHp: hero.maxHp,
  block: hero.block,
  energy: hero.energy,
  maxEnergy: hero.maxEnergy,
  statuses: statusesOf([
    ["strength", hero.strength],
    ["weak", hero.weak],
    ["frail", hero.frail],
  ]),
})

const intentText = (enemy: EnemyState): string =>
  enemy.intent.hits > 1
    ? `Attacks for ${enemy.intent.damage} × ${enemy.intent.hits} at the end of your turn`
    : `Attacks for ${enemy.intent.damage} at the end of your turn`

const enemyOf = (enemy: EnemyState): typeof EnemySummary.Type => ({
  name: enemy.name,
  hp: enemy.hp,
  maxHp: enemy.maxHp,
  block: enemy.block,
  statuses: statusesOf([
    ["vulnerable", enemy.vulnerable],
    ["weak", enemy.weak],
    ["poison", enemy.poison],
    ["thorns", enemy.thorns],
    ["artifact", enemy.artifact],
  ]),
  intent: { damage: enemy.intent.damage, hits: enemy.intent.hits, text: intentText(enemy) },
})

const handOf = (view: TurnView | undefined, live: boolean): (typeof HandCardSummary.Type)[] =>
  (view?.hand ?? []).map((held, index) => {
    const rules = cardRules(held.card)

    return {
      index,
      uid: held.uid,
      card: held.card,
      name: rules.name,
      type: rules.type,
      cost: rules.cost,
      playable: held.playable && live,
      text: cardText(held.card, held)
        .map((run) => run.text)
        .join(""),
    }
  })

const pilesOf = (puzzle: Puzzle, view: TurnView | undefined) => ({
  drawCount: view?.drawPile.length ?? puzzle.drawPile.length,
  draw: puzzle.blindDraw ? null : names(view?.drawPile ?? puzzle.drawPile),
  discard: names(view?.discard ?? []),
  exhaust: names(view?.exhaust ?? []),
})

const outcomeOf = (outcome: TurnOutcome | null | undefined): typeof OutcomeSummary.Type | null =>
  outcome === null || outcome === undefined
    ? null
    : {
        result: outcome.result,
        enemyHp: outcome.enemyHp,
        heroHp: outcome.heroHp,
        overkill: outcome.overkill,
        damageDealt: outcome.damageDealt,
        damageTaken: outcome.damageTaken,
      }

const tableFacts = (model: AppModel, view: TurnView | undefined) => {
  const node = model.timeline === null ? undefined : activeNode(model.timeline)
  const objective = model.mode === "hand" ? "exact-lethal" : model.objective

  return {
    page: Predicate.isTagged(model.route, "Table") ? "table" : "not-found",
    solvedByHand: Object.keys(model.solved).filter((id) => model.solved[id] === true),
    mode: webMcpModeOf[model.mode],
    modeLabel: modeLabels[model.mode],
    objective,
    objectiveLabel: objectiveLabels[objective],
    ready: model.timeline !== null,
    busy: model.stepping || model.opening !== null || model.solving !== null,
    solving: model.solving !== null,
    autoPlay: model.autoPlay,
    phase: view?.phase ?? "dealing",
    canUndo: node?.parentId !== null && node?.parentId !== undefined,
    explain: { guide: model.explainAll, topic: model.explainTopic },
    notice: model.notice,
  } as const
}

export const forkDeckSnapshot = (
  model: AppModel,
  view: TurnView | undefined,
  report: SolveReport | undefined,
  line: number,
  verdict: string
): DeckSnapshot => {
  const puzzle = puzzleOf(model.puzzleId)

  return {
    ...tableFacts(model, view),
    puzzle: {
      numeral: puzzle.numeral,
      id: puzzle.id,
      title: puzzle.title,
      boss: puzzle.boss,
      brief: puzzle.brief,
      blindDraw: puzzle.blindDraw,
    },
    verdict,
    playedThisTurn: names(view?.played ?? []),
    hero: heroOf(view?.hero ?? puzzle.hero),
    relics: (view?.relics ?? []).map((relic) => ({
      name: RelicCatalog[relic.id].name,
      rule: RelicCatalog[relic.id].text,
      counter: relic.counter,
      every: relic.every,
      fires: relic.fires,
    })),
    enemy: enemyOf(view?.enemy ?? puzzle.enemy),
    hand: handOf(view, model.timeline !== null),
    piles: pilesOf(puzzle, view),
    log: view?.log ?? [],
    outcome: outcomeOf(view?.outcome),
    solver: report === undefined ? null : solverOf(report, line, verdict, view),
  }
}
