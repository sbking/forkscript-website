/**
 * FIG. 0x.B under the exact solver: the decision and pruning tree. Every edge is one value an uncertain choice took,
 * drawn in ultramarine as thick as the posterior probability that flows through it; every vermilion stump is a set of
 * paths a clue ruled out. Each row is one `p.*` call the model made. Click a node to read what it holds.
 *
 * Each row is named in a lane of its own at the drawing's left, on the row's rule, and the tree is drawn to the right
 * of that lane: no edge ever passes behind a row's name, and no name ever reaches a node or its label. A model that
 * only weighs its paths (`p.factor`) prunes none, and the legend and note say so instead of explaining red branches
 * that aren't there.
 *
 * The drawing paints in three layers: rules and edges, then every node's dot, then every label with its paper pill and
 * the node's hit area. A label is never drawn under an edge or a dot.
 */
import type { TreeNode } from "#domain/Engine"

import { AppMessage } from "../AppMessage.ts"
import { count, fixed, type H, pct } from "./Plate.ts"

export const W = 620
/** The row-name lane: from `LANE.from` to `LANE.to`, left of everything the tree draws. */
export const LANE = { from: 6, to: 162 } as const
/** Leaves stay this far inside the tree's span, so a centred label under the outermost one has room. */
const INSET = 24
/** Where the tree may draw: its nodes sit between `from + INSET` and `to − INSET` (196 to 592), right of the lane. */
export const TREE = { from: 172, to: 616 } as const
/** Labels under or beside a node may reach this far left: still clear of the lane. */
const LABEL_MIN_X = 168
const TOP = 22
/** The row pitch: a row's rule, its labels below it, then clear air before the next row. */
export const ROW = 76
/** A tree three or more rows deep's row pitch: room for a crowded row's labels above its rule and badges below. */
export const ROW_DEEP = 82
/** The row pitch for a tree whose deepest row is `depth`. */
export const rowPitch = (depth: number): number => (depth >= 3 ? ROW_DEEP : ROW)
/** The radius of a node's dot, and of the root's. */
export const DOT = { node: 3.2, root: 4.6 } as const

/**
 * The largest size, in viewBox units, each kind of label is drawn at (the narrow-screen sizes in styles.css), and
 * the advance of one monospace character as a share of its size, a little over SF Mono's 0.6. Clearances are worked
 * out from these, so they hold at every width. A row's name is set at `row` at every width: one line that ends inside
 * the lane, so it never reaches the first node or its label.
 */
export const LABEL_FONT = { label: 16, leaf: 17, abort: 16, why: 14, badge: 14, row: 10.5 } as const
const ADVANCE = 0.62

/** The width, in viewBox units, of `text` drawn at `font`. */
export const textWidth = (text: string, font: number): number => text.length * font * ADVANCE

/** The x that keeps a label of `width` centred on it inside the tree's side of the drawing, as near `x` as it can. */
export const centredWithin = (x: number, width: number): number =>
  Math.min(W - 4 - width / 2, Math.max(LABEL_MIN_X + width / 2, x))

/**
 * Which side of its node an internal node's label goes: the outer side of the edge coming into it, never across that
 * edge, unless that side would run off the drawing or into the row-name lane.
 */
export const labelSide = (x: number, parentX: number | undefined, width: number): "start" | "end" => {
  const outerLeft = parentX !== undefined && x < parentX
  if (outerLeft) return x - 8 - width < LABEL_MIN_X ? "start" : "end"
  return x + 8 + width > W - 4 ? "end" : "start"
}

/**
 * The advance a row's name is fitted with: the page's monospace faces (SF Mono, Menlo, JetBrains Mono) all set 0.6em,
 * and the lane is the only thing the name must clear, so it is fitted exactly rather than with `ADVANCE`'s margin.
 */
const ROW_ADVANCE = 0.6

/** The width, in viewBox units, of a row's name drawn at `font`. */
export const rowNameWidth = (text: string, font: number): number => text.length * font * ROW_ADVANCE

