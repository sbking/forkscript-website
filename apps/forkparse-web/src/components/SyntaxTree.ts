/**
 * The constituency plate: one reading's tree as a ruled SVG drawing. Leaves sit on one baseline under their tokens,
 * each phrase centred over its children with square brackets. A node the reading doesn't share with every other
 * reading is drawn in cobalt (it is where the readings diverge), a node a `choose()` made carries its fork, and in
 * compare mode a dashed arc shows where another reading attaches the same phrase.
 */
import { posTone, type Reading, type TreeNode } from "#domain/Parse"

import type { H } from "./Plate.ts"

export interface PlacedNode {
  readonly key: string
  readonly node: TreeNode
  readonly x: number
  readonly y: number
  readonly depth: number
  readonly parent: string | null
}

export interface TreeLayout {
  readonly width: number
  readonly height: number
  readonly leafY: number
  readonly placed: ReadonlyArray<PlacedNode>
}

/** A child as a production names it: a token (`T:`) or a rule (`R:`), so a terminal `'A'` is never the rule `A`. */
export const childKey = (child: TreeNode): string => `${child.children.length === 0 ? "T" : "R"}:${child.label}`

/**
 * A node's identity across readings: its label, its span, and its production (each child, token or rule, and where it
 * starts). Two readings that both have a VP over the same words but attach a PP inside it differently have different
 * VPs, and so do two readings whose `S` covers the same token through different rules (`S -> A | B`, `A -> x`,
 * `B -> x`) or through a token and a rule of the same name (`S -> 'A' | A`, `A -> 'A'`).
 */
export const nodeKey = (node: TreeNode): string =>
  `${node.label}:${node.start}:${node.end}${
    node.children.length === 0 ? "" : `/${node.children.map((c) => `${childKey(c)}@${c.start}`).join(",")}`
  }`

const depthOf = (node: TreeNode): number =>
  node.children.length === 0 ? 0 : 1 + Math.max(...node.children.map(depthOf))

/** The width a token's pill takes. */
export const pillWidth = (token: string): number => Math.max(42, token.length * 8.6 + 18)

/** The gap between two tokens' pills. */
export const COLUMN_GAP = 10

/** Each token's column centre, left to right, with the drawing's width. Long words take wider columns. */
export const columnsOf = (
  tokens: ReadonlyArray<string>
): { readonly centres: ReadonlyArray<number>; readonly width: number } => {
  const natural = tokens.reduce((sum, token) => sum + pillWidth(token) + COLUMN_GAP, 0)
  const width = Math.max(420, natural + 24)
  let x = (width - natural) / 2
  const centres = tokens.map((token) => {
    const w = pillWidth(token) + COLUMN_GAP
    const centre = x + w / 2
    x += w
    return centre
  })
  return { centres, width }
}

/** Sentences up to this many tokens scale to fit any screen; longer ones scroll on a phone rather than shrink. */
export const FIT_TOKENS = 7

/**
 * The narrowest the drawing gets before it scrolls: 0 for a sentence of up to `FIT_TOKENS` tokens (the default
 * telescope sentence fits a phone whole), otherwise a width that keeps a long sentence's words readable.
 */
export const minWidthOf = (tokens: ReadonlyArray<string>): number =>
  tokens.length <= FIT_TOKENS ? 0 : Math.round(Math.min(columnsOf(tokens).width, 340 + tokens.length * 22))

/**
 * Places every node: leaves by token index on the bottom row, phrases by depth from the top, each centred over its
 * first and last child. Rows shrink as the tree deepens (a unary chain E → T → F included), so a 42-way sentence or a
 * layered grammar still fits above the fold.
 */
