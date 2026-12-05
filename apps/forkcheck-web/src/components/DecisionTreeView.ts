import { Mount, UiSchema, UiStruct } from "@effect/ui"
import { ToggleGroup, Toolbar, Tooltip, TooltipProvider } from "@effect/ui-kit"
import { Html } from "@effect/ui/html"
import type { PrefixStats, SpineData } from "@forkscript-website/forkcheck-core"
import { Effect, Queue, Schema, Stream } from "effect"

/**
 * The decision tree tab. `Tree` mode draws the explored tree top-down in SVG: `S` scheduler forks in blue, `?`
 * choices in amber, `A` async schedules in purple, `✓` and `✗` leaves, short pills on the edges, and a `+ N ✓` /
 * `+ N ✗` / `+ explore` badge on every collapsed subtree that fetches it when clicked. `Timeline` mode lists the
 * selected path's forks with every sibling branch as a chip.
 *
 * With Find All on, the tree is a failure heatmap: each edge is stroked by its subtree's failure heat
 * (`fail / (fail + pass)`), red where most paths fail, amber where some do, green where none do, heavier the hotter it
 * runs, and each open branch node carries a `2✗ · 8✓` badge. The playhead, the node the selected trace event has
 * reached, walks down the tree as playback steps: a glowing trail along the path so far and a ring on the node.
 *
 * A component: it owns its camera, its measured viewport and which tool tip is open, so panning and zooming
 * re-render the tree and nothing else. The studio owns the exploration (what is fetched, collapsed, selected and
 * probed) and hears node picks and tool requests as events. The camera belongs to one run: a run with another
 * fingerprint is fitted afresh. The studio keeps this component alive across tab switches, so the camera survives
 * them, and the `PanZoomTree` mount stops while the tab is hidden.
 */
import { EXPLAIN_TREE } from "#domain/ExplainContent"
import {
  type Exploration,
  Exploration as ExplorationSchema,
  ancestorsOfKey,
  failureAriaLabelOf,
  failureLabelOf,
  failureOriginOf,
  keyOfPath,
  laneColorOf,
  laneToneOf,
  TreeCamera,
  TreeMode,
} from "#domain/StudioState"
import {
  BADGE_HEIGHT,
  badgeWidth,
  boundsOf,
  BUTTON_ZOOM,
  cameraOf,
  cameraTransform,
  DEFAULT_VIEWPORT,
  FAIL_ICON_PATH,
  HEAT_BADGE_HEIGHT,
  HEAT_BADGE_LINE,
  HEAT_BADGE_X,
  type Heat,
  heatBadgeLines,
  heatBadgeText,
  heatBadgeWidth,
  heatOf,
  heatStrokeWidth,
  layoutTree,
  NARROW_VIEWPORT,
  NODE_RADIUS,
  nodeGlyph,
  panBy,
  PASS_ICON_PATH,
  PILL_HEIGHT,
  type PlacedEdge,
  type PlacedNode,
  type Point,
  statPill,
  statSummary,
  type TreeLayout,
  type Viewport,
  visibleKeyOf,
  wheelZoomFactor,
  zoomAround,
  zoomOnto,
} from "#domain/TreeLayout"

import { ExplainPopover } from "./Explain.ts"
import { StatBadges } from "./StatBadges.ts"

export type TreeGesture =
  | { readonly _tag: "Resized"; readonly width: number; readonly height: number }
  | { readonly _tag: "Wheeled"; readonly factor: number; readonly x: number; readonly y: number }
  | { readonly _tag: "Dragged"; readonly dx: number; readonly dy: number }

/** Line-mode wheels (Firefox with a mouse) report lines; count each as a 16px text line. */
const WHEEL_LINE_PX = 16

/**
 * Reports the tree viewport's size as it changes, wheel zooms around the pointer, and drags that start on the
 * background (a press on a node is the node's). A drag in progress when the element unmounts is ended with it.
 */
export const PanZoomTree = Mount.makeStream("PanZoomTree", {}, (node: HTMLElement) =>
  Stream.callback<TreeGesture>(
    Effect.fnUntraced(function* (queue) {
      let endDrag: (() => void) | undefined
      // The viewport's real size: a phone's is narrower than any default. A hidden viewport (the tree tab behind
      // another view on a phone) measures nothing, and the observer reports its size once it shows.
      const measure = () => {
        const width = Math.floor(node.clientWidth)
        const height = Math.floor(node.clientHeight)
        if (width <= 0 || height <= 0) return
        Queue.offerUnsafe(queue, { _tag: "Resized", width, height })
      }
      const onWheel = (event: WheelEvent) => {
        event.preventDefault()
        const rect = node.getBoundingClientRect()
        const deltaY = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * WHEEL_LINE_PX : event.deltaY
        Queue.offerUnsafe(queue, {
          _tag: "Wheeled",
          factor: wheelZoomFactor(deltaY),
          x: event.clientX - rect.left,
          y: event.clientY - rect.top,
        })
      }
      const onPointerDown = (event: PointerEvent) => {
        if (event.target instanceof Element && event.target.closest(".stree-node") !== null) return
        endDrag?.()
        let lastX = event.clientX
        let lastY = event.clientY
        node.setPointerCapture(event.pointerId)
        node.classList.add("is-panning")
        const onMove = (moved: PointerEvent) => {
          const dx = moved.clientX - lastX
          const dy = moved.clientY - lastY
          if (dx === 0 && dy === 0) return
          lastX = moved.clientX
          lastY = moved.clientY
          Queue.offerUnsafe(queue, { _tag: "Dragged", dx, dy })
        }
        const onStop = () => {
          endDrag = undefined
          node.classList.remove("is-panning")
          node.removeEventListener("pointermove", onMove)
          node.removeEventListener("pointerup", onStop)
          node.removeEventListener("pointercancel", onStop)
        }
        endDrag = onStop
        node.addEventListener("pointermove", onMove)
        node.addEventListener("pointerup", onStop)
        node.addEventListener("pointercancel", onStop)
      }
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const observer = new ResizeObserver(measure)
          observer.observe(node)
          node.addEventListener("wheel", onWheel, { passive: false })
          node.addEventListener("pointerdown", onPointerDown)
          measure()
          return observer
        }),
        (observer) =>
          Effect.sync(() => {
            endDrag?.()
            observer.disconnect()
            node.removeEventListener("wheel", onWheel)
            node.removeEventListener("pointerdown", onPointerDown)
          })
      )
    })
  )
)

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

