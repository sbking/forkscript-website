import { assert, describe, it } from "@effect/vitest"
import { ExpansionNode, PrefixStat, TraceEvent } from "@forkscript-website/forkcheck-core"
import { Schema } from "effect"

import type { TreeCamera } from "#domain/StudioState"
import {
  boundsOf,
  fitCamera,
  forksThrough,
  HEAT_STROKE_BASE,
  HEAT_STROKE_GAIN,
  HEAT_BADGE_HEIGHT,
  HEAT_BADGE_X,
  heatBadgeLines,
  heatBadgeText,
  heatBadgeWidth,
  heatOf,
  heatStrokeWidth,
  isForkEvent,
  playheadKeyOf,
  GAP_X,
  GAP_Y,
  layoutTree,
  MAX_SCALE,
  MIN_READABLE_SCALE,
  MIN_SCALE,
  NARROW_FIT_PADDING,
  NODE_RADIUS,
  nodeGlyph,
  panBy,
  PILL_T,
  WHEEL_STEP_LIMIT,
  WHEEL_ZOOM_RATE,
  wheelZoomFactor,
  projectBounds,
  shortLabel,
  statPill,
  statSummary,
  visibleKeyOf,
  zoomAround,
} from "#domain/TreeLayout"

const decodeNode = Schema.decodeUnknownSync(ExpansionNode)

const node = (
  branchPath: ReadonlyArray<number>,
  kind: ExpansionNode["kind"],
  overrides: Partial<Record<"edgeLabel" | "actor" | "expanded" | "childrenCount", unknown>> = {}
): ExpansionNode => {
  const key = branchPath.join(",")
  return decodeNode({
    key,
    parentKey: branchPath.length === 0 ? null : branchPath.slice(0, -1).join(","),
    branchPath,
    depth: branchPath.length,
    kind,
    edgeLabel: branchPath.length === 0 ? "" : `option-${branchPath.at(-1)}`,
    prompt: "",
    actor: null,
    isTrue: false,
    isFalse: false,
    message: "",
    childrenCount: 0,
    expanded: kind !== "pending",
    ...overrides,
  })
}

/** A root fork with two children: a fork with two leaves, and a failing leaf. */
const tree = (): Record<string, ExpansionNode> => {
  const nodes = [
    node([], "schedule", { childrenCount: 2 }),
    node([0], "choice", { childrenCount: 2, actor: "writer" }),
    node([0, 0], "pass"),
    node([0, 1], "pass"),
    node([1], "fail"),
  ]
  return Object.fromEntries(nodes.map((entry) => [entry.key, entry]))
}

describe("layoutTree", () => {
  it("has no layout without a root", () => {
    assert.isNull(layoutTree({}, new Set()))
  })

  it("puts leaves one gap apart and centers each parent over its children", () => {
    const layout = layoutTree(tree(), new Set())!
    const at = (key: string) => {
      const placed = layout.byKey.get(key)!
      return { x: placed.x, y: placed.y }
    }
    assert.deepStrictEqual(at("0,0"), { x: 0, y: 2 * GAP_Y })
    assert.deepStrictEqual(at("0,1"), { x: GAP_X, y: 2 * GAP_Y })
    assert.deepStrictEqual(at("0"), { x: GAP_X / 2, y: GAP_Y })
    assert.deepStrictEqual(at("1"), { x: 2 * GAP_X, y: GAP_Y })
    assert.deepStrictEqual(at(""), { x: (GAP_X / 2 + 2 * GAP_X) / 2, y: 0 })
    assert.isTrue(layout.byKey.get("")!.root)
    assert.isTrue(layout.byKey.get("1")!.leaf)
  })

  it("draws parents before children, in preorder rows", () => {
    const layout = layoutTree(tree(), new Set())!
    assert.deepStrictEqual(
      layout.nodes.map((placed) => placed.node.key),
      ["", "0", "1", "0,0", "0,1"]
    )
    assert.deepStrictEqual(
      layout.edges.map((edge) => edge.key),
      ["0", "1", "0,0", "0,1"]
    )
  })

  it("places each edge's pill two thirds of the way to the child", () => {
    const layout = layoutTree(tree(), new Set())!
    const parent = layout.byKey.get("")!
    const child = layout.byKey.get("1")!
    const pill = layout.edges.find((edge) => edge.key === "1")!.pill!
    assert.closeTo(pill.x, parent.x + (child.x - parent.x) * PILL_T, 1e-9)
    assert.strictEqual(PILL_T, 0.66)
    assert.strictEqual(pill.text, "option-1")
  })

  it("hides a collapsed subtree and marks the node collapsed", () => {
    const layout = layoutTree(tree(), new Set(["0"]))!
    assert.isFalse(layout.byKey.has("0,0"))
    assert.isTrue(layout.byKey.get("0")!.collapsed)
    assert.deepStrictEqual(
      layout.edges.map((edge) => edge.key),
      ["0", "1"]
    )
  })

  it("treats an unexpanded fork as collapsed", () => {
    const nodes = { "": node([], "schedule", { expanded: false, childrenCount: 3 }) }
    const layout = layoutTree(nodes, new Set())!
    assert.isTrue(layout.byKey.get("")!.collapsed)
    assert.strictEqual(layout.edges.length, 0)
  })
})

