import { cardName } from "./cards.ts"
import { percent } from "./timeline.ts"
import type { CardId, Opening, SolveLine, SolveReport, SolveStep, TurnOutcome, TurnView } from "./turn.ts"

export const playName = (card: CardId | null) => (card === null ? "End Turn" : cardName(card))

export const moveName = (step: SolveStep) =>
  step.kind === "draw" ? `Draw ${playName(step.card)}` : playName(step.card)

export const numberText = (value: number | null | undefined) =>
  value === null || value === undefined ? "—" : value.toLocaleString("en-US", { maximumFractionDigits: 2 })

export const resultText = (outcome: TurnOutcome) => {
  if (outcome.result === "dead") {
    return "Defeated"
  }

  if (outcome.result === "survived") {
    return `${outcome.enemyHp} HP left`
  }

  return outcome.overkill === 0 ? "Exact Lethal" : `Lethal · ${outcome.overkill} overkill`
}

export const verdictOf = (view: TurnView, report: SolveReport | undefined, line: number) => {
  if (view.outcome !== null) {
    return resultText(view.outcome)
  }

  if (report === undefined) {
    return "Your turn · play a card"
  }

  if (report.stats.truncated) {
    return "Partial search"
  }

  if (report.mode === "expectimax") {
    return `${percent(report.best.lethal)} lethal`
  }

  const outcome = report.lines[line]?.outcome

  if (outcome === undefined) {
    return "Solving…"
  }

  if (outcome.result === "lethal" && outcome.overkill === 0) {
    return `Exact lethal in ${outcome.plays} plays`
  }

  return resultText(outcome)
}

export const openingFromLine = (line: SolveLine, worldsForked: number): Opening => {
  const { outcome, steps } = line
  const [first] = steps

  return {
    card: first?.card ?? null,
    choice: first?.choice ?? "end",
    lethal: outcome.result === "lethal" ? 1 : 0,
    alive: outcome.heroHp > 0 ? 1 : 0,
    damage: outcome.damageDealt,
    enemyHp: outcome.enemyHp,
    heroHp: outcome.heroHp,
    overkill: outcome.overkill,
    unexplored: 0,
    worldsForked,
    branches: [{ draws: [], steps, outcome, probability: 1 }],
  }
}

export interface Analysis {
  readonly preview: boolean
  readonly opening: Opening | undefined
  readonly report: SolveReport | undefined
  readonly steps: readonly SolveStep[]
  readonly unavailable: CardId | undefined
  readonly pending: boolean
  readonly selected: number
}