export const DecisionTreeViewProps = Schema.Struct({
  mode: TreeMode,
  /** Shown instead of the tree: why the check failed, or that it is still running. */
  emptyMessage: Schema.NullOr(Schema.String),
  /**
   * The model source the run checked: a failing leaf says what raised its failure from the line it was recorded on,
   * as the swimlane's failure banner does.
   */
  source: Schema.String,
  exploration: ExplorationSchema,
  actors: Schema.Array(Schema.String),
  /** The counterexamples' leaves, whose paths are drawn red: the first one, or every one a Find All search kept. */
  failingKeys: Schema.Array(Schema.String),
  /** Whether edges and branch nodes show the Find All failure heatmap. */
  heatmap: Schema.Boolean,
  /** The node the selected trace event has reached, whose path glows; `null` without a trace. */
  playhead: Schema.NullOr(Schema.String),
  totalBranches: Schema.Int,
  /**
   * How many branches the run's search covered before it stopped at its first counterexample (or its budget), when it
   * did: the tree drawn then is a map fetched on its own, which can show more than the search reached. `null` when
   * the search covered every path it could.
   */
  stoppedAfter: Schema.NullOr(Schema.Int),
  probing: Schema.Boolean,
  /** Whether trace playback is running, and whether the trace has more than one event to play. */
  playing: Schema.Boolean,
  canPlay: Schema.Boolean,
  /**
   * Whether the tree is drawn as the run opened it, nothing expanded or collapsed: with the camera still fitted, a
   * phone's toolbar then leaves out Reset, which would change nothing, so the rest keep comfortable touch targets.
   */
  opening: Schema.optionalKey(Schema.Boolean),
})
export type DecisionTreeViewProps = typeof DecisionTreeViewProps.Type

/** The camera after the user panned or zoomed, and the run it belongs to. */
export const PlacedCamera = Schema.Struct({ fingerprint: Schema.String, camera: TreeCamera })
export type PlacedCamera = typeof PlacedCamera.Type

/** The tree's tool tips: one shows at a time. */
export const TreeTip = Schema.Literals(["zoom-out", "fit", "zoom-in", "reset", "probe"])
export type TreeTip = typeof TreeTip.Type

export const DecisionTreeViewModel = Schema.Struct({
  viewport: Schema.Struct({ width: Schema.Finite, height: Schema.Finite }),
  camera: Schema.NullOr(PlacedCamera),
  tip: Schema.NullOr(TreeTip),
  explainOpen: Schema.Boolean,
})
export type DecisionTreeViewModel = typeof DecisionTreeViewModel.Type

export const DecisionTreeViewMessage = UiSchema.TaggedEnum({
  ResizedViewport: { width: Schema.Finite, height: Schema.Finite },
  WheeledViewport: { factor: Schema.Finite, x: Schema.Finite, y: Schema.Finite },
  DraggedViewport: { dx: Schema.Finite, dy: Schema.Finite },
  ClickedZoomIn: {},
  ClickedZoomOut: {},
  ClickedFit: {},
  ClickedReset: {},
  ClickedProbe: {},
  ClickedPlay: {},
  /** A click on a node, or Enter or Space on a focused one. */
  RequestedNode: { key: Schema.String },
  DoubleClickedNode: { key: Schema.String },
  ToggledModeGroup: { value: Schema.Array(Schema.String) },
  /** A click on a timeline fork's head, or Enter or Space on it. */
  RequestedTimelineFork: { key: Schema.String },
  ClickedTimelineBranch: { key: Schema.String },
  ClickedOpenLeaf: { key: Schema.String },
  RequestedOpenTip: { tip: TreeTip },
  RequestedCloseTip: { tip: TreeTip },
  RequestedOpenExplain: {},
  RequestedCloseExplain: {},
})
export type DecisionTreeViewMessage = typeof DecisionTreeViewMessage.Type

/** What the tree asks of the studio, which owns the exploration. */
export const DecisionTreeViewEvents = UiSchema.TaggedEnum({
  PickedNode: { key: Schema.String },
  /** A double click: a leaf opens in the swimlane, a fork collapses or expands. */
  ActivatedNode: { key: Schema.String },
  PickedMode: { mode: TreeMode },
  RequestedProbe: {},
  /** Play or pause the trace: the tree's playhead walks down the path as it plays. */
  RequestedTogglePlay: {},
  /** The tree's own camera is fitted again; the studio resets what was expanded. */
  RequestedReset: {},
  PickedFork: { key: Schema.String },
  PickedBranch: { key: Schema.String },
  /** The timeline's leaf card: opens that leaf in the swimlane, at its path's end, whichever fork is selected. */
  RequestedOpenLeaf: { key: Schema.String },
})
export type DecisionTreeViewEvents = typeof DecisionTreeViewEvents.Type

const DecisionTreeViewDef = Html.component({
  name: "DecisionTreeView",
  props: DecisionTreeViewProps,
  model: DecisionTreeViewModel,
  message: DecisionTreeViewMessage,
  events: DecisionTreeViewEvents,
  // The viewport is a measurement and the tip a hover: neither is worth restoring. The camera is.
  restore: (model) => UiStruct.evolve(model, { viewport: DEFAULT_VIEWPORT, tip: null, explainOpen: false }),
})

// ---------------------------------------------------------------------------
// Geometry from props and Model
// ---------------------------------------------------------------------------

/** A branch count as the captions read it: `1 branch`, `2 branches`. */
export const branchCount = (count: number): string => `${count} ${count === 1 ? "branch" : "branches"}`

/** The tree's layout, recomputed only when the nodes or the collapsed set change, not on every pan frame. */
const layoutOf = (() => {
  let last:
    | {
        readonly nodes: Exploration["nodes"]
        readonly collapsed: Exploration["collapsed"]
        readonly layout: TreeLayout | null
      }
    | undefined
  return (exploration: Exploration): TreeLayout | null => {
    if (last !== undefined && last.nodes === exploration.nodes && last.collapsed === exploration.collapsed) {
      return last.layout
    }
    const layout = layoutTree(exploration.nodes, new Set(exploration.collapsed))
    last = { nodes: exploration.nodes, collapsed: exploration.collapsed, layout }
    return layout
  }
})()

