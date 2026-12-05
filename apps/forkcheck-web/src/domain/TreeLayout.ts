/**
 * Pure geometry for the symmetric top-down decision tree: tidy leaf-slot placement, short edge pills that sit on
 * the lower part of each curve where siblings have diverged, and the camera that fits and centers the tree in its
 * viewport without clipping.
 */
import type { ExpansionNode, PrefixStat, TraceEvent } from "@forkscript-website/forkcheck-core"
import { Array as Arr, Number as Num, Record } from "effect"

import type { TreeCamera } from "./StudioState.ts"
import { byBranchIndex, formatCount, isLeafKind, keyOfPath } from "./StudioState.ts"

/** Horizontal distance between adjacent leaf slots. */
export const GAP_X = 88
/** Vertical distance between tree depths. */
export const GAP_Y = 88
export const NODE_RADIUS = 13
/** Where along an edge, from parent to child, its pill is centered horizontally. */
export const PILL_T = 0.66
/** Where along an edge's vertical run its pill is centered. */
export const PILL_Y_T = 0.62
export const PILL_HEIGHT = 16
export const BADGE_HEIGHT = 16
/** Below this scale labels stop being readable, so fitting a huge tree frames the focused node instead. */
export const MIN_READABLE_SCALE = 0.42
export const MIN_SCALE = 0.22
export const MAX_SCALE = 2.4
export const FIT_PADDING = 24
/**
 * A viewport this narrow is a phone's: there the whole tree fits inside it, down to `MIN_SCALE`, with a 16px margin,
 * since panning a tiny canvas sideways to find the rest of the tree is worse than small labels.
 */
export const NARROW_VIEWPORT = 420
export const NARROW_FIT_PADDING = 16
/** Zoom step for the toolbar buttons. */
export const BUTTON_ZOOM = 1.22
/** Zoom per pixel of wheel travel: one 120px mouse notch zooms by e^0.3 ≈ 1.35, a trackpad's small deltas smoothly. */
export const WHEEL_ZOOM_RATE = 0.0025
/** The largest wheel step one event counts, so a fast flick or a line-mode wheel can't jump the zoom. */
export const WHEEL_STEP_LIMIT = 120
/** Assumed viewport until the browser measures the real one (and on the server). */
export const DEFAULT_VIEWPORT: Viewport = { width: 440, height: 420 }

export interface Point {
  readonly x: number
  readonly y: number
}

export interface Bounds {
  readonly minX: number
  readonly maxX: number
  readonly minY: number
  readonly maxY: number
}

export interface Viewport {
  readonly width: number
  readonly height: number
}

export interface PlacedNode {
  readonly node: ExpansionNode
  readonly x: number
  readonly y: number
  readonly root: boolean
  readonly leaf: boolean
  /** An inner node whose children are hidden or not fetched yet: it shows an expansion badge. */
  readonly collapsed: boolean
}

export interface EdgePill {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly text: string
  readonly actor: string | null
}

export interface PlacedEdge {
  readonly key: string
  readonly parentKey: string
  readonly d: string
  readonly pill: EdgePill | null
}

export interface TreeLayout {
  readonly nodes: ReadonlyArray<PlacedNode>
  readonly edges: ReadonlyArray<PlacedEdge>
  readonly bounds: Bounds
  readonly byKey: ReadonlyMap<string, PlacedNode>
}

/** Edge labels longer than 12 characters are cut to 11 and an ellipsis. */
export const shortLabel = (label: string): string => (label.length > 12 ? `${label.slice(0, 11)}…` : label)

export const pillWidth = (text: string, hasDot: boolean): number => Math.max(32, text.length * 5.8 + (hasDot ? 20 : 12))

export const badgeWidth = (text: string): number => Math.max(44, text.length * 5.6 + 12)

export type StatTone = "fail" | "pass" | "muted" | "warn" | "unprobed"