export const layoutTree = (tree: TreeNode, tokens: ReadonlyArray<string>, compact = false): TreeLayout => {
  const { centres, width } = columnsOf(tokens)
  const depth = depthOf(tree)
  // A compact tree (Plate 02, which stacks its reading matrix under the tree) takes shorter rows and less headroom.
  const row = Math.max(34, Math.min(compact ? 42 : 50, 300 / Math.max(1, depth)))
  const top = compact ? 20 : 24
  const leafY = top + Math.max(1, depth) * row + 18
  const placed: Array<PlacedNode> = []
  const keys = new Map<string, number>()
  const unique = (node: TreeNode) => {
    // Unary chains (E → T → F) repeat a span: number the repeats so each node keeps its own key.
    const base = nodeKey(node)
    const seen = keys.get(base) ?? 0
    keys.set(base, seen + 1)
    return seen === 0 ? base : `${base}#${seen}`
  }
  const place = (node: TreeNode, level: number, parent: string | null): number => {
    const key = unique(node)
    const index = placed.length
    placed.push({ key, node, x: 0, y: 0, depth: level, parent })
    let x: number
    if (node.children.length === 0) {
      x = centres[node.start] ?? width / 2
    } else {
      const xs = node.children.map((child) => place(child, level + 1, key))
      x = (xs[0]! + xs[xs.length - 1]!) / 2
    }
    const y = node.children.length === 0 ? leafY : top + level * row
    placed[index] = { key, node, x, y, depth: level, parent }
    return x
  }
  place(tree, 0, null)
  return { width, height: leafY + 20, leafY, placed }
}

/** The keys of nodes every reading has: the structure all the parses agree on. */
export const sharedKeys = (readings: ReadonlyArray<Reading>): ReadonlySet<string> => {
  const sets = readings.map((reading) => {
    const keys = new Set<string>()
    const visit = (node: TreeNode) => {
      keys.add(nodeKey(node))
      node.children.forEach(visit)
    }
    visit(reading.tree)
    return keys
  })
  const [first, ...rest] = sets
  if (first === undefined) return new Set()
  return new Set([...first].filter((key) => rest.every((set) => set.has(key))))
}

/** Where `other` attaches a PP that `reading` attaches elsewhere: one arc per moved phrase. */
export interface CompareArc {
  readonly phrase: string
  readonly from: { readonly x: number; readonly y: number }
  readonly to: { readonly x: number; readonly y: number }
}

/**
 * What changes from `reading` to `other`: any word's part of speech (`posChanged`), and whether a prepositional phrase
 * present in both readings attaches to a different host (`reattached`).
 */
export const compareChange = (
  reading: Reading,
  other: Reading
): { readonly posChanged: boolean; readonly reattached: boolean } => {
  const posChanged =
    reading.tags.length !== other.tags.length || reading.tags.some((tag, index) => tag !== other.tags[index])
  const same = (a: Reading["attachments"][number], b: Reading["attachments"][number]) =>
    a.host === b.host && a.hostStart === b.hostStart && a.hostEnd === b.hostEnd
  const reattached = reading.attachments.some((mine) => {
    const theirs = other.attachments.find((attachment) => attachment.start === mine.start)
    return theirs !== undefined && !same(mine, theirs)
  })
  return { posChanged, reattached }
}

/**
 * The Compare key's sentence when no arc can be drawn (the next reading's host isn't in this tree, or no shared phrase
 * moves), naming what does change: `next` is the next reading's 1-based number.
 */
export const compareNote = (reading: Reading, other: Reading, next: number): string => {
  const { posChanged, reattached } = compareChange(reading, other)
  return posChanged && reattached
    ? `Reading ${next} changes parts of speech and reattaches the phrase onto a new clause structure`
    : posChanged
      ? `Reading ${next} changes parts of speech (no shared phrase moves between trees)`
      : `Reading ${next} restructures the phrase without a shared target node to arc`
}