/** The user's camera for the shown run, or `null` when it's still fitted. */
const userCamera = (model: DecisionTreeViewModel, exploration: Exploration): TreeCamera | null =>
  model.camera !== null && model.camera.fingerprint === exploration.fingerprint ? model.camera.camera : null

/** The heat of a drawn node's badge: an open fork's, with the heatmap on and finished paths below it. */
const badgeHeatOf = (props: DecisionTreeViewProps, placed: PlacedNode): Heat | null =>
  !props.heatmap || placed.leaf || placed.collapsed ? null : heatOf(props.exploration.prefixStats[placed.node.key])

/**
 * The node the playhead is drawn on: the node the selected trace event reached, or its deepest drawn ancestor while
 * it sits inside a collapsed subtree.
 */
export const shownPlayhead = (props: DecisionTreeViewProps, layout: TreeLayout | null): string | null =>
  props.playhead === null ? null : visibleKeyOf(layout, props.playhead)

/**
 * The camera the tree is drawn with: the user's once they panned or zoomed, else one fitted to the tree and its heat
 * badges, around the playhead while there is one (so a tree too big to show whole follows playback), else around the
 * selected node.
 */
export const shownCamera = (model: DecisionTreeViewModel, props: DecisionTreeViewProps): TreeCamera => {
  const exploration = props.exploration
  const user = userCamera(model, exploration)
  if (user !== null) return user
  const layout = layoutOf(exploration)
  const bounds =
    layout === null || !props.heatmap
      ? undefined
      : boundsOf(layout.nodes, (placed) => {
          const heat = badgeHeatOf(props, placed)
          return heat === null ? 0 : heatBadgeWidth(heatBadgeLines(heat))
        })
  const focus = shownPlayhead(props, layout) ?? exploration.selectedKey
  return cameraOf(null, layout, model.viewport, focus, bounds)
}

const anyUpdate = DecisionTreeViewDef.update(($) => $.model)
type Up = Parameters<typeof anyUpdate>[0]

const moveCamera = ($: Up, move: (camera: TreeCamera) => TreeCamera) =>
  $.evolve({
    camera: {
      fingerprint: $.props.exploration.fingerprint,
      camera: move(shownCamera($.model, $.props)),
    },
  })

const centerOf = (viewport: Viewport) => ({ x: viewport.width / 2, y: viewport.height / 2 })

/** How far down the viewport a zoom from a phone's overview places the selected node's edge. */
const SELECTION_ZOOM_Y = 0.56

/**
 * Where a zoom onto the selection centers, in tree coordinates: midway along the edge into the selected node (or its
 * deepest drawn ancestor), so the node and that edge's label both land in view; the node itself when it is the root.
 */
export const selectionFocusOf = (layout: TreeLayout | null, selectedKey: string): Point | null => {
  const key = visibleKeyOf(layout, selectedKey)
  const node = key === null ? undefined : layout?.byKey.get(key)
  if (node === undefined) return null
  const parentKey = node.node.parentKey
  const parent = parentKey === null ? undefined : layout?.byKey.get(parentKey)
  return parent === undefined ? { x: node.x, y: node.y } : { x: (node.x + parent.x) / 2, y: (node.y + parent.y) / 2 }
}

const isTreeMode = Schema.is(TreeMode)

// ---------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------

interface Marks {
  readonly failing: ReadonlySet<string>
  readonly active: ReadonlySet<string>
  /** The playhead's path, the root included, and the playhead itself. */
  readonly trail: ReadonlySet<string>
  readonly playhead: string | null
  /** Each node's failure heat, when the heatmap is on. */
  readonly heat: (key: string) => Heat | null
}

/** Every key on the paths to `keys`, the root included. */
const pathsTo = (keys: ReadonlyArray<string>): ReadonlySet<string> => {
  const all = new Set<string>()
  for (const key of keys) for (const ancestor of ancestorsOfKey(key)) all.add(ancestor)
  return all
}

const EdgeView = <M>(
  h: Html.H<M>,
  edge: PlacedEdge,
  marks: Marks,
  actors: ReadonlyArray<string>,
  child: PlacedNode | undefined
) => {
  const isTrue = child?.node.isTrue ?? false
  const isFalse = child?.node.isFalse ?? false
  const onFail = marks.failing.has(edge.key) && marks.failing.has(edge.parentKey)
  const onActive = !onFail && marks.active.has(edge.key) && marks.active.has(edge.parentKey)
  const tone = onFail ? "is-fail" : onActive ? "is-active" : child?.node.kind === "pass" ? "is-pass" : undefined
  const heat = marks.heat(edge.key)
  const onTrail = marks.trail.has(edge.key) && marks.trail.has(edge.parentKey)
  return {
    path: h.path
      .key(edge.key)
      .class("stree-edge", tone, heat !== null && "has-heat", heat !== null && `heat-${heat.tone}`)
      .attrs({ d: edge.d, "data-edge": edge.key, "data-heat": heat === null ? undefined : heat.heat.toFixed(2) })
      .style(heat === null ? {} : { "--heat-w": String(heatStrokeWidth(heat)) }),
    trail: onTrail ? h.path.key(edge.key).class("stree-trail").attr("d", edge.d) : null,
    pill:
      edge.pill === null
        ? null
        : h.g
            .key(edge.key)
            .class(
              "stree-pill",
              onFail ? "is-fail" : onActive && "is-active",
              isTrue ? "is-true" : isFalse && "is-false"
            )
            .children(
              h.rect.class("stree-pill-bg").attrs({
                x: String(edge.pill.x - edge.pill.width / 2),
                y: String(edge.pill.y - PILL_HEIGHT / 2),
                width: String(edge.pill.width),
                height: String(PILL_HEIGHT),
                rx: "4",
              }),
              edge.pill.actor === null
                ? h.svgText
                    .class("stree-pill-text")
                    .attrs({ x: String(edge.pill.x), y: String(edge.pill.y + 3.2), "text-anchor": "middle" })
                    .children(edge.pill.text)
                : [
                    h.circle.attrs({
                      cx: String(edge.pill.x - edge.pill.width / 2 + 8),
                      cy: String(edge.pill.y),
                      r: "2.8",
                      fill: laneColorOf(actors, edge.pill.actor),
                    }),
                    h.svgText
                      .class("stree-pill-text")
                      .attrs({ x: String(edge.pill.x - edge.pill.width / 2 + 14), y: String(edge.pill.y + 3.2) })
                      .children(edge.pill.text),
                  ]
            ),
  }
}