/** The `+ 3 ✗` / `+ 219 ✓` / `+ explore` badge text of a collapsed subtree, and its tone. */
export const statPill = (stat: PrefixStat | undefined): { readonly text: string; readonly tone: StatTone } => {
  if (stat === undefined) return { text: "+ explore", tone: "unprobed" }
  if (stat.fail > 0 && stat.pass > 0) {
    return { text: `+ ${formatCount(stat.fail)}✗ ${formatCount(stat.pass)}✓`, tone: "fail" }
  }
  if (stat.fail > 0) return { text: `+ ${formatCount(stat.fail)} ✗`, tone: "fail" }
  if (stat.pass > 0) return { text: `+ ${formatCount(stat.pass)}${stat.trunc > 0 ? "+" : ""} ✓`, tone: "pass" }
  if (stat.pruned > 0) return { text: `+ ${formatCount(stat.pruned)} ×`, tone: "muted" }
  if (stat.trunc > 0) return { text: `+ ${formatCount(stat.trunc)}…`, tone: "warn" }
  return { text: "+ expand", tone: "unprobed" }
}

// ---------------------------------------------------------------------------
// The Find All heatmap
// ---------------------------------------------------------------------------

/** How hot a subtree runs: `hot` when most of its finished paths fail, `warm` when some do, `cool` when none do. */
export type HeatTone = "hot" | "warm" | "cool"

/** One subtree's failure heat: the share of its finished paths that fail, and the counts behind it. */
export interface Heat {
  readonly heat: number
  readonly fail: number
  readonly pass: number
  readonly tone: HeatTone
}

/** Heat at or above this share of failing paths is `hot`. */
export const HOT_HEAT = 0.5
/** The edge stroke at zero heat, and how much a fully failing subtree adds to it. */
export const HEAT_STROKE_BASE = 1.4
export const HEAT_STROKE_GAIN = 2.2

/**
 * The failure heat of a subtree, `fail / (fail + pass)`, or `null` when none of its paths finished (only pruned or
 * truncated ones, or it was never searched).
 */
export const heatOf = (stat: PrefixStat | undefined): Heat | null => {
  if (stat === undefined) return null
  const finished = stat.fail + stat.pass
  if (finished === 0) return null
  const heat = stat.fail / finished
  return { heat, fail: stat.fail, pass: stat.pass, tone: heat >= HOT_HEAT ? "hot" : heat > 0 ? "warm" : "cool" }
}

/** An edge's stroke width under the heatmap: hot failing paths draw heavier. */
export const heatStrokeWidth = (heat: Heat): number =>
  Math.round((HEAT_STROKE_BASE + HEAT_STROKE_GAIN * heat.heat) * 10) / 10

/** A branch node's heat counts on one line, as its title and tests read them: `2✗ · 8✓`. */
export const heatBadgeText = (heat: Heat): string => `${formatCount(heat.fail)}✗ · ${formatCount(heat.pass)}✓`

/** The heat badge's two lines, failing over passing: `["2✗", "8✓"]`. */
export const heatBadgeLines = (heat: Heat): readonly [string, string] => [
  `${formatCount(heat.fail)}✗`,
  `${formatCount(heat.pass)}✓`,
]

/** Where a heat badge starts, right of its node: clear of the selection (+5), focus (+8) and playhead (+9) rings. */
export const HEAT_BADGE_X = NODE_RADIUS + 10
/** One line of a heat badge; two of them stand as tall as the node with its playhead ring. */
export const HEAT_BADGE_LINE = 11
export const HEAT_BADGE_HEIGHT = HEAT_BADGE_LINE * 2 + 2

/**
 * A heat badge's width: its longer line in 9px monospace, padded. `formatCount` keeps each line to at most six
 * characters (`1000k✗`), so a badge ends at most `HEAT_BADGE_X + 42.4` right of its node: short of the next node's
 * focus ring, `GAP_X - NODE_RADIUS - 8` away, however hot the subtree.
 */