export const compareArcs = (layout: TreeLayout, reading: Reading, other: Reading): ReadonlyArray<CompareArc> => {
  const arcs: Array<CompareArc> = []
  for (const mine of reading.attachments) {
    const theirs = other.attachments.find((attachment) => attachment.start === mine.start)
    if (theirs === undefined || (theirs.hostStart === mine.hostStart && theirs.hostEnd === mine.hostEnd)) continue
    const pp = layout.placed.find((item) => item.node.label === "PP" && item.node.start === mine.start)
    const host =
      layout.placed.find(
        (item) =>
          item.node.label === theirs.host && item.node.start === theirs.hostStart && item.node.end === theirs.hostEnd
      ) ?? layout.placed.find((item) => item.node.label === theirs.host && item.node.start === theirs.hostStart)
    if (pp === undefined || host === undefined) continue
    arcs.push({ phrase: mine.phrase, from: { x: pp.x, y: pp.y }, to: { x: host.x, y: host.y } })
  }
  return arcs
}

const LABEL = 15
const fmt = (n: number) => String(Math.round(n * 10) / 10)

/** The `choose()` badge's size, and the room it keeps from a stem on either side. */
export const BADGE = { width: 56, height: 17, clearance: 6 }

/** A vertical stretch of an edge, for keeping badges off the stems. */
export interface Stem {
  readonly x: number
  readonly y1: number
  readonly y2: number
}

/**
 * Where a bracket's horizontal bar sits: between the parent's label and the highest child's top, so it never inverts
 * or crosses a child's label however deep the tree.
 */
export const barYOf = (parentY: number, childTops: ReadonlyArray<number>): number => {
  const low = parentY + 8
  const high = Math.min(...childTops) - 4
  return high <= low ? (low + high) / 2 : low + Math.min(14, (high - low) * 0.4)
}

/** Where a child's edge ends: above a leaf's tag, or at a phrase's label. */
const childTopOf = (layout: TreeLayout, child: PlacedNode) =>
  child.node.children.length === 0 ? layout.leafY - 34 : child.y - LABEL

/** Each phrase's edges: a unary phrase's one slanted line, or a bracket (stem, bar, a drop to each child). */
export interface Bracket {
  readonly parent: PlacedNode
  readonly kids: ReadonlyArray<PlacedNode>
  /** The bracket's bar, or `null` for a unary phrase's one line. */
  readonly barY: number | null
}

export const bracketsOf = (layout: TreeLayout): ReadonlyArray<Bracket> =>
  layout.placed
    .filter((item) => item.node.children.length > 0)
    .map((parent) => {
      const kids = layout.placed.filter((item) => item.parent === parent.key)
      return {
        parent,
        kids,
        barY:
          kids.length === 1
            ? null
            : barYOf(
                parent.y,
                kids.map((kid) => childTopOf(layout, kid))
              ),
      }
    })

/**
 * The vertical stretches of every edge: a unary line at its midpoint, and each bracket's drop from its label to its bar
 * and from the bar to each child.
 */
export const stemsOf = (layout: TreeLayout, brackets: ReadonlyArray<Bracket>): ReadonlyArray<Stem> =>
  brackets.flatMap(({ barY, kids, parent }) =>
    barY === null
      ? [{ x: (parent.x + kids[0]!.x) / 2, y1: parent.y + 6, y2: childTopOf(layout, kids[0]!) }]
      : [
          { x: parent.x, y1: parent.y + 6, y2: barY },
          ...kids.map((kid) => ({ x: kid.x, y1: barY, y2: childTopOf(layout, kid) })),
        ]
  )