const NodeView = DecisionTreeViewDef.fragment((h, placed: PlacedNode, marks: Marks) => {
  const { node } = placed
  const exploration = h.props.exploration
  const selected = node.key === exploration.selectedKey
  const onFail = marks.failing.has(node.key)
  const onActive = marks.active.has(node.key)
  const playhead = marks.playhead === node.key
  const heat = placed.leaf || placed.collapsed ? null : marks.heat(node.key)
  const heatLines = heat === null ? null : heatBadgeLines(heat)
  const heatWidth = heatLines === null ? 0 : heatBadgeWidth(heatLines)
  const stat = exploration.prefixStats[node.key]
  const pill = statPill(stat)
  const label = node.prompt || node.edgeLabel || node.message || "start"
  const hint = placed.collapsed
    ? "click to expand this subtree"
    : placed.leaf
      ? "double-click to open in the swimlane"
      : "double-click to collapse"
  // What the badges show, said: the heat of an open fork, the hidden outcomes of a collapsed one.
  const counts =
    heat !== null
      ? `, ${statSummary(heat)}`
      : placed.collapsed
        ? stat === undefined
          ? ", not explored yet"
          : `, hidden subtree: ${statSummary(stat)}`
        : ""
  const badgeTop = selected ? NODE_RADIUS + 9 : NODE_RADIUS + 6
  const width = badgeWidth(pill.text)
  return h.g
    .key(node.key)
    .class(
      "stree-node",
      `kind-${node.kind}`,
      placed.root && "is-root",
      onFail ? "is-fail" : onActive && "is-active",
      selected && "is-selected",
      placed.collapsed && "is-collapsed",
      playhead && "is-playhead"
    )
    .attrs({
      transform: `translate(${placed.x} ${placed.y})`,
      tabindex: "0",
      role: "button",
      "data-key": node.key,
      "aria-current": playhead ? "step" : undefined,
      "aria-label": `${node.kind}: ${label}${counts} (${hint})`,
    })
    .on("click", DecisionTreeViewMessage.RequestedNode({ key: node.key }))
    .on("dblclick", DecisionTreeViewMessage.DoubleClickedNode({ key: node.key }))
    .on(
      "keydown",
      ({ key }) =>
        key === "Enter" || key === " " ? DecisionTreeViewMessage.RequestedNode({ key: node.key }) : undefined,
      { preventDefault: true }
    )
    .children(
      h.circle.class("node-focus").attr("r", String(NODE_RADIUS + 8)),
      playhead && h.circle.class("node-playhead").attr("r", String(NODE_RADIUS + 9)),
      selected && h.circle.class("node-ring").attr("r", String(NODE_RADIUS + 5)),
      h.circle.class("stree-dot").attr("r", String(NODE_RADIUS)),
      node.kind === "pass"
        ? h.path.class("tree-icon", "tree-icon-pass").attr("d", PASS_ICON_PATH)
        : node.kind === "fail"
          ? h.path.class("tree-icon", "tree-icon-fail").attr("d", FAIL_ICON_PATH)
          : h.svgText
              .class("stree-glyph")
              .attrs({ "text-anchor": "middle", dy: "0.36em" })
              .children(nodeGlyph(node.kind)),
      // Just "start": the root's counts are the heat badge's beside it, and a first-counterexample search's partial
      // tally would contradict the fuller map drawn under it.
      placed.root &&
        h.svgText
          .class("stree-root-label")
          .attrs({ y: String(-NODE_RADIUS - 7), "text-anchor": "middle" })
          .children("start"),
      // Beside the node, failing over passing: clear of its rings, of the edges that enter above and leave below it,
      // and of the next node in the row, `GAP_X` away (see `heatBadgeWidth`).
      heat !== null &&
        heatLines !== null &&
        h.g
          .class("heat-badge", `heat-${heat.tone}`)
          .attrs({ "data-heat-text": heatBadgeText(heat), "aria-hidden": "true" })
          .children(
            h.rect.class("heat-badge-bg").attrs({
              x: String(HEAT_BADGE_X),
              y: String(-HEAT_BADGE_HEIGHT / 2),
              width: String(heatWidth),
              height: String(HEAT_BADGE_HEIGHT),
              rx: "4",
            }),
            heatLines.map((line, index) =>
              h.svgText
                .key(String(index))
                .class("heat-badge-text", index === 0 ? "heat-badge-fail" : "heat-badge-pass")
                .attrs({
                  x: String(HEAT_BADGE_X + heatWidth / 2),
                  y: String(-HEAT_BADGE_HEIGHT / 2 + 1 + HEAT_BADGE_LINE * index + 8.4),
                  "text-anchor": "middle",
                })
                .children(line)
            )
          ),
      placed.collapsed && [
        h.rect.class("sib-badge-bg", `tone-${pill.tone}`).attrs({
          x: String(-width / 2),
          y: String(badgeTop),
          width: String(width),
          height: String(BADGE_HEIGHT),
          rx: "4",
        }),
        h.svgText
          .class("sib-badge-text", `tone-${pill.tone}`)
          .attrs({ y: String(badgeTop + 11), "text-anchor": "middle" })
          .children(pill.text),
      ]
    )
})

/**
 * Below this camera scale, in a phone-narrow viewport (`NARROW_VIEWPORT`), an edge's 9.5px label shrinks to a few
 * unreadable pixels and its pills collide: a wide tree fitted into a phone's width reads as a topology map of colored
 * nodes and the trace's path, and its labels return once the user zooms in. A wider viewport always keeps its labels:
 * a desktop fit can sit below this scale, and there the labels still read and don't collide.
 */
export const PILL_MIN_SCALE = 0.58

/** The scale one tap of + reaches from a phone's overview: edge labels read at once, never after several taps. */
export const READABLE_ZOOM_SCALE = 0.85

/** Whether a phone-narrow viewport draws the tree at `scale` as a topology overview, its labels left out. */
const isOverview = (viewport: Viewport, scale: number): boolean =>
  viewport.width <= NARROW_VIEWPORT && scale < PILL_MIN_SCALE