/** `text` cut to fit `width` at `font`, with an ellipsis when cut. */
const fitText = (text: string, font: number, width: number): string => {
  const max = Math.floor(width / (font * ROW_ADVANCE))
  return text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1))}…`
}

/**
 * A row's name as it fits the lane at `LABEL_FONT.row`: always one line, never wrapped, cut with an ellipsis in the
 * rare edited model whose call is longer than the lane (26 characters).
 */
export const rowName = (op: string): string => fitText(op, LABEL_FONT.row, LANE.to - LANE.from)

/** A Sonar drift step, `[dx,dy]`, as the cue a reader sees: `stay`, `↑`, `→`, `↓`, `←`. */
const driftCues: Readonly<Record<string, string>> = {
  "[0,0]": "stay",
  "[0,-1]": "↑",
  "[1,0]": "→",
  "[0,1]": "↓",
  "[-1,0]": "←",
}

/** The value a node's edge took, as the drawing and its notes name it. */
export const choiceName = (label: string): string => driftCues[label.replace(/\s+/g, "")] ?? label

export interface PlacedNode {
  readonly node: TreeNode
  readonly x: number
  readonly y: number
}

export interface TreeLayout {
  readonly placed: ReadonlyArray<PlacedNode>
  /** Each row: its depth, the effect operation it performed, the y of its rule, and the baseline of its name. */
  readonly rows: ReadonlyArray<{
    readonly depth: number
    readonly op: string
    readonly y: number
    readonly labelY: number
  }>
  readonly height: number
}

/** Places leaves left to right in depth-first order and each parent over its children; rows by depth. */
export const layoutTree = (nodes: ReadonlyArray<TreeNode>): TreeLayout => {
  const children = new Map<number, Array<TreeNode>>()
  for (const node of nodes) {
    if (node.parent < 0) continue
    const list = children.get(node.parent) ?? []
    list.push(node)
    children.set(node.parent, list)
  }
  const xs = new Map<number, number>()
  let leaves = 0
  const visit = (node: TreeNode): number => {
    const kids = children.get(node.id) ?? []
    if (kids.length === 0) {
      const slot = leaves
      leaves += 1
      xs.set(node.id, slot)
      return slot
    }
    const positions = kids.map(visit)
    const x = (positions[0]! + positions[positions.length - 1]!) / 2
    xs.set(node.id, x)
    return x
  }
  const root = nodes.find((node) => node.parent < 0)
  if (root !== undefined) visit(root)
  const span = Math.max(1, leaves - 1)
  const left = TREE.from + INSET
  const usable = TREE.to - INSET - left
  const xOf = (slot: number) => (leaves <= 1 ? left + usable / 2 : left + (slot / span) * usable)
  const depth = nodes.reduce((max, node) => Math.max(max, node.depth), 0)
  const pitch = rowPitch(depth)
  const placed = nodes.map((node) => ({ node, x: xOf(xs.get(node.id) ?? 0), y: TOP + node.depth * pitch }))
  const rows: Array<{ depth: number; op: string; y: number; labelY: number }> = []
  for (let d = 1; d <= depth; d++) {
    const tally = new Map<string, number>()
    for (const node of nodes)
      if (node.depth === d && node.kind !== "pruned") tally.set(node.op, (tally.get(node.op) ?? 0) + 1)
    const op = [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
    // The name sits on its row's rule, in the lane: its baseline a little below the rule, so the rule runs through it.
    if (op !== undefined) rows.push({ depth: d, op, y: TOP + d * pitch, labelY: TOP + d * pitch + 3.5 })
  }
  // Room under the last row for its leaves' names, and for an eliminated mark's reason when the row has one.
  const lastHasPruned = nodes.some((node) => node.depth === depth && node.kind === "pruned")
  return { placed, rows, height: TOP + depth * pitch + (lastHasPruned ? 40 : 26) }
}

const paths = (n: number): string => `${count(n)} path${n === 1 ? "" : "s"}`

/** What a model's hard evidence is called on its page: Wordle's clues, else observations. */
export type Evidence = "clue" | "observation"

const article = (evidence: Evidence) => (evidence === "clue" ? "a clue" : "an observation")

/** What the tree says before a node is inspected: how to read it, for a tree that prunes or one that only weighs. */
export const defaultNoteFor = (pruning: boolean, evidence: Evidence = "clue"): string =>
  pruning
    ? `Select any node to inspect its probability share. Blue branches survive every ${evidence}; red branches stop ` +
      `the instant ${article(evidence)} contradicts them.`
    : "Select any node to inspect its probability share. Thicker branches carry more probability after weighing every " +
      "observation."

/** What the Wordle tree says before a node is inspected. */
export const defaultNote = defaultNoteFor(true, "clue")

/** The note for the inspected node, in plain words: what survived, what was ruled out, and the probability it holds. */
export const nodeNote = (node: TreeNode | undefined, evidence: Evidence = "clue", pruning = true): string => {
  if (node === undefined) return defaultNoteFor(pruning, evidence)
  if (node.kind === "root") {
    return (
      `Every possibility starts here. ${paths(node.survivors)} survived all the evidence and ` +
      `${paths(node.pruned)} ${node.pruned === 1 ? "was" : "were"} ruled out along the way.` +
      hiddenNote(node)
    )
  }
  if (node.kind === "pruned") {
    const one = node.pruned === 1
    // A failed p.observe contradicts the path; a p.factor of zero weight makes it impossible.
    const factor = node.op.startsWith("p.factor")
    const why = factor
      ? `“${node.label}” gives ${one ? "this path" : `these ${paths(node.pruned)}`} zero probability`
      : `The ${evidence} “${node.label}” contradicts ${one ? "this path" : `these ${paths(node.pruned)}`}`
    return (
      `${why}, so ${one ? "it stops" : "they stop"} here. ${one ? "It" : "Together they"} held ` +
      `${pct(node.priorMass)} of the prior probability, and now ${one ? "holds" : "hold"} none.`
    )
  }
  const below =
    node.kind === "world"
      ? node.value !== null
        ? ` This path survives every ${evidence} and ends with ${node.value}.`
        : ` This path survives every ${evidence}.`
      : ` Below it, ${paths(node.survivors)} ${node.survivors === 1 ? "survives" : "survive"} and ` +
        `${paths(node.pruned)} ${node.pruned === 1 ? "is" : "are"} ruled out.`
  return (
    `${node.op} chose ${choiceName(node.label)}. Prior ${pct(node.priorMass)} → posterior ${pct(node.postMass)}.` +
    below +
    hiddenNote(node)
  )
}

/** The note's heading for the inspected node. */
export const nodeHeading = (node: TreeNode | undefined): string => {
  if (node === undefined) return "READING THE TREE"
  switch (node.kind) {
    case "root":
      return "START · EVERY POSSIBILITY"
    case "pruned":
      return `ELIMINATED · ${node.label.toUpperCase()}`
    case "world":
      return `SURVIVING PATH · ${choiceName(node.label).toUpperCase()}`
    case "branch":
      return `CHOICE · ${choiceName(node.label).toUpperCase()}`
  }
}

/** Each node's horizontal clearance: the distance to its nearest neighbour drawn on the same row. */
export const rowClearance = (placed: ReadonlyArray<PlacedNode>): ReadonlyMap<number, number> => {
  const rows = new Map<number, Array<PlacedNode>>()
  for (const item of placed) rows.set(item.y, [...(rows.get(item.y) ?? []), item])
  const clearance = new Map<number, number>()
  for (const row of rows.values()) {
    const sorted = [...row].sort((a, b) => a.x - b.x)
    sorted.forEach((item, i) => {
      const left = i > 0 ? item.x - sorted[i - 1]!.x : Infinity
      const right = i < sorted.length - 1 ? sorted[i + 1]!.x - item.x : Infinity
      clearance.set(item.node.id, Math.min(left, right))
    })
  }
  return clearance
}

/**
 * The least room a row must leave a node before its hidden-branch count can sit inline beside its label; it also
 * needs room for the whole label and count at their widest.
 */
export const INLINE_MORE_CLEARANCE = 95

/**
 * Below this clearance an internal node's label no longer fits at the usual offset beside it without grazing a
 * neighbour's stem: the label and its "+N" badge sit close beside the dot instead, in the paper between its stem and
 * the next, the label just above the row's rule and the badge just below it.
 */
export const STACKED_LABEL_CLEARANCE = 72

/**
 * Where a crowded row's label and "+N" badge sit, as offsets from the dot's centre: `offset` to the side, clear of the
 * dot (radius 3.2) and of the vertical stem through it; the label's baseline `labelBaseline` above the centre, the
 * badge's `badgeBaseline` below. No edge enters, leaves or touches either.
 */
export const STACKED = { offset: 7, labelBaseline: 4, badgeBaseline: 12 } as const

/**
 * Which side of its stem a crowded row's label and badge go, `width` being the wider of the two. The side away from
 * the incoming edge, so its curve never reaches them; but the right when two neighbours' labels, facing each other,
 * could meet between their stems (every label on its right then clears the next stem), and whichever side keeps them
 * on the drawing.
 */
export const stackedSide = (x: number, parentX: number | undefined, width: number, room: number): "start" | "end" => {
  if (x + STACKED.offset + width > W - 4) return "end"
  if (x - STACKED.offset - width < LABEL_MIN_X) return "start"
  const facingFits = STACKED.offset + width <= room / 2 - 2
  return facingFits && parentX !== undefined && parentX > x + 0.5 ? "end" : "start"
}

/**
 * The font size, in viewBox units, of a node's label at each screen tier styles.css sets: above 900px, 561 to 900px,
 * and 560px or less. A knockout pill is drawn once per tier, and styles.css shows the one that matches, so it hugs the
 * text at every width.
 */
export const PILL_FONT = { wide: 11, mid: 12, narrow: 16 } as const
const PILL_PAD = { x: 4.5, y: 1.5 } as const
/** The height of a capital or a digit above the baseline, as a share of the font size. */
const CAP = 0.74

/**
 * The opaque paper behind a label an edge would otherwise run through, at each screen tier: the edge breaks above and
 * below the text and never cuts a character. `maxBottom` keeps the pill clear of the node's dot below it.
 */
const Pill = (
  h: H,
  options: {
    readonly text: string
    readonly x: number
    readonly baseline: number
    readonly anchor: "start" | "end"
    /** The pill's bottom never drops below this y. */
    readonly maxBottom: number
  }
) =>
  (["wide", "mid", "narrow"] as const).map((tier) => {
    const font = PILL_FONT[tier]
    const width = options.text.length * font * ROW_ADVANCE + PILL_PAD.x * 2
    const left = options.anchor === "end" ? options.x - width + PILL_PAD.x : options.x - PILL_PAD.x
    const descends = /[gjpqy,]/.test(options.text)
    const top = options.baseline - font * CAP - PILL_PAD.y
    const bottom = Math.min(options.baseline + (descends ? font * 0.22 : 0) + PILL_PAD.y, options.maxBottom)
    return h.rect.class("tree-pill", `pill-${tier}`).attrs({
      x: fixed(left, 1),
      y: fixed(top, 1),
      width: fixed(width, 1),
      height: fixed(Math.max(0, bottom - top), 1),
      rx: "2.5",
      "aria-hidden": "true",
    })
  })

/** A pruned stump's mark: the paths that stop here. */
export const ELIMINATED = "× eliminated"

/** What the drawing leaves out below a node. */
const hiddenNote = (node: TreeNode): string =>
  node.hiddenCount === 0
    ? ""
    : ` ${count(node.hiddenCount)} smaller branch${node.hiddenCount === 1 ? "" : "es"} below it, holding ` +
      `${pct(node.hiddenPost)} of the posterior, ${node.hiddenCount === 1 ? "is" : "are"} too small to draw.`

/** Where a node's label, badge and marks go: worked out once, for the drawing and for the row names beside it. */
export interface NodeGeometry {
  readonly label: string
  readonly isLeaf: boolean
  readonly hidden: boolean
  readonly inline: boolean
  readonly more: string
  readonly stacked: boolean
  readonly anchor: "start" | "end"
  readonly labelX: number
  /** The label sits on the side its incoming edge arrives from: raised, on paper. */
  readonly inward: boolean
  readonly labelY: number
  readonly badgeText: string
  readonly badgeX: number
  readonly abortX: number
  readonly why: string
  readonly whyX: number
  readonly leafX: number
}

export const nodeGeometry = (
  { node, x, y }: PlacedNode,
  byId: ReadonlyMap<number, PlacedNode>,
  clearance: ReadonlyMap<number, number>
): NodeGeometry => {
  const label = node.kind === "root" ? "start" : choiceName(node.label)
  const isLeaf = node.kind === "world" || node.kind === "pruned"
  // The branches too small to draw: summed inline where the row has room (always at the root), else a compact "+N"
  // badge under the label, clear of the neighbours.
  const hidden = node.hiddenCount > 0
  const inlineMore = ` · +${count(node.hiddenCount)} more`
  const room = clearance.get(node.id) ?? 0
  const inline =
    hidden &&
    (node.kind === "root" ||
      (room >= INLINE_MORE_CLEARANCE && room >= textWidth(label + inlineMore, LABEL_FONT.label) * 2 + 32))
  const more = inline ? inlineMore : ""
  // An internal node's label sits on the outer side of the edge coming into it, unless that runs off the edge; on a
  // crowded row it sits close beside the dot, off the stem, with its badge beside the dot under it.
  const stacked = !isLeaf && node.kind !== "root" && room < STACKED_LABEL_CLEARANCE
  const parentX = byId.get(node.parent)?.x
  const badgeText = `+${count(node.hiddenCount)}`
  const anchor = stacked
    ? stackedSide(
        x,
        parentX,
        Math.max(textWidth(label, LABEL_FONT.label), hidden && !inline ? textWidth(badgeText, LABEL_FONT.badge) : 0),
        room
      )
    : labelSide(x, parentX, textWidth(label + more, LABEL_FONT.label))
  // A label pushed onto the side its incoming edge arrives from (the outer side would run off the drawing) rises a
  // little, sits on paper and stands a little further off its dot, so the edge never runs through its letters and
  // leaves the pill clear of the last one.
  const inward =
    !stacked &&
    !isLeaf &&
    node.kind !== "root" &&
    parentX !== undefined &&
    (anchor === "end" ? parentX < x : parentX > x)
  const offset = stacked ? STACKED.offset : inward ? 13 : 8
  const labelX = anchor === "end" ? x - offset : x + offset
  const labelY = isLeaf ? y + 18 : stacked ? y - STACKED.labelBaseline : inward ? y - 10 : y - 7
  const badgeX = labelX
  const abortX = centredWithin(x, textWidth(ELIMINATED, LABEL_FONT.abort))
  const why = node.label.length > 18 ? `${node.label.slice(0, 17)}…` : node.label
  const whyX = centredWithin(x, textWidth(why, LABEL_FONT.why))
  const leafX = centredWithin(x, textWidth(label, LABEL_FONT.leaf))
  return {
    label,
    isLeaf,
    hidden,
    inline,
    more,
    stacked,
    anchor,
    labelX,
    inward,
    labelY,
    badgeText,
    badgeX,
    abortX,
    why,
    whyX,
    leafX,
  }
}

export const SurvivalTree = (
  h: H,
  options: {
    readonly nodes: ReadonlyArray<TreeNode>
    readonly inspected: number | null
    /** Whether any path was ruled out: a tree of soft evidence alone has no red to explain. */
    readonly pruning?: boolean
    readonly evidence?: Evidence
  }
) => {
  const pruning = options.pruning ?? true
  const evidence = options.evidence ?? "clue"
  const layout = layoutTree(options.nodes)
  const byId = new Map(layout.placed.map((placed) => [placed.node.id, placed]))
  const clearance = rowClearance(layout.placed)
  const drawnChildren = new Set(options.nodes.map((node) => node.parent))
  const inspected = options.nodes.find((node) => node.id === options.inspected)
  const geometry = new Map(layout.placed.map((placed) => [placed.node.id, nodeGeometry(placed, byId, clearance)]))
  const edges = layout.placed.flatMap(({ node, x, y }) => {
    const parent = byId.get(node.parent)
    if (parent === undefined) return []
    const pruned = node.kind === "pruned"
    const width = pruned ? 1.4 : 1.1 + Math.sqrt(node.postMass) * 5
    const mid = (parent.y + y) / 2
    const marker = pruned ? "url(#arrow-pruned)" : node.kind === "world" ? "url(#arrow-live)" : null
    return [
      h.path
        .class("tree-edge", pruned ? "tree-edge-pruned" : node.postMass > 0 ? "tree-edge-live" : "tree-edge-dead")
        .key(`e${node.id}`)
        .attrs({
          d: `M${fixed(parent.x, 1)} ${parent.y}C${fixed(parent.x, 1)} ${mid} ${fixed(x, 1)} ${mid} ${fixed(x, 1)} ${y - (pruned ? 6 : node.kind === "world" ? 4 : 0)}`,
          "stroke-width": fixed(width, 2),
          ...(marker === null ? {} : { "marker-end": marker }),
        }),
    ]
  })
  // A node whose every branch is hidden gets a dotted stub below it: its subtree goes on, undrawn.
  const stubs = layout.placed.flatMap(({ node, x, y }) => {
    const g = geometry.get(node.id)!
    return g.hidden && !g.isLeaf && !drawnChildren.has(node.id)
      ? [
          h.path
            .class("tree-stub")
            .key(`s${node.id}`)
            .attrs({ d: `M${fixed(x, 1)} ${y + 6}V${y + 30}` }),
        ]
      : []
  })
  // A choice every path through which was ruled out: a hollow vermilion ring, not a surviving blue dot.
  const dots = layout.placed.flatMap(({ node, x, y }) =>
    node.kind === "pruned"
      ? []
      : [
          h.circle
            .class("tree-dot", node.kind !== "root" && !(node.postMass > 0) && "tree-dot-dead")
            .key(`d${node.id}`)
            .attrs({
              cx: fixed(x, 1),
              cy: String(y),
              r: String(node.kind === "root" ? DOT.root : DOT.node),
              "data-dot": String(node.id),
            }),
        ]
  )
  return h.div.class("tree-plate").children(
    h.div.class("tree-scroll").children(
      h.svg
        .class("tree-svg")
        .attrs({
          id: "survival-tree",
          viewBox: `0 0 ${W} ${layout.height}`,
          role: "group",
          "aria-label": "Decision and pruning tree",
        })
        .children(
          h.defs.children(
            h.marker
              .attrs({
                id: "arrow-live",
                viewBox: "0 0 8 8",
                refX: "7",
                refY: "4",
                markerWidth: "7",
                markerHeight: "7",
                markerUnits: "userSpaceOnUse",
                orient: "auto",
              })
              .children(h.path.class("arrow-live").attr("d", "M0 0L8 4L0 8Z")),
            h.marker
              .attrs({
                id: "arrow-pruned",
                viewBox: "0 0 8 8",
                refX: "7",
                refY: "4",
                markerWidth: "7",
                markerHeight: "7",
                markerUnits: "userSpaceOnUse",
                orient: "auto",
              })
              .children(h.path.class("arrow-pruned").attr("d", "M0 0L8 4L0 8Z"))
          ),
          // Layer 1: each row's dotted rule, then every edge and stub.
          h.g
            .class("tree-rows")
            .attr("aria-hidden", "true")
            .children(
              layout.rows.map((row) =>
                h.path
                  .class("tree-row-rule")
                  .key(`r${row.depth}`)
                  .attrs({ d: `M${LABEL_MIN_X} ${row.y}H${W - 6}` })
              )
            ),
          h.g.class("tree-edges").attr("aria-hidden", "true").children(edges, stubs),
          // Each row's name, in the lane left of the tree, on its row: one line, ending inside the lane.
          h.g
            .class("tree-row-labels")
            .attr("aria-hidden", "true")
            .children(layout.rows.map((row) => RowName(h, row))),
          // Layer 2: every node's dot, over every edge.
          h.g.class("tree-dots").attr("aria-hidden", "true").children(dots),
          // Layer 3: each node's hit area, the paper pills and its labels, last: no edge or dot is ever drawn over a label.
          h.g.class("tree-labels").children(
            layout.placed.map(({ node, x, y }) => {
              const {
                label,
                isLeaf,
                hidden,
                inline,
                more,
                stacked,
                anchor,
                labelX,
                inward,
                labelY,
                badgeText,
                badgeX,
                abortX,
                why,
                whyX,
                leafX,
              } = geometry.get(node.id)!
              const badgeY = stacked ? y + STACKED.badgeBaseline : y + 13
              return h.g
                .class("tree-node", `tree-node-${node.kind}`, node.id === options.inspected && "is-inspected")
                .key(`n${node.id}`)
                .attrs({
                  role: "button",
                  tabindex: "0",
                  "data-node": String(node.id),
                  "data-kind": node.kind,
                  "aria-label": nodeNote(node, evidence, pruning),
                })
                .on("click", AppMessage.ClickedTreeNode({ id: node.id }))
                .on("keydown", ({ key }) =>
                  key === "Enter" || key === " " ? AppMessage.ClickedTreeNode({ id: node.id }) : undefined
                )
                .children(
                  node.kind === "pruned"
                    ? h.rect.class("tree-hit").attrs({
                        x: fixed(centredWithin(x, 120) - 60, 1),
                        y: String(y - 6),
                        width: "120",
                        height: "40",
                        rx: "3",
                      })
                    : h.circle.class("tree-hit").attrs({ cx: fixed(x, 1), cy: String(y), r: "13" }),
                  // Paper behind a label on its incoming edge's side: the edge breaks around the text instead of running
                  // through it, and the pill stops short of the dot. A crowded row's label needs none: it sits off every
                  // stem.
                  inward &&
                    Pill(h, {
                      text: label + more,
                      x: labelX,
                      baseline: labelY,
                      anchor,
                      maxBottom: y - 4.4,
                    }),
                  node.kind === "pruned"
                    ? h.svgText
                        .class("tree-abort")
                        .attrs({ x: fixed(abortX, 1), y: String(y + 9), "text-anchor": "middle" })
                        .children(ELIMINATED)
                    : h.svgText
                        .class(isLeaf ? "tree-leaf" : "tree-label", stacked && "is-stacked")
                        .attrs({
                          x: fixed(isLeaf ? leafX : labelX, 1),
                          y: String(labelY),
                          "text-anchor": isLeaf ? "middle" : anchor,
                        })
                        .children(label, more !== "" && h.tspan.class("tree-more").children(more)),
                  hidden &&
                    !inline &&
                    h.svgText
                      .class("tree-badge", stacked && "is-stacked")
                      .attrs({ x: fixed(badgeX, 1), y: String(badgeY), "text-anchor": anchor })
                      .children(badgeText),
                  node.kind === "pruned" &&
                    h.svgText
                      .class("tree-abort-why")
                      .attrs({ x: fixed(whyX, 1), y: String(y + 27), "text-anchor": "middle" })
                      .children(why)
                )
            })
          )
        )
    ),
    h.div.class("marginalia-block").children(
      h.div
        .class("marginalia-row")
        .children(
          h.span.class("marginalia-head").attr("id", "tree-heading").children(nodeHeading(inspected)),
          pruning
            ? h.span
                .class("tree-legend")
                .attr("aria-hidden", "true")
                .children(
                  h.span.class("legend-live").children("Blue = surviving path"),
                  h.span.class("legend-cut").children("Red = eliminated")
                )
            : h.span
                .class("tree-legend")
                .attr("aria-hidden", "true")
                .children(h.span.class("legend-live").children("Thicker blue = higher probability"))
        ),
      h.p
        .class("marginalia")
        .id("tree-note")
        .children(nodeNote(inspected, evidence, pruning))
    )
  )
}

/** A row's name in the lane, on its row's rule: one line, at one size at every width. */
const RowName = (h: H, row: { readonly depth: number; readonly op: string; readonly labelY: number }) =>
  h.svgText
    .class("tree-row-label")
    .key(`l${row.depth}`)
    .attrs({ x: String(LANE.from), y: fixed(row.labelY, 1) })
    .children(rowName(row.op))
