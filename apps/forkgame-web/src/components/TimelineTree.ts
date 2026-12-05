import { Mount, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Queue, Schema, Stream } from "effect"

import { MoveGlyph } from "#domain/Board"
import { NodeId, type TimelineNode } from "#domain/GameState"
import { layoutTree, pathTo, plural, TimelineGraph } from "#domain/Timeline"

import { ExplainButton, explainTriggerLabel, XrayCallout } from "./Explain.ts"

/** What the panel knows about a node's future, for its ring: proven unwinnable, or on a proven winning line. */
export const NodeMark = Schema.Literals(["locked", "proven"])
export type NodeMark = typeof NodeMark.Type

const deathWords: Readonly<Record<string, string>> = {
  laser: "lasered",
  pit: "fell into the pit",
  sentinel: "caught by the sentinel",
  out_of_turns: "out of turns",
}

/**
 * Keeps the active node in view inside the scroll box, and reports the box's width as it resizes, so the tree can
 * spread its turns across it.
 */
export const FollowActive = Mount.makeStream(
  "FollowActive",
  { args: { x: Schema.Finite, y: Schema.Finite } },
  (node: HTMLElement, _args, changes) =>
    Stream.callback<number>(
      Effect.fnUntraced(function* (queue) {
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const observer = new ResizeObserver(() => Queue.offerUnsafe(queue, node.clientWidth))
            observer.observe(node)
            return observer
          }),
          (observer) => Effect.sync(() => observer.disconnect())
        )
        Queue.offerUnsafe(queue, node.clientWidth)
        yield* Stream.runForEach(changes, ({ x, y }) =>
          Effect.sync(() => {
            if (x < node.scrollLeft + 40 || x > node.scrollLeft + node.clientWidth - 60) {
              node.scrollLeft = x - node.clientWidth / 2
            }
            if (y < node.scrollTop + 24 || y > node.scrollTop + node.clientHeight - 20) {
              node.scrollTop = y - node.clientHeight / 2
            }
          })
        ).pipe(Effect.forkScoped)
      })
    )
)

export const TimelineTreeMessage = UiSchema.TaggedEnum({
  ClickedNode: { id: NodeId },
  /** Enter or Space on a focused node: the keyboard's click. */
  PressedNodeKey: { id: NodeId },
  ResizedTimeline: { width: Schema.Finite },
  RequestedExplain: {},
})
export type TimelineTreeMessage = typeof TimelineTreeMessage.Type

/** The node the player picked to jump to, or a request to explain the timeline. */
export const TimelineTreeEvents = UiSchema.TaggedEnum({
  Picked: { id: NodeId },
  RequestedExplain: {},
})
export type TimelineTreeEvents = typeof TimelineTreeEvents.Type

/** The timeline to draw (a live session's, or a display-only graph), its turn limit, and what is known about it. */
export const TimelineTreeProps = Schema.Struct({
  timeline: TimelineGraph,
  maxTurns: Schema.Int,
  marks: Schema.Record(Schema.String, NodeMark),
  rewindTo: Schema.NullOr(NodeId),
  disabled: Schema.Boolean,
  /** A step or jump is running: picks wait for its board, without dimming the tree for a moment's work. */
  busy: Schema.optional(Schema.Boolean),
  /** Whether the timeline's inline `?` explainer popover is currently open. */
  explainActive: Schema.optional(Schema.Boolean),
  /** Whether the global `? Explain` guide mode is illuminating this region. */
  explainGuide: Schema.optional(Schema.Boolean),
})
export type TimelineTreeProps = typeof TimelineTreeProps.Type

/** A pick does nothing on a dimmed or busy tree, or on the node the player is already on. */
const refusesPick = (props: TimelineTreeProps, id: NodeId) =>
  props.disabled || props.busy === true || id === props.timeline.activeId

/** The scroll box's measured width, which spreads the turns across it. */
export const TimelineTreeModel = Schema.Struct({ width: Schema.Finite })
export type TimelineTreeModel = typeof TimelineTreeModel.Type

const glyphOf = (node: TimelineNode) =>
  node.status === "dead"
    ? "✕"
    : node.status === "timeout"
      ? "∅"
      : node.status === "win"
        ? "✓"
        : node.move !== null
          ? MoveGlyph[node.move]
          : node.turn > 0
            ? "◈"
            : "0"