const TreeSvg = DecisionTreeViewDef.fragment((h, model: DecisionTreeViewModel, layout: TreeLayout, marks: Marks) => {
  const edges = layout.edges.map((edge) => EdgeView(h, edge, marks, h.props.actors, layout.byKey.get(edge.key)))
  const camera = shownCamera(model, h.props)
  const overview = isOverview(model.viewport, camera.scale)
  // The overview leaves out the edge labels and the root's "start", which would shrink to specks.
  return h.svg
    .class("stree-svg", overview && "is-overview")
    .attrs({
      width: "100%",
      height: "100%",
      viewBox: `0 0 ${model.viewport.width} ${model.viewport.height}`,
      role: "group",
      "aria-label": "Interactive decision tree",
    })
    .children(
      h.g
        .class("stree-world")
        .attr("transform", cameraTransform(camera))
        .children(
          // Paint order: edges, then the playhead trail, then label pills and nodes, so the trail
          // always passes behind the pills rather than over them.
          h.g.class("stree-edges").children(edges.map((edge) => edge.path)),
          h.g.class("stree-trails").children(edges.map((edge) => edge.trail)),
          h.g.class("stree-labels", overview && "is-overview").children(edges.map((edge) => edge.pill)),
          h.g.class("stree-nodes").children(layout.nodes.map((placed) => NodeView(h, placed, marks)))
        )
    )
})

const PassIcon = <M>(h: Html.H<M>) =>
  h.svg.attrs({ viewBox: "0 0 16 16", "aria-hidden": "true" }).children(
    h.path.attrs({
      d: "M3.5 8.4 6.6 11.4 12.6 4.8",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    })
  )

const FailIcon = <M>(h: Html.H<M>) =>
  h.svg.attrs({ viewBox: "0 0 16 16", "aria-hidden": "true" }).children(
    h.path.attrs({
      d: "M4.5 4.5 11.5 11.5M11.5 4.5 4.5 11.5",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
    })
  )

const AutoSteps = <M>(
  h: Html.H<M>,
  key: string,
  steps: SpineData["terminal"]["stepsBefore"],
  actors: ReadonlyArray<string>
) =>
  steps.length > 0 &&
  h.div
    .key(`steps-${key}`)
    .class("spine-row", "spine-row-auto")
    .children(
      h.div.class("spine-rail").children(h.span.class("rail-tick")),
      h.div.class("auto-strip").children(
        steps.map((step, index) =>
          h.div
            .key(String(index))
            .class("auto-step")
            .children(
              h.span.class("auto-actor", laneToneOf(actors, step.actor)).children(h.i.class("lane-dot"), step.actor),
              h.span.class("auto-ev").children(step.event)
            )
        )
      )
    )

/** Enter and Space on a focused element that acts as a button. */
const activates = ({ key }: { readonly key: string }) => key === "Enter" || key === " "

/**
 * The selected path, fork by fork. The card of the node the playhead has reached (the fork the trace decides next, or
 * the leaf) is marked as the current step, so it follows scrubbing and playback as the tree's ring does.
 */
const Timeline = DecisionTreeViewDef.fragment((h, spine: SpineData, prefixStats: PrefixStats) => {
  const actors = h.props.actors
  const terminal = spine.terminal
  const leafTone = terminal.kind === "fail" ? "is-fail" : terminal.kind === "pass" ? "is-pass" : "is-warn"
  const leafKey = keyOfPath(terminal.branchPath)
  const selectedKey = h.props.exploration.selectedKey
  const playhead = h.props.playhead
  const pickFork = (key: string) => DecisionTreeViewMessage.RequestedTimelineFork({ key })
  // A failing leaf is an assertion only when the model's `m.assert` raised it: its trace ends on the failure.
  const last = spine.trace[spine.trace.length - 1]
  const failed = failureLabelOf(
    last?.kind === "assert" ? failureOriginOf(last, spine.trace[spine.trace.length - 2], h.props.source) : "invariant"
  )
  const forks = spine.spine.map((fork, index) => {
    const key = keyOfPath(fork.prefixBefore)
    const dot = fork.kind === "choice" ? "?" : fork.kind === "async" ? "A" : "S"
    const dotClass = fork.kind === "choice" ? "dot-choice" : fork.kind === "async" ? "dot-async" : "dot-sched"
    const tag = fork.kind === "choice" ? "CHOICE" : fork.kind === "async" ? "ASYNC" : "SCHED"
    return [
      AutoSteps(h, key, fork.stepsBefore, actors),
      h.div
        .key(`fork-${key}`)
        .class("spine-row", "spine-row-fork", selectedKey === key && "is-selected", playhead === key && "is-playhead")
        .attrs({ "data-tl-key": key, "aria-current": playhead === key ? "step" : undefined })
        .children(
          h.div
            .class("spine-rail")
            .attr("aria-hidden", "true")
            .on("click", pickFork(key))
            .children(h.span.class("rail-dot", dotClass).children(dot)),
          h.div.class("spine-card", "fork-card").children(
            // The head selects the fork; the chips below choose a branch, so neither click reaches the other.
            h.div
              .class("card-head")
              .attrs({
                role: "button",
                tabindex: "0",
                "aria-pressed": selectedKey === key ? "true" : "false",
                "aria-label": `Select fork ${index + 1}: ${fork.prompt}`,
              })
              .on("click", pickFork(key))
              .on("keydown", (event) => (activates(event) ? pickFork(key) : undefined), { preventDefault: true })
              .children(
                h.span.class("kind-pill", fork.kind === "choice" ? "tag-amber" : "tag-blue").children(tag),
                h.span.class("fork-prompt").children(fork.prompt),
                h.span.class("depth-tag").children(`d${index + 1}`)
              ),
            h.div.class("branch-chips").children(
              fork.options.slice(0, 8).map((option) => {
                const chosen = option.index === fork.chosenIndex
                const optionKey = keyOfPath([...fork.prefixBefore, option.index])
                return h.button
                  .key(optionKey)
                  .class(
                    "branch-chip",
                    chosen ? `is-chosen ${leafTone}` : "is-sibling",
                    option.isTrue && "is-true",
                    option.actor !== null && laneToneOf(actors, option.actor)
                  )
                  .attrs({ type: "button", "data-tl-opt": optionKey })
                  .on("click", DecisionTreeViewMessage.ClickedTimelineBranch({ key: optionKey }))
                  .children(
                    option.actor !== null
                      ? h.i.class("lane-dot")
                      : h.span.class("chip-mark").children(chosen ? "▸" : "↱"),
                    h.span.class("chip-label").children(option.label),
                    h.span.class("chip-stat").children(StatBadges(h, prefixStats[optionKey], true))
                  )
              })
            )
          )
        ),
    ]
  })
  return h.div.class("spine-list", leafTone).children(
    ...forks,
    AutoSteps(h, leafKey, terminal.stepsBefore, actors),
    h.div
      .key(`leaf-${leafKey}`)
      .class(
        "spine-row",
        "spine-row-leaf",
        leafTone,
        selectedKey === leafKey && "is-selected",
        playhead === leafKey && "is-playhead"
      )
      .attrs({ "data-tl-key": leafKey, "aria-current": playhead === leafKey ? "step" : undefined })
      .children(
        h.div
          .class("spine-rail")
          .attr("aria-hidden", "true")
          .on("click", pickFork(leafKey))
          .children(
            h.span
              .class("rail-dot", "dot-leaf", leafTone)
              .children(terminal.kind === "pass" ? PassIcon(h) : terminal.kind === "fail" ? FailIcon(h) : "…")
          ),
        h.div.class("spine-card", "leaf-card", leafTone).children(
          h.div.class("card-head").children(
            h.span
              .class("leaf-title", leafTone)
              .children(
                terminal.kind === "pass"
                  ? "PASSED BRANCH"
                  : terminal.kind === "fail"
                    ? failed.title
                    : terminal.kind.toUpperCase()
              ),
            h.button
              .class("leaf-open-btn")
              .attrs({ id: "tl-open-swim", type: "button" })
              .on("click", DecisionTreeViewMessage.ClickedOpenLeaf({ key: leafKey }))
              .children("Open in Swimlane →")
          ),
          h.div
            .class("leaf-msg")
            .attrs({
              role: "button",
              tabindex: "0",
              "aria-pressed": selectedKey === leafKey ? "true" : "false",
              "aria-label": terminal.kind === "fail" ? failureAriaLabelOf(failed.label, terminal.message) : undefined,
            })
            .on("click", pickFork(leafKey))
            .on("keydown", (event) => (activates(event) ? pickFork(leafKey) : undefined), { preventDefault: true })
            .children(terminal.message)
        )
      )
  )
})

