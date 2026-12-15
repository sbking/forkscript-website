import { Array as Arr, Schema } from "effect"

import { InsightSchema, NodeIdSchema, SessionIdSchema, TimelineNodeSchema } from "./game-state.ts"
import type { ForesightReport, Insight, Move, NodeId, SearchStats, TimelineNode } from "./game-state.ts"

export const TimelineGraphSchema = Schema.Struct({
  levelKey: Schema.String,
  rootId: NodeIdSchema,
  activeId: NodeIdSchema,
  nodes: Schema.Array(TimelineNodeSchema),
})

export type TimelineGraph = typeof TimelineGraphSchema.Type

export const TimelineSchema = Schema.Struct({
  sessionId: SessionIdSchema,
  ...TimelineGraphSchema.fields,
})

export type Timeline = typeof TimelineSchema.Type

export const InsightMapSchema = Schema.Record(Schema.String, InsightSchema)

export type InsightMap = typeof InsightMapSchema.Type

export const nodeOf = (timeline: TimelineGraph, id: NodeId): TimelineNode | undefined => timeline.nodes[id]

export const activeNode = (timeline: TimelineGraph): TimelineNode => Arr.getUnsafe(timeline.nodes, timeline.activeId)

export const withNode = (timeline: TimelineGraph, node: TimelineNode): readonly TimelineNode[] => {
  const nodes = [...timeline.nodes]
  nodes[node.id] = node

  return nodes
}

export const childBy = (timeline: TimelineGraph, id: NodeId, move: Move): TimelineNode | undefined =>
  timeline.nodes.find((node) => node.parentId === id && node.move === move)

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

export const redoTrail = (timeline: TimelineGraph, from: NodeId, to: NodeId) => {
  const trail: Record<string, NodeId> = {}

  for (let cursor = nodeOf(timeline, from); cursor !== undefined && cursor.parentId !== null;) {
    trail[String(cursor.parentId)] = cursor.id

    if (cursor.parentId === to) {
      return trail
    }

    cursor = nodeOf(timeline, cursor.parentId)
  }

  return {}
}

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

export const inheritInsight = (parent: Insight | undefined, child: TimelineNode, move: Move): Insight | undefined => {
  if (parent === undefined || parent.truncated || child.status !== "playing") {
    return undefined
  }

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

export const provenLost = (insight: Insight | undefined): boolean =>
  insight !== undefined && !insight.solvable && !insight.truncated

export const softlockTarget = (timeline: TimelineGraph, insight: InsightMap, showInsight: boolean): NodeId | null => {
  let node = activeNode(timeline)

  if (!showInsight || !provenLost(insight[node.id])) {
    return null
  }

  while (node.parentId !== null) {
    const parent = nodeOf(timeline, node.parentId)

    if (parent === undefined) {
      return null
    }

    if (!provenLost(insight[parent.id])) {
      return parent.id
    }

    node = parent
  }

  return null
}

export interface PlacedNode {
  readonly node: TimelineNode
  readonly x: number
  readonly y: number
}

export interface TreeLayout {
  readonly width: number
  readonly height: number
  readonly stepX: number
  readonly radius: number
  readonly placed: readonly PlacedNode[]
  readonly turnX: (turn: number) => number
  readonly laneY: (id: NodeId) => number
  readonly leaves: number
  readonly live: number
}

export const layoutTree = (timeline: TimelineGraph, maxTurns: number, viewportWidth: number): TreeLayout => {
  const children = new Map<NodeId, NodeId[]>()

  for (const node of timeline.nodes) {
    if (node.parentId === null) {
      continue
    }

    const siblings = children.get(node.parentId) ?? []
    siblings.push(node.id)
    children.set(node.parentId, siblings)
  }

  const lane = new Map<NodeId, number>()
  let lanes = 0

  const walk = (id: NodeId, at: number): void => {
    lane.set(id, at)

    for (const [index, child] of (children.get(id) ?? []).entries()) {
      if (index > 0) {
        lanes += 1
      }

      walk(child, index === 0 ? at : lanes)
    }
  }

  walk(timeline.rootId, 0)

  const compact = viewportWidth > 0 && viewportWidth < 600
  const padL = compact ? 18 : 30
  const padR = compact ? 18 : 30
  const padT = 36
  const laneH = 34
  const radius = compact ? 9 : 10.5
  const available = viewportWidth > 0 ? (viewportWidth - padL - padR) / Math.max(1, maxTurns) : 46

  const stepX = compact ? Math.max(27, Math.min(76, available)) : Math.max(34, available)
  const turnX = (turn: number) => padL + turn * stepX
  const laneY = (id: NodeId) => padT + (lane.get(id) ?? 0) * laneH + laneH / 2

  return {
    width: padL + maxTurns * stepX + padR,
    height: padT + (lanes + 1) * laneH,
    stepX,
    radius,
    placed: timeline.nodes.map((node) => ({ node, x: turnX(node.turn), y: laneY(node.id) })),
    turnX,
    laneY,
    leaves: timeline.nodes.filter((node) => !children.has(node.id)).length,
    live: timeline.nodes.filter((node) => node.live).length,
  }
}

export const plural = (n: number, word: string) => {
  const suffix = word.endsWith("ch") ? "es" : "s"

  return `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : suffix}`
}

export const formatMs = (ms: number) => `${ms < 100 ? ms.toFixed(1) : Math.round(ms)} ms`

export const telemetry = (stats: SearchStats) =>
  `${plural(stats.statesExplored, "state")} · ${stats.prunedDuplicates.toLocaleString("en-US")} pruned · ${formatMs(
    stats.durationMs
  )}`

export const kilobytes = (bytes: number) => `${(bytes / 1000).toFixed(1)} KB`