export const heatBadgeWidth = (lines: ReadonlyArray<string>): number =>
  Math.max(...lines.map((line) => line.length)) * 5.4 + 10

/**
 * What the heat badge says to a screen reader, and the hidden counts of a collapsed subtree: `, 2 failing, 8 passing`.
 */
export const statSummary = (stat: { readonly fail: number; readonly pass: number }): string =>
  `${stat.fail} failing, ${stat.pass} passing`

// ---------------------------------------------------------------------------
// The playhead
// ---------------------------------------------------------------------------

/** Whether a trace event is a fork: a scheduler pick, a choice, or an async schedule each extend the branch path. */
export const isForkEvent = (event: TraceEvent): boolean =>
  event.kind === "schedule" || event.kind === "choice" || event.kind === "async"

/** How many forks a trace has passed by event `step`, that event included. */
export const forksThrough = (trace: ReadonlyArray<TraceEvent>, step: number): number => {
  let forks = 0
  for (let i = 0; i <= step && i < trace.length; i++) if (isForkEvent(trace[i]!)) forks++
  return forks
}

/**
 * The tree node a trace has reached at event `step`: the prefix of its branch path with one decision per fork passed
 * so far. Playback walks it down the tree in lockstep with the swimlane and the editor.
 */
export const playheadKeyOf = (trace: ReadonlyArray<TraceEvent>, path: ReadonlyArray<number>, step: number): string =>
  keyOfPath(path.slice(0, Math.min(path.length, forksThrough(trace, step))))

/**
 * The node of `key` the drawn tree shows: `key` itself, or its deepest drawn ancestor when it sits inside a collapsed
 * or unfetched subtree. `null` without a tree.
 */
export const visibleKeyOf = (layout: TreeLayout | null, key: string): string | null => {
  if (layout === null) return null
  let current = key
  while (!layout.byKey.has(current)) {
    if (current === "") return null
    const cut = current.lastIndexOf(",")
    current = cut < 0 ? "" : current.slice(0, cut)
  }
  return current
}

/** The glyph inside a node circle. Pass and fail leaves draw a check or cross path instead. */
export const nodeGlyph = (kind: ExpansionNode["kind"]): string => {
  switch (kind) {
    case "choice":
      return "?"
    case "async":
      return "A"
    case "schedule":
      return "S"
    case "pruned":
      return "×"
    case "truncated":
      return "…"
    default:
      return "·"
  }
}

export const PASS_ICON_PATH = "M-4.2,0.4 L-1.2,3.4 L4.6,-3.0"
export const FAIL_ICON_PATH = "M-3.6,-3.6 L3.6,3.6 M3.6,-3.6 L-3.6,3.6"

/**
 * Places the visible tree: every leaf slot `GAP_X` apart, each parent centered over its first and last child, depths
 * `GAP_Y` apart. A collapsed or unexpanded node hides its children. Returns `null` when there is no root yet.
 */