interface Tool {
  readonly tip: TreeTip
  readonly id: string
  readonly label: string
  readonly name: string
  readonly message: DecisionTreeViewMessage
}

const Tools = DecisionTreeViewDef.fragment((h, model: DecisionTreeViewModel, tree: boolean, probe: boolean) => {
  const probing = h.props.probing
  // On a phone, a tree still as it opened, its camera fitted, has nothing to reset: Reset steps aside until it does.
  const resettable = !(
    model.viewport.width <= NARROW_VIEWPORT &&
    h.props.opening === true &&
    userCamera(model, h.props.exploration) === null
  )
  const tools: ReadonlyArray<Tool> = [
    ...(tree
      ? ([
          {
            tip: "zoom-out",
            id: "btn-zoom-out",
            label: "−",
            name: "Zoom out",
            message: DecisionTreeViewMessage.ClickedZoomOut(),
          },
          {
            tip: "fit",
            id: "btn-fit",
            label: "Fit",
            name: "Fit tree to viewport",
            message: DecisionTreeViewMessage.ClickedFit(),
          },
          {
            tip: "zoom-in",
            id: "btn-zoom-in",
            label: "+",
            name: "Zoom in",
            message: DecisionTreeViewMessage.ClickedZoomIn(),
          },
          ...(resettable
            ? ([
                {
                  tip: "reset",
                  id: "btn-tree-reset",
                  label: "Reset",
                  name: "Reset expanded branches",
                  message: DecisionTreeViewMessage.ClickedReset(),
                },
              ] satisfies ReadonlyArray<Tool>)
            : []),
        ] satisfies ReadonlyArray<Tool>)
      : []),
    ...(probe
      ? ([
          {
            tip: "probe",
            id: "btn-probe-cur",
            label: probing ? "Probing…" : "Probe subtree",
            name: "Run a bounded 400-branch search rooted at the selected node",
            message: DecisionTreeViewMessage.ClickedProbe(),
          },
        ] satisfies ReadonlyArray<Tool>)
      : []),
  ]
  return TooltipProvider(h, {
    props: {},
    view: () =>
      Toolbar(h, {
        props: { items: tools.map((tool) => ({ value: tool.tip, disabled: tool.tip === "probe" && probing })) },
        view: (toolbar) =>
          toolbar.root(h.div.class("tree-tools").attr("aria-label", "Decision tree tools")).children(
            tools.map((tool) =>
              Tooltip(h, {
                key: tool.tip,
                props: { open: model.tip === tool.tip, side: "bottom", sideOffset: 6, delay: 400 },
                onEmit: {
                  RequestedOpen: () => DecisionTreeViewMessage.RequestedOpenTip({ tip: tool.tip }),
                  RequestedClose: () => DecisionTreeViewMessage.RequestedCloseTip({ tip: tool.tip }),
                },
                view: (tooltip) =>
                  h.span.class("tip-anchor").children(
                    tooltip
                      .trigger(
                        toolbar.button({
                          element: h.button.class("exp-btn").attrs({ id: tool.id, "aria-label": tool.name }),
                          value: tool.tip,
                        })
                      )
                      .on("click", tool.message)
                      .children(tool.label),
                    tooltip
                      .positioner(h.div.class("tip-positioner").attr("data-rhythm-ignore", "true"))
                      .children(tooltip.popup(h.div.class("tip")).children(tool.name))
                  ),
              })
            )
          ),
      }),
  })
})

/**
 * Play / Pause in the tree's own bar: the studio's playback bar shows only over the swimlane, so the tree keeps two
 * bars, and its playhead still walks down the path as the trace plays.
 */
