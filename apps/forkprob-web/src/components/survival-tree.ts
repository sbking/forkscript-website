import { Match, Option, Array as Arr } from "effect"

import type { TreeNode } from "#domain/engine"

import { AppMessage } from "../app-message.ts"
import { count, fixed, pct } from "./plate.ts"
import type { H } from "./plate.ts"

export const W = 620

export const LANE = { from: 6, to: 178 } as const

const INSET = 24

export const TREE = { from: 192, to: 616 } as const

const LABEL_MIN_X = 184

const TOP = 22

export const ROW = 76

export const ROW_DEEP = 82

export const rowPitch = (depth: number): number => (depth >= 3 ? ROW_DEEP : ROW)

export const DOT = { node: 3.2, root: 4.6 } as const

export const LABEL_FONT = { label: 16, leaf: 17, abort: 16, why: 14, badge: 14, row: 10.5 } as const

const ADVANCE = 0.62

export const textWidth = (text: string, font: number): number => text.length * font * ADVANCE

export const centredWithin = (x: number, width: number): number =>
  Math.min(W - 4 - width / 2, Math.max(LABEL_MIN_X + width / 2, x))

export const labelSide = (x: number, parentX: number | undefined, width: number): "start" | "end" => {
  const outerLeft = parentX !== undefined && x < parentX

  if (outerLeft) {
    return x - 8 - width < LABEL_MIN_X ? "start" : "end"
  }

  return x + 8 + width > W - 4 ? "end" : "start"
}

const ROW_ADVANCE = 0.6

export const rowNameWidth = (text: string, font: number): number => text.length * font * ROW_ADVANCE

