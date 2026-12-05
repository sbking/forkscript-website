import { Schema } from "effect"

import {
  type ForesightReport,
  Insight,
  type Move,
  NodeId,
  type SearchStats,
  SessionId,
  TimelineNode,
} from "./GameState.ts"

/**
 * A branching timeline as the page draws it: every node, indexed by id (ids are dense, from `0`), and the node on
 * screen. A graph alone is display-only, such as the opening board the server read before any session exists.
 */
export const TimelineGraph = Schema.Struct({
  levelKey: Schema.String,
  rootId: NodeId,
  activeId: NodeId,
  nodes: Schema.Array(TimelineNode),
})
export type TimelineGraph = typeof TimelineGraph.Type

/**
 * A live session's timeline as the page holds it: the graph of every node the VM reported, and the session that
 * holds their paused turns. The paused turns stay in the VM; the page holds only their boards.
 */
export const Timeline = Schema.Struct({
  sessionId: SessionId,
  ...TimelineGraph.fields,
})
export type Timeline = typeof Timeline.Type

/** Insight about nodes, keyed by node id. */
export const InsightMap = Schema.Record(Schema.String, Insight)
export type InsightMap = typeof InsightMap.Type

export const nodeOf = (timeline: TimelineGraph, id: NodeId): TimelineNode | undefined => timeline.nodes[id]

export const activeNode = (timeline: TimelineGraph): TimelineNode => timeline.nodes[timeline.activeId]!

/** Adds (or replaces) a node the VM reported. */
export const withNode = (timeline: TimelineGraph, node: TimelineNode): ReadonlyArray<TimelineNode> => {
  const nodes = timeline.nodes.slice()
  nodes[node.id] = node
  return nodes
}

/** The child reached from `id` by `move`, if that branch exists already. */
export const childBy = (timeline: TimelineGraph, id: NodeId, move: Move): TimelineNode | undefined =>
  timeline.nodes.find((node) => node.parentId === id && node.move === move)

/** The ids from the root down to `id`. */
export const pathTo = (timeline: TimelineGraph, id: NodeId): ReadonlySet<NodeId> => {
  const path = new Set<NodeId>()
  for (
    let cursor = nodeOf(timeline, id);
    cursor !== undefined;
    cursor = cursor.parentId === null ? undefined : nodeOf(timeline, cursor.parentId)
  ) {
    path.add(cursor.id)
  }
  return path
}

/**
 * Jumping from `from` up to its ancestor `to` remembers the way back down, so redo can re-enter the branch being
 * left. Returns the redo pointers (`parent -> child`) to add, or none when `to` isn't an ancestor.
 */
export const redoTrail = (timeline: TimelineGraph, from: NodeId, to: NodeId): Record<string, NodeId> => {
  const trail: Record<string, NodeId> = {}
  for (let cursor = nodeOf(timeline, from); cursor !== undefined && cursor.parentId !== null;) {
    trail[String(cursor.parentId)] = cursor.id
    if (cursor.parentId === to) return trail
    cursor = nodeOf(timeline, cursor.parentId)
  }
  return {}
}

/** A searched report as insight about the node it was searched from. */
export const insightOf = (report: ForesightReport, turn: number): Insight => {
  const win = report.ghostPaths.find((ghost) => ghost.outcome === "win")
  return {
    solvable: report.solvable,
    truncated: report.stats.truncated,
    optimalMoves: report.optimalMoves ?? [],
    trail: win === undefined ? null : win.trail,
    ghostPaths: report.ghostPaths,
    stats: report.stats,
    turn,
    derived: false,
  }
}

/**
 * What a child inherits from its parent's insight without a search: a suffix of a shortest line is still shortest,
 * and nothing below a proven dead end can win. Nothing is inherited from a truncated search.
 */
export const inheritInsight = (parent: Insight | undefined, child: TimelineNode, move: Move): Insight | undefined => {
  if (parent === undefined || parent.truncated || child.status !== "playing") return undefined
  if (parent.solvable && parent.optimalMoves[0] === move && parent.trail !== null) {
    return {
      ...parent,
      optimalMoves: parent.optimalMoves.slice(1),
      trail: parent.trail.slice(1),
      ghostPaths: null,
      derived: true,
    }
  }
  return parent.solvable ? undefined : { ...parent, ghostPaths: null, derived: true }
}