const PlayButton = <M>(h: Html.H<M>, playing: boolean, canPlay: boolean, message: M) =>
  h.button
    .class("play-btn", "play-btn-compact")
    .attrs({
      id: "play",
      type: "button",
      "aria-pressed": playing ? "true" : "false",
      "aria-label": playing ? "Pause playback" : "Play the trace step by step",
    })
    .disabled(!canPlay)
    .on("click", message)
    .children(
      h.span
        .class("play-glyph")
        .attr("aria-hidden", "true")
        .children(playing ? "⏸" : "▶"),
      playing ? "Pause" : "Play"
    )

/**
 * One legend entry: the node's glyph inside a small circle in the node's colors, as the tree draws it, then its name.
 * The glyph is the circle's `data-glyph`, drawn by the stylesheet, so the entry reads as its name alone.
 */
const legendNode = <M>(h: Html.H<M>, kind: string, glyph: string, label: string) =>
  h.span.class("lg").children(h.i.class("lg-node", kind).attrs({ "data-glyph": glyph, "aria-hidden": "true" }), label)

const treeModes = ["tree", "timeline"] as const

export const DecisionTreeView = DecisionTreeViewDef.make({
  init: () => ({ viewport: DEFAULT_VIEWPORT, camera: null, tip: null, explainOpen: false }),
  update: {
    ResizedViewport: ($, { height, width }) =>
      width > 0 && height > 0 ? $.evolve({ viewport: { width, height } }) : $.model,
    WheeledViewport: ($, { factor, x, y }) => moveCamera($, (camera) => zoomAround(camera, factor, { x, y })),
    DraggedViewport: ($, { dx, dy }) => moveCamera($, (camera) => panBy(camera, dx, dy)),
    // From a phone's overview, one tap reaches a scale whose labels read, framed on the selected node and the edge
    // into it rather than on the viewport's center, which a wide tree's selected leaf seldom sits near.
    ClickedZoomIn: ($) =>
      moveCamera($, (camera) => {
        const viewport = $.model.viewport
        if (!isOverview(viewport, camera.scale)) return zoomAround(camera, BUTTON_ZOOM, centerOf(viewport))
        const scale = Math.max(READABLE_ZOOM_SCALE, camera.scale * BUTTON_ZOOM)
        const focus = selectionFocusOf(layoutOf($.props.exploration), $.props.exploration.selectedKey)
        return focus === null
          ? zoomAround(camera, scale / camera.scale, centerOf(viewport))
          : zoomOnto(scale, focus, { x: viewport.width / 2, y: viewport.height * SELECTION_ZOOM_Y })
      }),
    ClickedZoomOut: ($) => moveCamera($, (camera) => zoomAround(camera, 1 / BUTTON_ZOOM, centerOf($.model.viewport))),
    ClickedFit: ($) => $.evolve({ camera: null }),
    ClickedReset: ($) => $.evolve({ camera: null }).emit(DecisionTreeViewEvents.RequestedReset()),
    ClickedProbe: ($) => ($.props.probing ? $.model : $.emit(DecisionTreeViewEvents.RequestedProbe())),
    ClickedPlay: ($) => ($.props.canPlay ? $.emit(DecisionTreeViewEvents.RequestedTogglePlay()) : $.model),
    RequestedNode: ($, { key }) => $.emit(DecisionTreeViewEvents.PickedNode({ key })),
    DoubleClickedNode: ($, { key }) => $.emit(DecisionTreeViewEvents.ActivatedNode({ key })),
    ToggledModeGroup: ($, { value }) => {
      const mode = value[0]
      return mode === undefined || !isTreeMode(mode) || mode === $.props.mode
        ? $.model
        : $.emit(DecisionTreeViewEvents.PickedMode({ mode }))
    },
    RequestedTimelineFork: ($, { key }) => $.emit(DecisionTreeViewEvents.PickedFork({ key })),
    ClickedTimelineBranch: ($, { key }) => $.emit(DecisionTreeViewEvents.PickedBranch({ key })),
    ClickedOpenLeaf: ($, { key }) => $.emit(DecisionTreeViewEvents.RequestedOpenLeaf({ key })),
    RequestedOpenTip: ($, { tip }) => $.evolve({ tip }),
    RequestedCloseTip: ($, { tip }) => ($.model.tip === tip ? $.evolve({ tip: null }) : $.model),
    RequestedOpenExplain: ($) => $.evolve({ explainOpen: true, tip: null }),
    RequestedCloseExplain: ($) => $.evolve({ explainOpen: false }),
  },
  view: (h, model) => {
    const props = h.props
    const exploration = props.exploration
    const tree = props.mode === "tree"
    const layout = tree ? layoutOf(exploration) : null
    const activeLeaf =
      exploration.spine === null ? exploration.selectedKey : keyOfPath(exploration.spine.terminal.branchPath)
    // Under a collapsed subtree the ring stands on the deepest node drawn, so it never disappears mid-playback.
    const playhead = shownPlayhead(props, layout)
    const marks: Marks = {
      failing: pathsTo(props.failingKeys),
      active: ancestorsOfKey(activeLeaf),
      trail: playhead === null ? new Set() : ancestorsOfKey(playhead),
      playhead,
      heat: (key) => (props.heatmap ? heatOf(exploration.prefixStats[key]) : null),
    }
    // A phone has no wheel to zoom with: its caption says what a tap does instead. "click + to expand" only while a
    // collapsed node has a + to click. When the search stopped at its first counterexample, the drawn tree is a map
    // fetched on its own and can hold more leaves than the search reached: the caption says so, never pairing the
    // search's branch count with a fuller drawing. A phone's shorter caption leads with "Map preview" for the same reason.
    const expandable = layout?.nodes.some((placed) => placed.collapsed) ?? false
    // The kinds of node drawn: the tree's, or the timeline's forks.
    const forkKinds = new Set<string>(
      layout !== null
        ? layout.nodes.map((placed) => placed.node.kind)
        : (exploration.spine?.spine.map((fork) => fork.kind) ?? [])
    )
    const shownNodes = layout?.nodes.length ?? 0
    const stopped = props.heatmap ? null : props.stoppedAfter
    const caption = tree
      ? [
          h.span
            .class("caption-wide")
            .children(
              stopped === null
                ? `${shownNodes} nodes shown (${branchCount(props.totalBranches)}) · ${
                    expandable ? "click + to expand · scroll to zoom · drag to pan" : "scroll to zoom · drag to pan"
                  }`
                : `${shownNodes} nodes shown · map preview (initial search stopped after ${branchCount(stopped)})${
                    expandable ? " · click + to expand" : ""
                  }`
            ),
          h.span
            .class("caption-narrow")
            .children(
              stopped === null
                ? isOverview(model.viewport, shownCamera(model, props).scale)
                  ? `${shownNodes} nodes · tap + to zoom · tap node to inspect`
                  : `${shownNodes} nodes · tap a node to inspect`
                : isOverview(model.viewport, shownCamera(model, props).scale)
                  ? `Map preview (${shownNodes} nodes) · tap + to zoom`
                  : `Map preview (${shownNodes} nodes) · tap a node to inspect`
            ),
        ]
      : `active path [${activeLeaf}] · ${branchCount(props.totalBranches)}`
    // Probe subtree only while there is something left to count: a collapsed or unfetched subtree, or a leaf the
    // budget cut off. A tree drawn whole down to its pass, fail and pruned leaves has nothing more to probe.
    const whole = layoutOf(exploration)
    const probeable =
      whole === null ||
      whole.nodes.some(
        (placed) => placed.collapsed || placed.node.kind === "truncated" || placed.node.kind === "pending"
      )
    const canvas =
      props.emptyMessage !== null
        ? h.div.class("empty-msg").children(props.emptyMessage)
        : [
            h.div
              .class("spine-bar")
              .attrs({ "data-rhythm-surface": "chrome", "data-rhythm-label": "tree-bar" })
              .children(
                ToggleGroup(h, {
                  props: { value: [props.mode], items: treeModes.map((value) => ({ value })) },
                  onEmit: ({ value }) => DecisionTreeViewMessage.ToggledModeGroup({ value }),
                  view: (toggleGroup) =>
                    toggleGroup.root(h.div.class("seg", "seg-xs").attr("aria-label", "View mode")).children(
                      treeModes.map((mode) =>
                        toggleGroup
                          .item({ element: h.button.key(mode).attr("data-tree-mode", mode), value: mode })
                          // On a phone, under the Tree | Trace | Code switch, the modes read Graph | Steps.
                          .children(
                            h.span.class("mode-wide").children(mode === "tree" ? "Tree" : "Timeline"),
                            h.span.class("mode-narrow").children(mode === "tree" ? "Graph" : "Steps")
                          )
                      )
                    ),
                }),
                // After the view modes, so they keep their column; the tools stay at the right.
                PlayButton(h, props.playing, props.canPlay, DecisionTreeViewMessage.ClickedPlay()),
                Tools(h, model, tree, probeable),
                ExplainPopover(h, {
                  key: "explain-tree",
                  id: "explain-tree",
                  open: model.explainOpen,
                  ariaLabel: "Explain the decision tree and symbols",
                  content: EXPLAIN_TREE,
                  side: "bottom",
                  align: "end",
                  onOpen: DecisionTreeViewMessage.RequestedOpenExplain(),
                  onClose: DecisionTreeViewMessage.RequestedCloseExplain(),
                })
              ),
            tree
              ? h.div
                  .key("tree")
                  .class("stree-viewport")
                  .attrs({ id: "tree-viewport", "data-rhythm-ignore": "true" })
                  .onMount(
                    PanZoomTree().pipe(
                      Mount.map((gesture): DecisionTreeViewMessage => {
                        switch (gesture._tag) {
                          case "Resized":
                            return DecisionTreeViewMessage.ResizedViewport({
                              width: gesture.width,
                              height: gesture.height,
                            })
                          case "Wheeled":
                            return DecisionTreeViewMessage.WheeledViewport({
                              factor: gesture.factor,
                              x: gesture.x,
                              y: gesture.y,
                            })
                          case "Dragged":
                            return DecisionTreeViewMessage.DraggedViewport({ dx: gesture.dx, dy: gesture.dy })
                        }
                      })
                    )
                  )
                  .children(
                    layout === null
                      ? h.div.class("empty-msg").children("No decision tree recorded for this run.")
                      : TreeSvg(h, model, layout, marks)
                  )
              : h.div
                  .key("timeline")
                  .class("spine-scroll")
                  .attrs({ id: "tree-viewport", "data-rhythm-surface": "scroll", "data-rhythm-label": "timeline" })
                  .children(
                    exploration.spine === null
                      ? h.div.class("empty-msg").children("Select a node in the tree to view its timeline.")
                      : Timeline(h, exploration.spine, exploration.prefixStats)
                  ),
          ]

    return h.div.class("view-graph-body").children(
      h.div.class("spine-canvas").id("tree-canvas").children(canvas),
      h.div
        .class("graph-foot")
        .attrs({
          id: "tree-foot",
          "data-rhythm-surface": "chrome",
          "data-rhythm-label": "tree-foot",
          "data-rhythm-dock-align": "",
        })
        .children(
          h.span.class("graph-caption").children(caption),
          props.heatmap && tree
            ? h.span
                .class("legend", "legend-heat")
                .attr("aria-label", "Failure heat")
                .children(
                  h.span.class("lg").children(h.i.class("lg-heat", "heat-hot"), "hot"),
                  h.span.class("lg").children(h.i.class("lg-heat", "heat-warm"), "mixed"),
                  h.span.class("lg").children(h.i.class("lg-heat", "heat-cool"), "clean"),
                  legendNode(h, "lg-violation", "✗", "fail"),
                  // The heat colors the edges; the fork circles keep their glyphs, so the kinds this tree draws stay keyed.
                  forkKinds.has("schedule") && legendNode(h, "lg-sched", "S", "sched"),
                  forkKinds.has("choice") && legendNode(h, "lg-fault", "?", "choice"),
                  forkKinds.has("async") && legendNode(h, "lg-async", "A", "async")
                )
            : h.span.class("legend").children(
                // Only the fork kinds this tree draws, as the heatmap's legend keys them.
                forkKinds.has("schedule") && legendNode(h, "lg-sched", "S", "sched"),
                forkKinds.has("choice") && legendNode(h, "lg-fault", "?", "choice"),
                forkKinds.has("async") && legendNode(h, "lg-async", "A", "async"),
                legendNode(h, "lg-ok", "✓", "pass"),
                legendNode(h, "lg-violation", "✗", "fail")
              )
        )
    )
  },
})