const describe = (node: TimelineNode, locked: boolean) => {
  const what =
    node.status === "playing"
      ? locked
        ? "live turn · unwinnable"
        : "live turn"
      : node.status === "win"
        ? "win"
        : (deathWords[node.reason ?? ""] ?? node.status)
  const how =
    node.move !== null ? (node.move === "WAIT" ? "wait" : node.move) : node.turn > 0 ? "resumed here" : "start"
  return `turn ${node.turn} · ${how} · ${what}`
}

/**
 * The branching timeline: one lane per branch over the turns, every node a live turn (or an ended timeline) the
 * player can jump straight back to. Nothing is replayed: each node keeps its own paused turn in the VM.
 */
export const TimelineTree = Html.component({
  name: "TimelineTree",
  props: TimelineTreeProps,
  model: TimelineTreeModel,
  message: TimelineTreeMessage,
  events: TimelineTreeEvents,
  // A measurement only the DOM knew: the next mount measures again.
  restore: false,
}).make({
  init: () => ({ width: 0 }),
  update: {
    ClickedNode: ($, { id }) => (refusesPick($.props, id) ? $.model : $.emit(TimelineTreeEvents.Picked({ id }))),
    PressedNodeKey: ($, { id }) => (refusesPick($.props, id) ? $.model : $.emit(TimelineTreeEvents.Picked({ id }))),
    ResizedTimeline: ($, { width }) => $.evolve({ width }),
    RequestedExplain: ($) => $.emit(TimelineTreeEvents.RequestedExplain()),
  },
  view: (h, model) => {
    const { busy, disabled, explainActive, explainGuide, marks, maxTurns, rewindTo, timeline } = h.props
    const layout = layoutTree(timeline, maxTurns, model.width)
    const active = timeline.nodes[timeline.activeId]!
    const onPath = pathTo(timeline, timeline.activeId)
    const root = timeline.nodes[timeline.rootId]!
    const { turnX } = layout
    const rootY = layout.laneY(root.id)
    const turns = Array.from({ length: maxTurns + 1 }, (_, turn) => turn)
    const guided = explainGuide === true && !disabled

    return h.footer
      .class("timeline", disabled && "dimmed", guided && "xray-region", guided && "is-guided")
      .attr("aria-label", "Timeline")
      .children(
        h.div.class("timeline-head").children(
          h.span.class("label").children("TIMELINE"),
          ExplainButton(h, {
            topic: "timeline",
            label: explainTriggerLabel("timeline"),
            active: explainActive === true,
            onClick: TimelineTreeMessage.RequestedExplain(),
            compact: true,
          }),
          h.span
            .class("timeline-stats")
            .children(
              h.b(plural(timeline.nodes.length, "turn")),
              ` · ${plural(layout.leaves, "branch")} · ${layout.live.toLocaleString("en-US")} live`
            ),
          h.span
            .class("timeline-legend")
            .children(
              h.i.class("lg", "current"),
              "current",
              h.i.class("lg", "live"),
              "live turn",
              h.i.class("lg", "win"),
              "win",
              h.i.class("lg", "dead"),
              "dead",
              h.i.class("lg", "lock"),
              "unwinnable",
              h.span.class("lg-hint").children("Select any turn to jump back")
            ),
          // Phones hide the legend: a short cue still says the turns are there to tap.
          h.span.class("timeline-touch-hint").attr("aria-hidden", "true").children("Tap any turn to rewind")
        ),
        guided &&
          h.div.class("timeline-xray").children(
            XrayCallout(h, {
              copy: {
                num: "5",
                title: "Branching Timeline",
                body: "Every turn stays live in memory as a clickable node — rewind and try a new move to branch without erasing earlier paths.",
                topic: "timeline",
              },
              onDetails: TimelineTreeMessage.RequestedExplain(),
              compact: true,
            })
          ),
        h.div
          .class("timeline-scroll")
          .onMount(
            FollowActive({ x: turnX(active.turn), y: layout.laneY(active.id) }).pipe(
              Mount.map((width) => TimelineTreeMessage.ResizedTimeline({ width }))
            )
          )
          .children(
            h.svg
              .class("tree")
              .attrs({
                width: String(layout.width),
                height: String(layout.height),
                viewBox: `0 0 ${layout.width} ${layout.height}`,
                role: "group",
                "aria-label": `Timeline with ${plural(timeline.nodes.length, "turn")}`,
              })
              .children(
                h.g.class("axis").children(
                  root.turn > 0 && [
                    h.rect.class("sealed").attrs({
                      x: String(turnX(0) - 8),
                      y: String(rootY - 11),
                      width: String(turnX(root.turn) - turnX(0) - 8),
                      height: "22",
                      rx: "3",
                    }),
                    h.svgText
                      .class("sealed-text")
                      .attrs({
                        x: String((turnX(0) + turnX(root.turn)) / 2 - 8),
                        y: String(rootY + 0.5),
                      })
                      .children(root.turn > 2 ? "saved · not replayed" : "saved"),
                  ],
                  turns.map((turn) =>
                    h.line
                      .key(`axis-${turn}`)
                      .class(turn === maxTurns ? "limit" : turn === active.turn ? "now" : null)
                      .attrs({
                        x1: String(turnX(turn)),
                        y1: "18",
                        x2: String(turnX(turn)),
                        y2: String(layout.height),
                      })
                  ),
                  turns
                    .filter((turn) => layout.stepX >= 24 || turn % 2 === 0 || turn === maxTurns)
                    .map((turn) =>
                      h.svgText
                        .key(`label-${turn}`)
                        .class(turn === active.turn && "now")
                        .attrs({ x: String(turnX(turn)), y: "11" })
                        .children(String(turn))
                    )
                ),
                // Turn 0 on a wide timeline: one quiet line on what the tree is for, beside the root.
                timeline.nodes.length === 1 &&
                  model.width >= 600 &&
                  h.svgText
                    .class("tree-hint")
                    .attrs({
                      x: String(turnX(root.turn) + layout.radius + 16),
                      y: String(rootY + 0.5),
                    })
                    .children("Every turn stays live in memory as you move, rewind, or branch"),
                h.g.class("edges").children(
                  layout.placed.flatMap(({ node, x: x1, y: y1 }) => {
                    if (node.parentId === null) return []
                    const parent = timeline.nodes[node.parentId]!
                    const x0 = turnX(parent.turn)
                    const y0 = layout.laneY(parent.id)
                    const bend = Math.min(10, (y1 - y0) / 2)
                    const d =
                      y0 === y1
                        ? `M${x0},${y0}L${x1},${y1}`
                        : `M${x0},${y0}L${x0},${y1 - bend}Q${x0},${y1} ${x0 + bend},${y1}L${x1},${y1}`
                    return [
                      h.path
                        .key(`edge-${node.id}`)
                        .class("edge", node.status, onPath.has(node.id) && "on")
                        .attr("d", d),
                    ]
                  })
                ),
                h.g.class("nodes").children(
                  layout.placed.map(({ node, x, y }) => {
                    const mark = marks[String(node.id)]
                    const locked = mark === "locked"
                    const isActive = node.id === active.id
                    return h.g
                      .key(`node-${node.id}`)
                      .class(
                        "node",
                        node.status,
                        isActive && "active",
                        onPath.has(node.id) && "on",
                        locked && "locked",
                        mark === "proven" && "proven",
                        node.parentId === null && "root",
                        node.id === rewindTo && "rewind-here"
                      )
                      .attrs({
                        transform: `translate(${x},${y})`,
                        role: "button",
                        tabindex: disabled ? "-1" : "0",
                        "aria-label": describe(node, locked),
                        "aria-current": isActive ? "step" : "false",
                        "aria-disabled": disabled || busy === true ? "true" : undefined,
                        "data-id": String(node.id),
                      })
                      .on("click", TimelineTreeMessage.ClickedNode({ id: node.id }))
                      .on(
                        "keydown",
                        ({ key }) =>
                          key === "Enter" || key === " "
                            ? TimelineTreeMessage.PressedNodeKey({ id: node.id })
                            : undefined,
                        { preventDefault: true }
                      )
                      .children(
                        h.g
                          .class("node-in")
                          .children(
                            (node.id === rewindTo || isActive) &&
                              h.circle.class("halo").attr("r", String(layout.radius + 5)),
                            h.circle.class("hit").attr("r", String(layout.radius + 5)),
                            h.circle.class("dot").attr("r", String(layout.radius)),
                            locked && h.circle.class("lock").attr("r", String(layout.radius + 3.2)),
                            h.svgText.class("glyph").attr("y", "0.5").children(glyphOf(node))
                          )
                      )
                  })
                )
              )
          )
      )
  },
})