describe("labels", () => {
  it("shortens long edge labels to twelve characters", () => {
    assert.strictEqual(shortLabel("short"), "short")
    assert.strictEqual(shortLabel("a-very-long-label"), "a-very-long…")
    assert.strictEqual(shortLabel("a-very-long-label").length, 12)
  })

  it("draws S, ?, A for forks", () => {
    const forks = ["schedule", "choice", "async"] as const
    assert.deepStrictEqual(forks.map(nodeGlyph), ["S", "?", "A"])
  })

  it("offers to explore an unprobed subtree and counts a probed one", () => {
    assert.deepStrictEqual(statPill(undefined), { text: "+ explore", tone: "unprobed" })
    const stat = { pass: 3, fail: 0, pruned: 0, trunc: 0, failPath: null }
    assert.deepStrictEqual(statPill(stat), { text: "+ 3 ✓", tone: "pass" })
    assert.deepStrictEqual(statPill({ ...stat, fail: 2 }), { text: "+ 2✗ 3✓", tone: "fail" })
  })
})

describe("camera", () => {
  const viewport = { width: 440, height: 420 }

  it("fits a small tree centered at no more than 1:1", () => {
    const layout = layoutTree(tree(), new Set())!
    const camera = fitCamera(viewport, layout.bounds, null)
    assert.strictEqual(camera.scale, 1)
    const box = projectBounds(camera, layout.bounds)
    assert.closeTo((box.minX + box.maxX) / 2, viewport.width / 2, 1e-9)
    assert.isAtLeast(box.minY, 24 - 1e-9)
    assert.isAtMost(box.maxY, viewport.height)
  })

  it("never clips a fitted tree that fits at a readable scale", () => {
    const wide = Object.fromEntries(
      [node([], "schedule"), ...Array.from({ length: 6 }, (_, i) => node([i], "pass"))].map((n) => [n.key, n])
    )
    const layout = layoutTree(wide, new Set())!
    const camera = fitCamera(viewport, layout.bounds, null)
    assert.isBelow(camera.scale, 1)
    assert.isAtLeast(camera.scale, MIN_READABLE_SCALE)
    const box = projectBounds(camera, layout.bounds)
    assert.isAtLeast(box.minX, 0)
    assert.isAtMost(box.maxX, viewport.width)
    assert.isAtLeast(box.minY, 0)
    assert.isAtMost(box.maxY, viewport.height)
  })

  it("frames the focus at a readable scale when the whole tree would be too small", () => {
    const huge = Object.fromEntries(
      [node([], "schedule"), ...Array.from({ length: 40 }, (_, i) => node([i], "pass"))].map((n) => [n.key, n])
    )
    const layout = layoutTree(huge, new Set())!
    const focus = layout.byKey.get("20")!
    const camera = fitCamera(viewport, layout.bounds, { x: focus.x, y: focus.y })
    assert.strictEqual(camera.scale, MIN_READABLE_SCALE)
    const box = projectBounds(camera, layout.bounds)
    // Clamped so neither side of the tree leaves a gap inside the padding.
    assert.isAtMost(box.minX, 24 + 1e-9)
    assert.isAtLeast(box.maxX, viewport.width - 24 - 1e-9)
  })

  it("fits the whole tree inside a phone's viewport, below the readable scale if it must", () => {
    const wide = Object.fromEntries(
      [node([], "schedule"), ...Array.from({ length: 13 }, (_, i) => node([i], "pass"))].map((n) => [n.key, n])
    )
    const layout = layoutTree(wide, new Set())!
    const phone = { width: 390, height: 264 }
    const focus = layout.byKey.get("12")!
    const camera = fitCamera(phone, layout.bounds, { x: focus.x, y: focus.y })
    assert.isBelow(camera.scale, MIN_READABLE_SCALE)
    assert.isAtLeast(camera.scale, MIN_SCALE)
    const box = projectBounds(camera, layout.bounds)
    assert.isAtLeast(box.minX, NARROW_FIT_PADDING - 1e-9)
    assert.isAtMost(box.maxX, phone.width - NARROW_FIT_PADDING + 1e-9)
    assert.isAtLeast(box.minY, 0)
    assert.isAtMost(box.maxY, phone.height)
  })

  it("keeps the zoom point fixed and clamps the scale", () => {
    const camera = { x: 10, y: 20, scale: 1 }
    const at = { x: 200, y: 100 }
    const zoomed = zoomAround(camera, 2, at)
    assert.closeTo((at.x - zoomed.x) / zoomed.scale, (at.x - camera.x) / camera.scale, 1e-9)
    assert.closeTo((at.y - zoomed.y) / zoomed.scale, (at.y - camera.y) / camera.scale, 1e-9)
    assert.strictEqual(zoomAround(camera, 100, at).scale, MAX_SCALE)
    assert.strictEqual(zoomAround(camera, 0.001, at).scale, MIN_SCALE)
  })

  it("pans by screen pixels", () => {
    assert.deepStrictEqual(panBy({ x: 1, y: 2, scale: 0.5 }, 10, -4), { x: 11, y: -2, scale: 0.5 })
  })

  it("pads node bounds for labels and the root caption", () => {
    const layout = layoutTree(tree(), new Set())!
    assert.deepStrictEqual(boundsOf(layout.nodes), {
      minX: -48,
      maxX: 2 * GAP_X + 48,
      minY: -38,
      maxY: 2 * GAP_Y + 42,
    })
  })
})

