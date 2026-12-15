import type { ExpansionNode, PrefixStat, SpineData } from "@forkscript-website/forkcheck-core"

import { isAncestor, keyOf } from "./studio-state.ts"
import type { Run, Selection } from "./studio-state.ts"

interface Branch {
  readonly key: string
  readonly kind: ExpansionNode["kind"]
  readonly edge: string
  readonly prompt: string
  readonly depth: number
  readonly parent: string | null
}

export interface Point extends Branch {
  readonly x: number
  readonly y: number
  readonly current: boolean
  readonly traced: boolean
  readonly lit: boolean
  readonly collapsed: boolean
  readonly stat: PrefixStat | undefined
}

const insert = (branches: Map<string, Branch>, node: ExpansionNode) => {
  const previous = branches.get(node.key)

  if (previous !== undefined && node.kind === "pending") {
    return
  }

  branches.set(node.key, {
    key: node.key,
    kind: node.kind,
    edge: node.edgeLabel || (previous?.edge ?? ""),
    prompt: node.prompt || node.message,
    depth: node.depth,
    parent: node.parentKey ?? previous?.parent ?? null,
  })
}

const withSpine = (nodes: Map<string, Branch>, spine: SpineData) => {
  let incoming = ""
  let parent: string | null = null

  for (const fork of spine.spine) {
    const key = keyOf(fork.prefixBefore)
    nodes.set(key, { key, kind: fork.kind, edge: incoming, prompt: fork.prompt, depth: fork.depth, parent })

    for (const choice of fork.options) {
      const child = keyOf([...fork.prefixBefore, choice.index])

      if (!nodes.has(child)) {
        nodes.set(child, {
          key: child,
          parent: key,
          depth: fork.depth + 1,
          edge: choice.label,
          prompt: "",
          kind: "pending",
        })
      }

      if (choice.index === fork.chosenIndex) {
        incoming = choice.label
      }
    }

    parent = key
  }

  const { terminal } = spine
  const key = keyOf(terminal.branchPath)
  nodes.set(key, {
    key,
    parent,
    depth: terminal.branchPath.length,
    edge: incoming,
    prompt: terminal.message,
    kind: terminal.kind,
  })
}

const forks = new Set(["choice", "schedule", "async", "pending"])

const childrenOf = (nodes: Map<string, Branch>) => {
  const children = new Map<string, Branch[]>()

  for (const node of nodes.values()) {
    if (node.parent !== null) {
      const siblings = children.get(node.parent) ?? []
      siblings.push(node)
      children.set(node.parent, siblings)
    }
  }

  for (const siblings of children.values()) {
    siblings.sort((a, b) => Number(a.key.split(",").at(-1)) - Number(b.key.split(",").at(-1)))
  }

  return children
}

interface Position {
  readonly node: Branch
  readonly collapsed: boolean
  readonly x: number
}

const stitch = (branches: readonly Position[][]) => {
  const boundary = new Map<number, number>()
  const points: Position[] = []
  const centers: number[] = []

  for (const branch of branches) {
    let offset = 0

    for (const { node, x, collapsed } of branch) {
      const right = boundary.get(node.depth)
      const badge = boundary.get(node.depth + 1)

      if (collapsed && badge !== undefined) {
        offset = Math.max(offset, badge + 1 - x)
      }

      if (right !== undefined) {
        offset = Math.max(offset, right + 1 - x)
      }
    }

    centers.push(offset)

    for (const point of branch) {
      const x = point.x + offset
      points.push({ ...point, x })
      boundary.set(point.node.depth, Math.max(x, boundary.get(point.node.depth) ?? x))

      if (point.collapsed) {
        const next = point.node.depth + 1
        boundary.set(next, Math.max(x, boundary.get(next) ?? x))
      }
    }
  }

  const mid = ((centers[0] ?? 0) + (centers.at(-1) ?? 0)) / 2

  return points.map((p) => ({ ...p, x: p.x - mid }))
}

