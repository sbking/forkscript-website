/**
 * The turn's timeline on the page: every node the VM reported, which one is on the table, and how recommended lines
 * map onto the cards in hand. Pure functions over Schemas.
 */
import { Schema } from "effect"

import { PuzzleId } from "./Puzzles.ts"
import {
  type HandCard,
  NodeId,
  type Objective,
  SessionId,
  type SolveMode,
  type SolveReport,
  type SolveStep,
  TurnNode,
  type TurnView,
} from "./Turn.ts"

/** The nodes of one session, by id (a node's id is its index), and the one on the table. */
export const Timeline = Schema.Struct({
  sessionId: SessionId,
  puzzleId: PuzzleId,
  activeId: NodeId,
  nodes: Schema.Array(TurnNode),
})
export type Timeline = typeof Timeline.Type

export const activeNode = (timeline: Timeline): TurnNode => timeline.nodes[timeline.activeId]!

/** The nodes from the root to `id`, root first. */
export const pathTo = (timeline: Timeline, id: NodeId): ReadonlyArray<TurnNode> => {
  const path: Array<TurnNode> = []
  let cursor: TurnNode | undefined = timeline.nodes[id]
  while (cursor !== undefined) {
    path.unshift(cursor)
    cursor = cursor.parentId === null ? undefined : timeline.nodes[cursor.parentId]
  }
  return path
}

/** The node a choice already led to from `from`, if the player took it before: a step there is a jump. */
export const childOf = (timeline: Timeline, from: NodeId, choice: string): TurnNode | undefined =>
  timeline.nodes.find((node) => node.parentId === from && node.choice === choice)

/** The timeline with `node` added (or replaced at its id), the table left where it is. */
export const recordNode = (timeline: Timeline, node: TurnNode): Timeline => {
  const nodes = timeline.nodes.slice()
  nodes[node.id] = node
  return { ...timeline, nodes }
}

/** The timeline with `node` added (or replaced at its id) and on the table. */
export const withNode = (timeline: Timeline, node: TurnNode): Timeline => ({
  ...recordNode(timeline, node),
  activeId: node.id,
})

/** The key a solve is stored under: the node, the handler that ran, and what it optimised. */
export const solveKey = (nodeId: NodeId, mode: SolveMode, objective: Objective): string =>
  `${nodeId}|${mode}|${objective}`

/** The steps a report recommends from its node: a chosen line, or the Expectimax plan's plays before any draw. */
export const recommendedSteps = (report: SolveReport, line: number): ReadonlyArray<SolveStep> =>
  report.mode === "optimal" ? ((report.lines[line] ?? report.lines[0])?.steps ?? []) : report.prefix

/**
 * The hand card a step plays: the playable card with the step's uid when it is the step's card, else the first
 * playable copy of that card (a transposed line may name another copy). A uid that names a different card (a line
 * from another puzzle or world) is never taken. `"end"` ends the turn; `undefined` when the step can't be played here.
 */
export const resolveChoice = (view: TurnView, step: SolveStep): string | undefined => {
  if (step.kind === "end") return "end"
  if (step.kind !== "play" || step.card === null) return undefined
  const copies = view.hand.filter((card) => card.playable && card.card === step.card)
  return (copies.find((card) => card.uid === step.choice) ?? copies[0])?.uid
}

/**
 * The order badges for the cards in hand: each recommended play up to the first draw (whose card may not be in hand
 * yet), matched to a distinct card in hand.
 */
export const orderBadges = (hand: ReadonlyArray<HandCard>, steps: ReadonlyArray<SolveStep>): Record<string, number> => {
  const badges: Record<string, number> = {}
  let order = 0
  for (const step of steps) {
    if (step.kind !== "play") break
    order++
    const free = hand.filter((card) => card.card === step.card && badges[card.uid] === undefined)
    const match = free.find((card) => card.uid === step.choice) ?? free[0]
    if (match !== undefined) badges[match.uid] = order
  }
  return badges
}

/** Percent with no trailing zeros: 0.75 → "75%", 1/3 → "33.3%". */
export const percent = (probability: number): string => {
  const value = Math.round(probability * 1000) / 10
  return `${Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1)}%`
}

export const plural = (count: number, word: string): string =>
  `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`