/** A `choose()` badge's box in the drawing's units. */
export interface BadgeBox {
  readonly key: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** A phrase label's pill width. */
const labelWidth = (node: TreeNode) => node.label.length * 10 + 16

/**
 * Where each divergent fork's `choose()` badge goes: beside its label, on the side with fewer stems to cross or graze
 * (right on a tie), inside the drawing, and never left of a root that carries a value.
 */
export const forkBadges = (
  layout: TreeLayout,
  stems: ReadonlyArray<Stem>,
  shared: ReadonlySet<string>,
  rootNote: boolean
): ReadonlyArray<BadgeBox> => {
  const crossings = (x1: number, x2: number, y: number) =>
    stems.filter(
      (stem) =>
        stem.x >= x1 - BADGE.clearance &&
        stem.x <= x2 + BADGE.clearance &&
        stem.y1 < y + 4 &&
        stem.y2 > y - BADGE.height
    ).length
  return layout.placed.flatMap((item) => {
    const { node } = item
    if (node.children.length === 0 || node.fork === null || shared.has(nodeKey(node))) return []
    const width = labelWidth(node)
    const rightX = item.x + width / 2 + 5
    const leftX = item.x - width / 2 - 5 - BADGE.width
    const rightFits = rightX + BADGE.width <= layout.width
    const leftFits = leftX >= 0 && !(item.parent === null && rootNote)
    const x =
      !leftFits ||
      (rightFits && crossings(rightX, rightX + BADGE.width, item.y) <= crossings(leftX, leftX + BADGE.width, item.y))
        ? rightX
        : leftX
    return [{ key: item.key, x, y: item.y - LABEL + 1, width: BADGE.width, height: BADGE.height }]
  })
}

export interface SyntaxTreeOptions {
  readonly reading: Reading
  readonly tokens: ReadonlyArray<string>
  readonly shared: ReadonlySet<string>
  /** Another reading to compare against, or `null`. */
  readonly compare: Reading | null
  /** The root's value, such as `⇒ 13`, drawn as a pill left of the root. */
  readonly rootNote: string | null
  readonly title: string
  /** Shorter rows, for a plate that stacks more under its tree. */
  readonly compact?: boolean
}

export const SyntaxTree = (h: H, options: SyntaxTreeOptions) => {
  const layout = layoutTree(options.reading.tree, options.tokens, options.compact === true)
  const divergent = (item: PlacedNode) => !options.shared.has(nodeKey(item.node))
  const arcs = options.compare === null ? [] : compareArcs(layout, options.reading, options.compare)
  const brackets = bracketsOf(layout)
  const badges = new Map(
    forkBadges(layout, stemsOf(layout, brackets), options.shared, options.rootNote !== null).map((box) => [
      box.key,
      box,
    ])
  )
  const edges = brackets.map(({ barY, kids, parent }) => {
    const tone = divergent(parent) ? "edge is-divergent" : "edge"
    if (barY === null) {
      const child = kids[0]!
      return h.g.class(tone).children(
        h.line.attrs({
          x1: fmt(parent.x),
          y1: fmt(parent.y + 6),
          x2: fmt(child.x),
          y2: fmt(childTopOf(layout, child)),
        })
      )
    }
    const xs = kids.map((kid) => kid.x)
    return h.g.class(tone).children(
      h.line.attrs({ x1: fmt(parent.x), y1: fmt(parent.y + 6), x2: fmt(parent.x), y2: fmt(barY) }),
      h.line.attrs({ x1: fmt(Math.min(...xs)), y1: fmt(barY), x2: fmt(Math.max(...xs)), y2: fmt(barY) }),
      kids.map((kid) =>
        h.line.attrs({ x1: fmt(kid.x), y1: fmt(barY), x2: fmt(kid.x), y2: fmt(childTopOf(layout, kid)) })
      )
    )
  })
  const nodes = layout.placed.map((item) => {
    const { node } = item
    if (node.children.length === 0) {
      const pill = pillWidth(node.word ?? "")
      const lexical = node.fork !== null
      const shifted = lexical && divergent(item)
      const tone = shifted ? posTone(node.label) : null
      const leafAttrs =
        tone === null
          ? { "data-node": item.key, "data-word": node.word ?? "" }
          : { "data-node": item.key, "data-word": node.word ?? "", "data-pos": tone }

      return h.g
        .class("leaf", lexical && "is-lexical", shifted && "is-shifted")
        .attrs(leafAttrs)
        .children(
          h.svgText
            .class("leaf-tag")
            .attrs({ x: fmt(item.x), y: fmt(layout.leafY - 22), "text-anchor": "middle" })
            .children(node.label),
          h.rect.class("leaf-pill").attrs({
            x: fmt(item.x - pill / 2),
            y: fmt(layout.leafY - 14),
            width: fmt(pill),
            height: "28",
            rx: "2",
          }),
          h.svgText
            .class("leaf-word")
            .attrs({ x: fmt(item.x), y: fmt(layout.leafY + 5), "text-anchor": "middle" })
            .children(node.word ?? "")
        )
    }
    const hot = divergent(item)
    const badge = badges.get(item.key)
    const fork = badge !== undefined
    const width = labelWidth(node)
    const root = item.parent === null && options.rootNote !== null
    const badgeX = badge?.x ?? 0
    const note = options.rootNote ?? ""
    const noteWidth = note.length * 9.6 + 16
    // Left of the root; right of it (and of its badge) when the left would leave the drawing.
    const leftNote = item.x - width / 2 - 12 - noteWidth
    const noteX = leftNote >= 0 ? leftNote : (fork ? badgeX + BADGE.width : item.x + width / 2) + 10
    return h.g
      .class("phrase", hot && "is-divergent", fork && "is-fork")
      .attrs({
        "data-node": item.key,
        "data-fork": node.fork ?? "",
      })
      .children(
        fork &&
          h.rect.class("fork-pill").attrs({
            x: fmt(item.x - width / 2),
            y: fmt(item.y - LABEL - 2),
            width: fmt(width),
            height: "22",
            rx: "2",
          }),
        h.svgText
          .class("phrase-label")
          .attrs({ x: fmt(item.x), y: fmt(item.y), "text-anchor": "middle" })
          .children(node.label),
        fork &&
          h.g.class("fork-badge").children(
            h.rect.class("fork-halo").attrs({
              x: fmt(badgeX),
              y: fmt(badge!.y),
              width: String(BADGE.width),
              height: String(BADGE.height),
              rx: "8.5",
            }),
            h.svgText
              .class("fork-note")
              .attrs({ x: fmt(badgeX + BADGE.width / 2), y: fmt(item.y - 2), "text-anchor": "middle" })
              .children("choose()")
          ),
        root &&
          h.g.class("root-note").children(
            h.rect.class("root-pill").attrs({
              x: fmt(noteX),
              y: fmt(item.y - LABEL - 2),
              width: fmt(noteWidth),
              height: "22",
              rx: "11",
            }),
            h.svgText
              .class("root-value")
              .attrs({ x: fmt(noteX + noteWidth / 2), y: fmt(item.y), "text-anchor": "middle" })
              .children(note)
          )
      )
  })
  const arrows = arcs.map((arc, index) => {
    const lift = 40 + index * 14
    const midX = (arc.from.x + arc.to.x) / 2
    const path = `M ${fmt(arc.from.x)} ${fmt(arc.from.y - LABEL - 4)} Q ${fmt(midX)} ${fmt(
      Math.min(arc.from.y, arc.to.y) - lift
    )} ${fmt(arc.to.x)} ${fmt(arc.to.y - LABEL - 4)}`
    return h.g
      .class("compare-arc")
      .attr("data-phrase", arc.phrase)
      .children(
        h.path.attrs({ d: path }),
        h.circle.attrs({ cx: fmt(arc.to.x), cy: fmt(arc.to.y - LABEL - 4), r: "3.5" })
      )
  })
  return h.svg
    .class("syntax-tree")
    .attrs({
      id: "syntax-tree",
      viewBox: `0 0 ${fmt(layout.width)} ${fmt(layout.height)}`,
      role: "img",
      "aria-label": options.title,
      // Never drawn larger than life: a short expression stays at its own size, a long sentence scrolls on a phone.
      style:
        minWidthOf(options.tokens) === 0
          ? `max-width: ${Math.round(layout.width)}px`
          : `max-width: ${Math.round(layout.width)}px; min-width: ${minWidthOf(options.tokens)}px`,
    })
    .children(
      h.g.class("edges").children(edges),
      h.g.class("arcs").children(arrows),
      h.g.class("nodes").children(nodes)
    )
}