export const layoutTree = (
  nodes: Record.ReadonlyRecord<string, ExpansionNode>,
  collapsed: ReadonlySet<string>
): TreeLayout | null => {
  const root = nodes[""]
  if (root === undefined) return null

  const children = Record.map(
    Arr.groupBy(
      Record.values(nodes).filter((node) => node.parentKey !== null),
      (node) => node.parentKey ?? ""
    ),
    (siblings) => Arr.sort(siblings, byBranchIndex)
  )

  const placed: Array<PlacedNode> = []
  const byKey = new Map<string, PlacedNode>()
  let nextSlot = 0
  const place = (node: ExpansionNode, depth: number): number => {
    const all = children[node.key] ?? []
    const hidden = collapsed.has(node.key) || !node.expanded
    const visible = hidden ? [] : all
    const leaf = isLeafKind(node.kind)
    const slot =
      visible.length === 0
        ? nextSlot++
        : (() => {
            const slots = visible.map((child) => place(child, depth + 1))
            return (slots[0]! + slots[slots.length - 1]!) / 2
          })()
    const entry: PlacedNode = {
      node,
      x: slot * GAP_X,
      y: depth * GAP_Y,
      root: node.key === "",
      leaf,
      collapsed: !leaf && (hidden || all.length === 0),
    }
    placed.push(entry)
    byKey.set(node.key, entry)
    return slot
  }
  place(root, 0)
  // Parents were pushed after their children; draw in preorder so the DOM order follows the tree.
  const ordered = [...placed].sort((a, b) => a.y - b.y || a.x - b.x)

  const edges: Array<PlacedEdge> = []
  for (const child of ordered) {
    const parentKey = child.node.parentKey
    if (parentKey === null) continue
    const parent = byKey.get(parentKey)
    if (parent === undefined) continue
    const y1 = parent.y + NODE_RADIUS
    const y2 = child.y - NODE_RADIUS
    const midY = (y1 + y2) / 2
    const label = child.node.edgeLabel
    const text = shortLabel(label)
    edges.push({
      key: child.node.key,
      parentKey,
      d: `M${parent.x},${y1} C${parent.x},${midY} ${child.x},${midY} ${child.x},${y2}`,
      pill:
        label === ""
          ? null
          : {
              x: parent.x + (child.x - parent.x) * PILL_T,
              y: y1 + (y2 - y1) * PILL_Y_T,
              width: pillWidth(text, child.node.actor !== null),
              text,
              actor: child.node.actor,
            },
    })
  }

  return { nodes: ordered, edges, bounds: boundsOf(ordered), byKey }
}

/**
 * The tree's extent with room for node labels, badges and the root caption. `badgeWidthOf` gives the width of the
 * heat badge a node shows beside it, or 0, so a badge on the rightmost node is inside the fitted view too.
 */
export const boundsOf = (
  nodes: ReadonlyArray<PlacedNode>,
  badgeWidthOf: (placed: PlacedNode) => number = () => 0
): Bounds => {
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const placed of nodes) {
    const { root, x, y } = placed
    const badge = badgeWidthOf(placed)
    minX = Math.min(minX, x - 48)
    maxX = Math.max(maxX, x + Math.max(48, badge === 0 ? 0 : HEAT_BADGE_X + badge + 6))
    minY = Math.min(minY, y - (root ? 38 : 22))
    maxY = Math.max(maxY, y + 42)
  }
  return nodes.length === 0 ? { minX: 0, maxX: 0, minY: 0, maxY: 0 } : { minX, maxX, minY, maxY }
}

/**
 * The camera that shows the whole tree centered in the viewport, never above 1:1. When that would shrink labels
 * below `MIN_READABLE_SCALE`, it frames `focus` at the readable scale instead, clamped so no edge of the tree
 * leaves a gap. A phone-narrow viewport (`NARROW_VIEWPORT`) fits the whole tree down to `MIN_SCALE` with a 16px
 * margin instead.
 */
export const fitCamera = (viewport: Viewport, bounds: Bounds, focus: Point | null): TreeCamera => {
  const narrow = viewport.width <= NARROW_VIEWPORT
  const pad = narrow ? NARROW_FIT_PADDING : FIT_PADDING
  const readable = narrow ? MIN_SCALE : MIN_READABLE_SCALE
  const width = Math.max(1, bounds.maxX - bounds.minX)
  const height = Math.max(1, bounds.maxY - bounds.minY)
  const fitScale = Math.min((viewport.width - pad * 2) / width, (viewport.height - pad * 2) / height, 1)
  const scale = Math.max(readable, fitScale)
  if (fitScale >= readable || focus === null) {
    const cx = (bounds.minX + bounds.maxX) / 2
    const cy = (bounds.minY + bounds.maxY) / 2
    return {
      x: viewport.width / 2 - cx * scale,
      y: Math.max(pad - bounds.minY * scale, viewport.height / 2 - cy * scale),
      scale,
    }
  }
  // At the readable scale an axis the tree still fits along stays centered; only an axis it overflows follows the
  // focus, clamped so no edge of the tree leaves a gap.
  const fitsX = width * scale <= viewport.width - pad * 2
  const fitsY = height * scale <= viewport.height - pad * 2
  const x = fitsX
    ? viewport.width / 2 - ((bounds.minX + bounds.maxX) / 2) * scale
    : Num.clamp(viewport.width / 2 - focus.x * scale, {
        minimum: viewport.width - pad - bounds.maxX * scale,
        maximum: pad - bounds.minX * scale,
      })
  const y = fitsY
    ? Math.max(pad - bounds.minY * scale, viewport.height / 2 - ((bounds.minY + bounds.maxY) / 2) * scale)
    : Num.clamp(viewport.height * 0.55 - focus.y * scale, {
        minimum: viewport.height - pad - bounds.maxY * scale,
        maximum: pad - bounds.minY * scale,
      })
  return { x, y, scale }
}