describe("wheel zoom", () => {
  it("zooms in on a wheel up and out on a wheel down, by the same step", () => {
    assert.isAbove(wheelZoomFactor(-100), 1)
    assert.isBelow(wheelZoomFactor(100), 1)
    assert.closeTo(wheelZoomFactor(-100) * wheelZoomFactor(100), 1, 1e-12)
    assert.strictEqual(wheelZoomFactor(0), 1)
  })

  it("caps one event's step, so a fast flick doesn't jump", () => {
    const largest = Math.exp(WHEEL_STEP_LIMIT * WHEEL_ZOOM_RATE)
    assert.closeTo(wheelZoomFactor(-10_000), largest, 1e-12)
    assert.closeTo(wheelZoomFactor(10_000), 1 / largest, 1e-12)
  })

  it.prop(
    "glides: a larger travel never zooms less",
    {
      a: Schema.Finite.check(Schema.isBetween({ minimum: -500, maximum: 500 })),
      b: Schema.Finite.check(Schema.isBetween({ minimum: -500, maximum: 500 })),
    },
    ({ a, b }) => {
      const [low, high] = a <= b ? [a, b] : [b, a]
      assert.isAtLeast(wheelZoomFactor(low), wheelZoomFactor(high))
    }
  )
})

// ---------------------------------------------------------------------------
// Properties over generated trees
// ---------------------------------------------------------------------------