const fitText = (text: string, font: number, width: number): string => {
  const max = Math.floor(width / (font * ROW_ADVANCE))

  return text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1))}…`
}

export const rowName = (op: string): string => fitText(op, LABEL_FONT.row, LANE.to - LANE.from)

const driftCues = new Map(
  Object.entries({
    "[0,0]": "stay",
    "[0,-1]": "↑",
    "[1,0]": "→",
    "[0,1]": "↓",
    "[-1,0]": "←",
  })
)

export const choiceName = (label: string): string => driftCues.get(label.replaceAll(/\s+/gu, "")) ?? label

export interface PlacedNode {
  readonly node: TreeNode
  readonly x: number
  readonly y: number
}

export interface TreeLayout {
  readonly placed: readonly PlacedNode[]
  readonly rows: readonly {
    readonly depth: number
    readonly op: string
    readonly y: number
    readonly labelY: number
  }[]
  readonly height: number
}

export const layoutTree = (nodes: readonly TreeNode[]): TreeLayout => {
  const children = new Map<number, TreeNode[]>()

  for (const node of nodes) {
    if (node.parent < 0) {
      continue
    }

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
    const x = (Arr.getUnsafe(positions, 0) + Option.getOrThrow(Option.fromNullishOr(positions.at(-1)))) / 2
    xs.set(node.id, x)

    return x
  }

  const root = nodes.find((node) => node.parent < 0)

  if (root !== undefined) {
    visit(root)
  }

  const span = Math.max(1, leaves - 1)
  const left = TREE.from + INSET
  const usable = TREE.to - INSET - left
  const xOf = (slot: number) => (leaves <= 1 ? left + usable / 2 : left + (slot / span) * usable)
  const depth = Math.max(0, ...nodes.map((node) => node.depth))
  const pitch = rowPitch(depth)
  const placed = nodes.map((node) => ({ node, x: xOf(xs.get(node.id) ?? 0), y: TOP + node.depth * pitch }))
  const rows: { depth: number; op: string; y: number; labelY: number }[] = []

  for (let d = 1; d <= depth; d += 1) {
    const tally = new Map<string, number>()

    for (const node of nodes) {
      if (node.depth === d && node.kind !== "pruned") {
        tally.set(node.op, (tally.get(node.op) ?? 0) + 1)
      }
    }

    const op = [...tally.entries()].toSorted((a, b) => b[1] - a[1])[0]?.[0]

    if (op !== undefined) {
      rows.push({ depth: d, op, y: TOP + d * pitch, labelY: TOP + d * pitch + 3.5 })
    }
  }

  const lastHasPruned = nodes.some((node) => node.depth === depth && node.kind === "pruned")

  return { placed, rows, height: TOP + depth * pitch + (lastHasPruned ? 40 : 26) }
}

const paths = (n: number): string => `${count(n)} path${n === 1 ? "" : "s"}`

export type Evidence = "clue" | "observation"

const article = (evidence: Evidence) => (evidence === "clue" ? "a clue" : "an observation")

export const defaultNoteFor = (pruning: boolean, evidence: Evidence = "clue"): string =>
  pruning
    ? `Select any node to inspect its probability share. Blue branches survive every ${evidence}; red branches stop ` +
      `the instant ${article(evidence)} contradicts them.`
    : "Select any node to inspect its probability share. Thicker branches carry more probability after weighing every " +
      "observation."

export const defaultNote = defaultNoteFor(true, "clue")

export const nodeNote = (node: TreeNode | undefined, evidence: Evidence = "clue", pruning = true): string => {
  if (node === undefined) {
    return defaultNoteFor(pruning, evidence)
  }

  if (node.kind === "root") {
    return `Every possibility starts here. ${paths(node.survivors)} survived all the evidence and ${paths(node.pruned)} ${node.pruned === 1 ? "was" : "were"} ruled out along the way.${hiddenNote(node)}`
  }

  if (node.kind === "pruned") {
    const one = node.pruned === 1
    const factor = node.op.startsWith("prob.factor")

    const why = factor
      ? `“${node.label}” gives ${one ? "this path" : `these ${paths(node.pruned)}`} zero probability`
      : `The ${evidence} “${node.label}” contradicts ${one ? "this path" : `these ${paths(node.pruned)}`}`

    return (
      `${why}, so ${one ? "it stops" : "they stop"} here. ${one ? "It" : "Together they"} held ` +
      `${pct(node.priorMass)} of the prior probability, and now ${one ? "holds" : "hold"} none.`
    )
  }

  const survives =
    node.value === null
      ? ` This path survives every ${evidence}.`
      : ` This path survives every ${evidence} and ends with ${node.value}.`

  const below =
    node.kind === "world"
      ? survives
      : ` Below it, ${paths(node.survivors)} ${node.survivors === 1 ? "survives" : "survive"} and ` +
        `${paths(node.pruned)} ${node.pruned === 1 ? "is" : "are"} ruled out.`

  return `${node.op} chose ${choiceName(node.label)}. Prior ${pct(node.priorMass)} → posterior ${pct(node.postMass)}.${
    below
  }${hiddenNote(node)}`
}

export const nodeHeading = (node?: TreeNode): string => {
  if (node === undefined) {
    return "READING THE TREE"
  }

  return Match.value(node.kind).pipe(
    Match.when("root", () => "START · EVERY POSSIBILITY"),
    Match.when("pruned", () => `ELIMINATED · ${node.label.toUpperCase()}`),
    Match.when("world", () => `SURVIVING PATH · ${choiceName(node.label).toUpperCase()}`),
    Match.when("branch", () => `CHOICE · ${choiceName(node.label).toUpperCase()}`),
    Match.exhaustive
  )
}

export const rowClearance = (placed: readonly PlacedNode[]): ReadonlyMap<number, number> => {
  const rows = new Map<number, PlacedNode[]>()

  for (const item of placed) {
    rows.set(item.y, [...(rows.get(item.y) ?? []), item])
  }

  const clearance = new Map<number, number>()

  for (const row of rows.values()) {
    const sorted = [...row].toSorted((a, b) => a.x - b.x)

    for (const [i, item] of sorted.entries()) {
      const left = i > 0 ? item.x - Arr.getUnsafe(sorted, i - 1).x : Infinity
      const right = i < sorted.length - 1 ? Arr.getUnsafe(sorted, i + 1).x - item.x : Infinity
      clearance.set(item.node.id, Math.min(left, right))
    }
  }

  return clearance
}

export const INLINE_MORE_CLEARANCE = 95

export const STACKED_LABEL_CLEARANCE = 72

export const STACKED = { offset: 7, labelBaseline: 4, badgeBaseline: 12 } as const

export const stackedSide = (x: number, parentX: number | undefined, width: number, room: number): "start" | "end" => {
  if (x + STACKED.offset + width > W - 4) {
    return "end"
  }

  if (x - STACKED.offset - width < LABEL_MIN_X) {
    return "start"
  }

  const facingFits = STACKED.offset + width <= room / 2 - 2

  return facingFits && parentX !== undefined && parentX > x + 0.5 ? "end" : "start"
}

export const PILL_FONT = { wide: 11, mid: 12, narrow: 16 } as const

const PILL_PAD = { x: 4.5, y: 1.5 } as const

const CAP = 0.74

const Pill = (
  h: H,
  options: {
    readonly text: string
    readonly x: number
    readonly baseline: number
    readonly anchor: "start" | "end"
    readonly maxBottom: number
  }
) =>
  (["wide", "mid", "narrow"] as const).map((tier) => {
    const font = PILL_FONT[tier]
    const width = options.text.length * font * ROW_ADVANCE + PILL_PAD.x * 2
    const left = options.anchor === "end" ? options.x - width + PILL_PAD.x : options.x - PILL_PAD.x
    const descends = /[gjpqy,]/u.test(options.text)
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

export const ELIMINATED = "× eliminated"

const hiddenNote = (node: TreeNode): string =>
  node.hiddenCount === 0
    ? ""
    : ` ${count(node.hiddenCount)} smaller branch${node.hiddenCount === 1 ? "" : "es"} below it, holding ` +
      `${pct(node.hiddenPost)} of the posterior, ${node.hiddenCount === 1 ? "is" : "are"} too small to draw.`

export interface NodeGeometry {
  readonly label: string
  readonly isLeaf: boolean
  readonly hidden: boolean
  readonly inline: boolean
  readonly more: string
  readonly stacked: boolean
  readonly anchor: "start" | "end"
  readonly labelX: number
  readonly inward: boolean
  readonly labelY: number
  readonly badgeText: string
  readonly badgeX: number
  readonly abortX: number
  readonly why: string
  readonly whyX: number
  readonly leafX: number
}

const labelPlacement = (
  { node, x, y }: PlacedNode,
  parentX: number | undefined,
  anchor: string,
  stacked: boolean,
  isLeaf: boolean
) => {
  const inward =
    !stacked &&
    !isLeaf &&
    node.kind !== "root" &&
    parentX !== undefined &&
    (anchor === "end" ? parentX < x : parentX > x)

  const gap = inward ? 13 : 8
  const offset = stacked ? STACKED.offset : gap
  const labelX = anchor === "end" ? x - offset : x + offset
  const rise = inward ? 10 : 7
  const baseline = stacked ? STACKED.labelBaseline : rise

  return { inward, labelX, labelY: isLeaf ? y + 18 : y - baseline }
}

export const nodeGeometry = (
  { node, x, y }: PlacedNode,
  byId: ReadonlyMap<number, PlacedNode>,
  clearance: ReadonlyMap<number, number>
): NodeGeometry => {
  const label = node.kind === "root" ? "start" : choiceName(node.label)
  const isLeaf = node.kind === "world" || node.kind === "pruned"
  const hidden = node.hiddenCount > 0
  const inlineMore = ` · +${count(node.hiddenCount)} more`
  const room = clearance.get(node.id) ?? 0

  const inline =
    hidden &&
    (node.kind === "root" ||
      (room >= INLINE_MORE_CLEARANCE && room >= textWidth(label + inlineMore, LABEL_FONT.label) * 2 + 32))

  const more = inline ? inlineMore : ""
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

  const { inward, labelX, labelY } = labelPlacement({ node, x, y }, parentX, anchor, stacked, isLeaf)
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
    readonly nodes: readonly TreeNode[]
    readonly inspected: number | null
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

    if (parent === undefined) {
      return []
    }

    const pruned = node.kind === "pruned"
    const width = pruned ? 1.4 : 1.1 + Math.sqrt(node.postMass) * 5
    const mid = (parent.y + y) / 2
    const marker = node.kind === "world" ? "url(#arrow-live)" : "none"
    const edge = node.postMass > 0 ? "tree-edge-live" : "tree-edge-dead"
    const offset = node.kind === "world" ? 4 : 0

    return [
      h.path
        .class("tree-edge", pruned ? "tree-edge-pruned" : edge)
        .key(`e${node.id}`)
        .attrs({
          d: `M${fixed(parent.x, 1)} ${parent.y}C${fixed(parent.x, 1)} ${mid} ${fixed(x, 1)} ${mid} ${fixed(x, 1)} ${y - (pruned ? 6 : offset)}`,
          "stroke-width": fixed(width, 2),
          "marker-end": pruned ? "url(#arrow-pruned)" : marker,
        }),
    ]
  })

  const stubs = layout.placed.flatMap(({ node, x, y }) => {
    const g = Option.getOrThrow(Option.fromNullishOr(geometry.get(node.id)))

    return g.hidden && !g.isLeaf && !drawnChildren.has(node.id)
      ? [
          h.path
            .class("tree-stub")
            .key(`s${node.id}`)
            .attrs({ d: `M${fixed(x, 1)} ${y + 6}V${y + 30}` }),
        ]
      : []
  })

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
          h.g
            .class("tree-row-labels")
            .attr("aria-hidden", "true")
            .children(layout.rows.map((row) => RowName(h, row))),
          h.g.class("tree-dots").attr("aria-hidden", "true").children(dots),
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
              } = Option.getOrThrow(Option.fromNullishOr(geometry.get(node.id)))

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
                  evidence === "clue" &&
                    node.kind === "world" &&
                    y + 40 < layout.height &&
                    (clearance.get(node.id) ?? 0) >= 58 &&
                    h.svgText
                      .class("tree-share")
                      .attrs({ x: fixed(leafX, 1), y: String(labelY + 16), "text-anchor": "middle" })
                      .children(pct(node.postMass)),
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

const RowName = (h: H, row: { readonly depth: number; readonly op: string; readonly labelY: number }) =>
  h.svgText
    .class("tree-row-label")
    .key(`l${row.depth}`)
    .attrs({ x: String(LANE.from), y: fixed(row.labelY, 1) })
    .children(rowName(row.op))
