import { Schema } from "effect"

import { PuzzleIdSchema } from "./puzzles.ts"
import { NodeIdSchema, SessionIdSchema, TurnNodeSchema } from "./turn.ts"
import type { HandCard, NodeId, Objective, SolveMode, SolveReport, SolveStep, TurnNode, TurnView } from "./turn.ts"

export const TimelineSchema = Schema.Struct({
  sessionId: SessionIdSchema,
  puzzleId: PuzzleIdSchema,
  activeId: NodeIdSchema,
  nodes: Schema.Array(TurnNodeSchema),
})

export type Timeline = typeof TimelineSchema.Type

export const activeNode = (timeline: Timeline): TurnNode => {
  const node = timeline.nodes[timeline.activeId]

  if (node === undefined) {
    throw new Error("The active continuation is missing")
  }

  return node
}

export const pathTo = (timeline: Timeline, id: NodeId): readonly TurnNode[] => {
  const path: TurnNode[] = []
  let cursor: TurnNode | undefined = timeline.nodes[id]

  while (cursor !== undefined) {
    path.unshift(cursor)
    cursor = cursor.parentId === null ? undefined : timeline.nodes[cursor.parentId]
  }

  return path
}

export const childOf = (timeline: Timeline, from: NodeId, choice: string): TurnNode | undefined =>
  timeline.nodes.find((node) => node.parentId === from && node.choice === choice)

export const recordNode = (timeline: Timeline, node: TurnNode): Timeline => {
  const nodes = [...timeline.nodes]
  nodes[node.id] = node

  return { ...timeline, nodes }
}

export const withNode = (timeline: Timeline, node: TurnNode): Timeline => ({
  ...recordNode(timeline, node),
  activeId: node.id,
})

export const solveKey = (nodeId: NodeId, mode: SolveMode, objective: Objective): string =>
  `${nodeId}|${mode}|${objective}`

export const recommendedSteps = (report: SolveReport, line: number): readonly SolveStep[] =>
  report.mode === "optimal" ? ((report.lines[line] ?? report.lines[0])?.steps ?? []) : report.prefix

export const resolveChoice = (view: TurnView, step: SolveStep): string | undefined => {
  if (step.kind === "end") {
    return "end"
  }

  if (step.kind !== "play" || step.card === null) {
    return undefined
  }

  const copies = view.hand.filter((card) => card.playable && card.card === step.card)

  return (copies.find((card) => card.uid === step.choice) ?? copies[0])?.uid
}

export const orderBadges = (hand: readonly HandCard[], steps: readonly SolveStep[]) => {
  const badges = new Map<string, number>()
  let order = 0

  for (const step of steps) {
    if (step.kind !== "play") {
      break
    }

    order += 1
    const free = hand.filter((card) => card.card === step.card && !badges.has(card.uid))
    const match = free.find((card) => card.uid === step.choice) ?? free[0]

    if (match !== undefined) {
      badges.set(match.uid, order)
    }
  }

  return badges
}

export const percent = (probability: number): string => {
  const value = Math.round(probability * 1000) / 10

  return `${Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1)}%`
}

export const plural = (count: number, word: string): string =>
  `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`