/**
 * A generated tree: `shape` gives each node's child count in breadth-first order (missing entries are leaves), and
 * `collapse` picks nodes, by their index in that order, that the user collapsed.
 */
const TreeShape = {
  shape: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 }))).check(
    Schema.isBetweenLength(0, 16)
  ),
  collapse: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 40 }))).check(
    Schema.isBetweenLength(0, 4)
  ),
}

const grow = (shape: ReadonlyArray<number>, collapse: ReadonlyArray<number>) => {
  const order: Array<ExpansionNode> = []
  const queue: Array<ReadonlyArray<number>> = [[]]
  let index = 0
  for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
    const count = shape[index++] ?? 0
    order.push(node(path, count === 0 ? "pass" : "schedule", { childrenCount: count }))
    for (let child = 0; child < count; child++) queue.push([...path, child])
  }
  const nodes = Object.fromEntries(order.map((entry) => [entry.key, entry]))
  const collapsed = new Set(collapse.map((i) => order[i % order.length]!.key))
  return { nodes, collapsed, order }
}

/** Whether a strict ancestor of `key` is collapsed. */
const underCollapsed = (key: string, collapsed: ReadonlySet<string>): boolean => {
  const path = key === "" ? [] : key.split(",")
  return path.some((_, depth) => collapsed.has(path.slice(0, depth).join(",")))
}

describe("layoutTree properties", () => {
  it.prop(
    "centers each parent over its first and last shown child, one row per depth",
    TreeShape,
    ({ collapse, shape }) => {
      const { collapsed, nodes } = grow(shape, collapse)
      const layout = layoutTree(nodes, collapsed)!
      for (const placed of layout.nodes) assert.strictEqual(placed.y, placed.node.depth * GAP_Y)
      const childXs = (key: string) =>
        layout.nodes.filter((child) => child.node.parentKey === key).map((child) => child.x)
      const parents = layout.nodes.filter((placed) => childXs(placed.node.key).length > 0)
      for (const parent of parents) {
        const xs = childXs(parent.node.key)
        assert.closeTo(parent.x, (Math.min(...xs) + Math.max(...xs)) / 2, 1e-9)
      }
    }
  )

  it.prop("shows exactly the nodes no collapsed ancestor hides", TreeShape, ({ collapse, shape }) => {
    const { collapsed, nodes, order } = grow(shape, collapse)
    const layout = layoutTree(nodes, collapsed)!
    const expected = order
      .filter((entry) => !underCollapsed(entry.key, collapsed))
      .map((entry) => entry.key)
      .sort()
    assert.deepStrictEqual(layout.nodes.map((placed) => placed.node.key).sort(), expected)
    const shownCollapsed = layout.nodes.filter((placed) => collapsed.has(placed.node.key) && !placed.leaf)
    for (const placed of shownCollapsed) assert.isTrue(placed.collapsed, placed.node.key)
  })

  it.prop("draws one edge into every shown node but the root", TreeShape, ({ collapse, shape }) => {
    const { collapsed, nodes } = grow(shape, collapse)
    const layout = layoutTree(nodes, collapsed)!
    const shownChildren = layout.nodes.filter((placed) => !placed.root).map((placed) => placed.node.key)
    assert.deepStrictEqual(layout.edges.map((edge) => edge.key).sort(), shownChildren.sort())
    for (const edge of layout.edges) assert.isTrue(layout.byKey.has(edge.parentKey), edge.key)
  })

  it.prop("keeps leaf slots one gap apart and never overlaps two nodes", TreeShape, ({ collapse, shape }) => {
    const { collapsed, nodes } = grow(shape, collapse)
    const layout = layoutTree(nodes, collapsed)!
    const spots = new Set(layout.nodes.map((placed) => `${placed.x}:${placed.y}`))
    assert.strictEqual(spots.size, layout.nodes.length)
  })
})