const arrange = (root: Branch, children: Map<string, Branch[]>, spine: string, expanded: readonly string[]) => {
  const binary = (children.get("")?.length ?? 0) <= 2

  const visit = (node: Branch): Position[] => {
    const entries = children.get(node.key) ?? []
    const pair = binary && entries.length <= 2
    const short = node.depth === 2 && entries.every((entry) => !forks.has(entry.kind))

    const open =
      isAncestor(node.key, spine) ||
      expanded.some((key) => isAncestor(node.key, key)) ||
      (pair && (node.depth < 2 || short))

    const collapsed = forks.has(node.kind) && (!open || entries.length === 0)

    return [{ node, collapsed, x: 0 }, ...(collapsed ? [] : stitch(entries.map(visit)))]
  }

  const points = visit(root)
  const left = Math.min(...points.map(({ x }) => x))
  const right = Math.max(...points.map(({ x }) => x))
  const levels = Math.max(...points.map(({ node }) => node.depth))
  const positions = points.map((point) => ({ ...point, x: point.x - left }))

  return { positions, slots: right - left + 1, levels }
}

export const layoutTree = (run: Run, selection: Selection, activeKey: string) => {
  const nodes = new Map<string, Branch>()

  for (const node of [...run.nodes, ...selection.extra]) {
    insert(nodes, node)
  }

  const spine = selection.spine ?? run.spine

  if (spine !== null) {
    withSpine(nodes, spine)
  }

  const root = nodes.get("")
  const terminal = keyOf(spine?.terminal.branchPath ?? [])
  const children = childrenOf(nodes)

  if (root === undefined) {
    return { points: [], edges: [], slots: 0, levels: 0, fan: false }
  }

  const { positions, slots, levels } = arrange(root, children, terminal, selection.expanded)

  const fan = levels === 1 && positions.length > 6 && positions.every(({ collapsed }) => !collapsed)
  const rows = Math.ceil((positions.length - 1) / 2)

  const points = positions
    .map(({ node, x, collapsed }, index): Point => {
      const left = index <= rows
      const count = left ? rows : positions.length - rows - 1
      const row = left ? index - 1 : index - rows - 1
      const centered = node.depth === 0
      const across = left ? 0.28 : 0.72
      const fanX = centered ? 0.5 : across
      const fanY = centered ? 0.5 : (row + 0.5) / count
      const depth = levels === 0 ? 0.5 : node.depth / levels

      return {
        ...node,
        collapsed,
        x: fan ? fanX : (x + 0.5) / slots,
        y: fan ? fanY : depth,
        current: node.key === activeKey,
        traced: isAncestor(node.key, terminal),
        lit: isAncestor(node.key, activeKey),
        stat: selection.stats[node.key] ?? run.result.prefixStats[node.key],
      }
    })
    .toSorted((a, b) => a.depth - b.depth || a.x - b.x)

  const byKey = new Map(points.map((point) => [point.key, point]))

  const edges = points.flatMap((target) => {
    const origin = target.parent === null ? undefined : byKey.get(target.parent)

    if (origin === undefined) {
      return []
    }

    const x0 = origin.x * 1000
    const y0 = origin.y * 1000
    const x1 = target.x * 1000
    const y1 = target.y * 1000
    const shoulder = (y1 - y0) * 0.53
    const mid = (x0 + x1) / 2

    const d = fan
      ? `M${x0} ${y0} C${mid} ${y0} ${mid} ${y1} ${x1} ${y1}`
      : `M${x0} ${y0} C${x0} ${y0 + shoulder} ${x1} ${y1 - shoulder} ${x1} ${y1}`

    return [{ target, d }]
  })

  return { points, edges, slots, levels, fan }
}

export const heatOf = (point: Point) => {
  const failed = point.stat?.fail ?? 0
  const passed = point.stat?.pass ?? 0

  return failed === 0 ? 0 : failed / (failed + passed)
}