/** The zoom factor for one wheel event: smooth in the wheel's travel, so trackpads glide and mouse notches step. */
export const wheelZoomFactor = (deltaY: number): number =>
  Math.exp(-Num.clamp(deltaY, { minimum: -WHEEL_STEP_LIMIT, maximum: WHEEL_STEP_LIMIT }) * WHEEL_ZOOM_RATE)

/**
 * The camera a tree is drawn with: `camera` once the user panned or zoomed it, else one that fits `bounds` (the
 * layout's own, or wider ones that make room for its heat badges) around `focusKey` (else its first failure, else its
 * root).
 */
export const cameraOf = (
  camera: TreeCamera | null,
  layout: TreeLayout | null,
  viewport: Viewport,
  focusKey: string,
  bounds: Bounds | undefined = layout?.bounds
): TreeCamera => {
  if (camera !== null) return camera
  if (layout === null) return { x: 0, y: 0, scale: 1 }
  const focus =
    layout.byKey.get(focusKey) ?? layout.nodes.find((placed) => placed.node.kind === "fail") ?? layout.byKey.get("")
  return fitCamera(viewport, bounds ?? layout.bounds, focus === undefined ? null : { x: focus.x, y: focus.y })
}

/** Zooms by `factor` around a viewport point, keeping that point fixed. */
export const zoomAround = (camera: TreeCamera, factor: number, at: Point): TreeCamera => {
  const scale = Num.clamp(camera.scale * factor, { minimum: MIN_SCALE, maximum: MAX_SCALE })
  const ratio = scale / camera.scale
  return { x: at.x - (at.x - camera.x) * ratio, y: at.y - (at.y - camera.y) * ratio, scale }
}

/**
 * Zooms to `scale` with the world point `focus` placed at the viewport point `at`, so a chosen part of the tree, not
 * whatever sat at the viewport's center, is what the zoom frames.
 */
export const zoomOnto = (scale: number, focus: Point, at: Point): TreeCamera => {
  const clamped = Num.clamp(scale, { minimum: MIN_SCALE, maximum: MAX_SCALE })
  return { x: at.x - focus.x * clamped, y: at.y - focus.y * clamped, scale: clamped }
}

export const panBy = (camera: TreeCamera, dx: number, dy: number): TreeCamera => ({
  x: camera.x + dx,
  y: camera.y + dy,
  scale: camera.scale,
})

/** The world-to-viewport transform of a camera, as an SVG `transform`. */
export const cameraTransform = (camera: TreeCamera): string =>
  `translate(${camera.x.toFixed(1)} ${camera.y.toFixed(1)}) scale(${camera.scale.toFixed(3)})`

/** Where the tree's bounds land in the viewport under a camera. */
export const projectBounds = (camera: TreeCamera, bounds: Bounds): Bounds => ({
  minX: camera.x + bounds.minX * camera.scale,
  maxX: camera.x + bounds.maxX * camera.scale,
  minY: camera.y + bounds.minY * camera.scale,
  maxY: camera.y + bounds.maxY * camera.scale,
})