describe("camera properties", () => {
  const Coordinate = Schema.Finite.check(Schema.isBetween({ minimum: -2000, maximum: 2000 }))
  const Camera = Schema.Struct({
    x: Coordinate,
    y: Coordinate,
    scale: Schema.Finite.check(Schema.isBetween({ minimum: MIN_SCALE, maximum: MAX_SCALE })),
  })
  const worldAt = (camera: TreeCamera, at: { readonly x: number; readonly y: number }) => ({
    x: (at.x - camera.x) / camera.scale,
    y: (at.y - camera.y) / camera.scale,
  })

  it.prop(
    "keeps the world point under the zoom anchor where it was, clamped or not",
    {
      camera: Camera,
      factor: Schema.Finite.check(Schema.isBetween({ minimum: 0.01, maximum: 100 })),
      x: Coordinate,
      y: Coordinate,
    },
    ({ camera, factor, x, y }) => {
      const zoomed = zoomAround(camera, factor, { x, y })
      assert.isAtLeast(zoomed.scale, MIN_SCALE)
      assert.isAtMost(zoomed.scale, MAX_SCALE)
      const before = worldAt(camera, { x, y })
      const after = worldAt(zoomed, { x, y })
      assert.closeTo(after.x, before.x, 1e-6 * Math.max(1, Math.abs(before.x)))
      assert.closeTo(after.y, before.y, 1e-6 * Math.max(1, Math.abs(before.y)))
    }
  )
})

// ---------------------------------------------------------------------------
// The Find All heatmap and the playhead
// ---------------------------------------------------------------------------

const decodeStat = Schema.decodeUnknownSync(PrefixStat)
const stat = (pass: number, fail: number, pruned = 0, trunc = 0) =>
  decodeStat({ pass, fail, pruned, trunc, failPath: fail > 0 ? [0] : null })

describe("heatOf", () => {
  it("is the share of finished paths that fail, toned hot, warm or cool", () => {
    assert.deepStrictEqual(heatOf(stat(8, 2)), { heat: 0.2, fail: 2, pass: 8, tone: "warm" })
    assert.deepStrictEqual(heatOf(stat(1, 1)), { heat: 0.5, fail: 1, pass: 1, tone: "hot" })
    assert.deepStrictEqual(heatOf(stat(0, 3)), { heat: 1, fail: 3, pass: 0, tone: "hot" })
    assert.deepStrictEqual(heatOf(stat(5, 0)), { heat: 0, fail: 0, pass: 5, tone: "cool" })
  })

  it("has no heat where no path finished, or nothing was searched", () => {
    assert.isNull(heatOf(undefined))
    assert.isNull(heatOf(stat(0, 0, 4)))
    assert.isNull(heatOf(stat(0, 0, 0, 2)))
  })

  it("strokes hotter edges heavier, from the base width to base plus gain", () => {
    assert.strictEqual(heatStrokeWidth(heatOf(stat(5, 0))!), HEAT_STROKE_BASE)
    assert.strictEqual(heatStrokeWidth(heatOf(stat(0, 5))!), HEAT_STROKE_BASE + HEAT_STROKE_GAIN)
    assert.strictEqual(heatStrokeWidth(heatOf(stat(8, 2))!), 1.8)
  })

  it("labels a fork with its failing and passing counts", () => {
    assert.strictEqual(heatBadgeText(heatOf(stat(8, 2))!), "2✗ · 8✓")
    assert.strictEqual(heatBadgeText(heatOf(stat(12_400, 1_500))!), "1.5k✗ · 12k✓")
    assert.deepStrictEqual(heatBadgeLines(heatOf(stat(8, 2))!), ["2✗", "8✓"])
    assert.deepStrictEqual(heatBadgeLines(heatOf(stat(12_400, 1_500))!), ["1.5k✗", "12k✓"])
    assert.strictEqual(statSummary(heatOf(stat(8, 2))!), "2 failing, 8 passing")
  })

  it("fits its badge beside the node, clear of its rings and of the next node in the row", () => {
    // The widest counts a badge shows, such as 999k, still end before the next node's own focus ring.
    const widest = heatBadgeWidth(heatBadgeLines(heatOf(stat(999_000, 999_000))!))
    assert.isAbove(HEAT_BADGE_X, NODE_RADIUS + 9)
    assert.isBelow(HEAT_BADGE_X + widest, GAP_X - NODE_RADIUS - 8)
    // Two lines stand no taller than the node with its playhead ring.
    assert.isAtMost(HEAT_BADGE_HEIGHT, 2 * (NODE_RADIUS + 9))
  })

  it("widens the tree's bounds to take in a badge on its rightmost node", () => {
    const layout = layoutTree(tree(), new Set())!
    const plain = boundsOf(layout.nodes)
    const rightmost = layout.nodes.reduce((right, placed) => (placed.x > right.x ? placed : right))
    const badged = boundsOf(layout.nodes, (placed) => (placed === rightmost ? 40 : 0))
    assert.strictEqual(badged.maxX, rightmost.x + HEAT_BADGE_X + 40 + 6)
    assert.isAbove(badged.maxX, plain.maxX)
    assert.deepStrictEqual({ ...badged, maxX: plain.maxX }, plain)
  })
})