/** Whether insight proves the node soft-locked: an exhaustive search found no win. */
export const provenLost = (insight: Insight | undefined): boolean =>
  insight !== undefined && !insight.solvable && !insight.truncated

/**
 * Where to rewind to from a proven soft-lock: the parent of the topmost board already proven unwinnable, the
 * nearest node that might still be alive.
 */
export const softlockTarget = (timeline: TimelineGraph, insight: InsightMap, showInsight: boolean): NodeId | null => {
  let node = activeNode(timeline)
  if (!showInsight || !provenLost(insight[node.id])) return null
  while (node.parentId !== null) {
    const parent = nodeOf(timeline, node.parentId)
    if (parent === undefined) return null
    if (!provenLost(insight[parent.id])) return parent.id
    node = parent
  }
  return null
}

/** One node's place in the drawn tree. */
export interface PlacedNode {
  readonly node: TimelineNode
  readonly x: number
  readonly y: number
}

/** The timeline drawn as lanes over turns: each first child stays in its parent's lane, later ones open new lanes. */
export interface TreeLayout {
  readonly width: number
  readonly height: number
  readonly stepX: number
  readonly radius: number
  readonly placed: ReadonlyArray<PlacedNode>
  readonly turnX: (turn: number) => number
  readonly laneY: (id: NodeId) => number
  readonly leaves: number
  readonly live: number
}

export const layoutTree = (timeline: TimelineGraph, maxTurns: number, viewportWidth: number): TreeLayout => {
  const children = new Map<NodeId, Array<NodeId>>()
  for (const node of timeline.nodes) {
    if (node.parentId === null) continue
    const siblings = children.get(node.parentId) ?? []
    siblings.push(node.id)
    children.set(node.parentId, siblings)
  }
  const lane = new Map<NodeId, number>()
  let lanes = 0
  const walk = (id: NodeId, at: number): void => {
    lane.set(id, at)
    ;(children.get(id) ?? []).forEach((child, index) => walk(child, index === 0 ? at : ++lanes))
  }
  walk(timeline.rootId, 0)

  // On a phone every turn up to the limit fits the scroll box's width, so the last tick is never clipped.
  const compact = viewportWidth > 0 && viewportWidth < 600
  const padL = compact ? 18 : 30
  const padR = compact ? 18 : 30
  const padT = 28
  const laneH = compact ? 28 : 29
  const radius = compact ? 9.5 : 10.5
  const available = viewportWidth > 0 ? (viewportWidth - padL - padR) / Math.max(1, maxTurns) : 46
  // A wide timeline spreads its turns across the whole width, up to a calm maximum spacing.
  const stepX = compact ? Math.max(22, Math.min(76, available)) : Math.max(34, Math.min(112, available))
  const turnX = (turn: number) => padL + turn * stepX
  const laneY = (id: NodeId) => padT + (lane.get(id) ?? 0) * laneH + laneH / 2 - 4
  return {
    width: padL + maxTurns * stepX + padR,
    height: padT + (lanes + 1) * laneH + 4,
    stepX,
    radius,
    placed: timeline.nodes.map((node) => ({ node, x: turnX(node.turn), y: laneY(node.id) })),
    turnX,
    laneY,
    leaves: timeline.nodes.filter((node) => !children.has(node.id)).length,
    live: timeline.nodes.filter((node) => node.live).length,
  }
}

export const plural = (n: number, word: string) =>
  `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : word.endsWith("ch") ? "es" : "s"}`

export const formatMs = (ms: number) => `${ms < 100 ? ms.toFixed(1) : Math.round(ms)} ms`

/** One line of search telemetry: states, pruned duplicates and time. */
export const telemetry = (stats: SearchStats) =>
  `${plural(stats.statesExplored, "state")} · ${stats.prunedDuplicates.toLocaleString("en-US")} pruned · ${formatMs(
    stats.durationMs
  )}`

export const kilobytes = (bytes: number) => `${(bytes / 1000).toFixed(1)} KB`