describe("visibleKeyOf", () => {
  it("is the node itself when drawn, else its deepest drawn ancestor", () => {
    const layout = layoutTree(tree(), new Set(["0"]))!
    assert.strictEqual(visibleKeyOf(layout, "1"), "1")
    assert.strictEqual(visibleKeyOf(layout, "0,1"), "0")
    assert.strictEqual(visibleKeyOf(layout, "0,1,4,2"), "0")
    assert.strictEqual(visibleKeyOf(layout, "7"), "")
    assert.isNull(visibleKeyOf(null, "0"))
  })
})

const decodeEvent = Schema.decodeUnknownSync(TraceEvent)
/** The cache race's trace, as its kinds go: two scheduler picks around the reader's steps, then two more. */
const raceTrace = [
  { kind: "schedule", actor: "reader", actorId: 0, index: 0, readyActors: ["reader", "writer"] },
  { kind: "step", actor: "reader", event: "cache miss" },
  { kind: "step", actor: "reader", event: "loaded v1" },
  { kind: "schedule", actor: "writer", actorId: 1, index: 0, readyActors: ["writer", "reader"] },
  { kind: "choice", label: "crash?", index: 1, value: "true", optionsCount: 2 },
  { kind: "step", actor: "writer", event: "updated DB" },
  { kind: "async", schedule: [1, 0], value: '"v2"' },
  { kind: "assert", message: "Cache poisoned" },
].map((event) => decodeEvent(event))

describe("the playhead", () => {
  it("counts scheduler picks, choices and async schedules as forks, and nothing else", () => {
    assert.deepStrictEqual(raceTrace.map(isForkEvent), [true, false, false, true, true, false, true, false])
  })

  it("counts the forks passed by each event, that event included", () => {
    assert.deepStrictEqual(
      raceTrace.map((_, step) => forksThrough(raceTrace, step)),
      [1, 1, 1, 2, 3, 3, 4, 4]
    )
    assert.strictEqual(forksThrough(raceTrace, -1), 0)
    assert.strictEqual(forksThrough(raceTrace, 100), 4)
  })

  it("walks down the branch path one decision per fork", () => {
    const path = [0, 0, 1, 1]
    assert.deepStrictEqual(
      raceTrace.map((_, step) => playheadKeyOf(raceTrace, path, step)),
      ["0", "0", "0", "0,0", "0,0,1", "0,0,1", "0,0,1,1", "0,0,1,1"]
    )
    // A trace that forks more often than its path records stops at the path's leaf; an empty one at the root.
    assert.strictEqual(playheadKeyOf(raceTrace, [0, 0], 7), "0,0")
    assert.strictEqual(playheadKeyOf([], [], 0), "")
  })
})
