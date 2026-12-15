import { Mount, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Array as Arr, Effect, Queue, Schema, Stream } from "effect"

import { MoveGlyph } from "#domain/board"
import { NodeIdSchema } from "#domain/game-state"
import type { NodeId, TimelineNode } from "#domain/game-state"
import { activeNode, layoutTree, pathTo, plural, TimelineGraphSchema } from "#domain/timeline"

export const NodeMarkSchema = Schema.Literals(["locked", "proven"])

export type NodeMark = typeof NodeMarkSchema.Type

const deathWords = new Map(
  Object.entries({
    laser: "lasered",
    pit: "fell into the pit",
    sentinel: "caught by the sentinel",
    out_of_turns: "out of turns",
  })
)

export const FollowActive = Mount.makeStream(
  "FollowActive",
  { args: { x: Schema.Finite, y: Schema.Finite } },
  (node: HTMLElement, _args, changes) =>
    Stream.callback<number>(
      Effect.fnUntraced(function* runFollowActive(queue) {
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const observer = new ResizeObserver(() => {
              Queue.offerUnsafe(queue, node.clientWidth)
            })

            observer.observe(node)

            return observer
          }),
          (observer) =>
            Effect.sync(() => {
              observer.disconnect()
            })
        )
        Queue.offerUnsafe(queue, node.clientWidth)
        yield* Stream.runForEach(changes, ({ x, y }) =>
          Effect.sync(() => {
            if (x < node.scrollLeft + 40 || x > node.scrollLeft + node.clientWidth - 60) {
              node.scrollLeft = x - node.clientWidth / 2
            }

            if (node.scrollHeight <= node.clientHeight + 2) {
              node.scrollTop = 0
            } else if (y < node.scrollTop + 24 || y > node.scrollTop + node.clientHeight - 20) {
              node.scrollTop = y - node.clientHeight / 2
            }
          })
        ).pipe(Effect.forkScoped)
      })
    )
)

export const TimelineTreeMessageSchema = UiSchema.TaggedEnum({
  ClickedNode: { id: NodeIdSchema },

  PressedNodeKey: { id: NodeIdSchema },
  ResizedTimeline: { width: Schema.Finite },
})

export type TimelineTreeMessage = typeof TimelineTreeMessageSchema.Type

export const TimelineTreeEventsSchema = UiSchema.TaggedEnum({
  Picked: { id: NodeIdSchema },
})

export type TimelineTreeEvents = typeof TimelineTreeEventsSchema.Type

export const TimelineTreePropsSchema = Schema.Struct({
  timeline: TimelineGraphSchema,
  maxTurns: Schema.Int,
  marks: Schema.Record(Schema.String, NodeMarkSchema),
  rewindTo: Schema.NullOr(NodeIdSchema),
  disabled: Schema.Boolean,

  busy: Schema.optional(Schema.Boolean),
})

export type TimelineTreeProps = typeof TimelineTreePropsSchema.Type

const refusesPick = (props: TimelineTreeProps, id: NodeId) =>
  props.disabled || props.busy === true || id === props.timeline.activeId

export const TimelineTreeModelSchema = Schema.Struct({ width: Schema.Finite })

export type TimelineTreeModel = typeof TimelineTreeModelSchema.Type

const glyphOf = (node: TimelineNode) => {
  if (node.status === "dead") {
    return "×"
  }

  if (node.status === "timeout") {
    return "∅"
  }

  if (node.status === "win") {
    return "✓"
  }

  if (node.move !== null) {
    return MoveGlyph[node.move]
  }

  return node.turn > 0 ? "◈" : "0"
}

const nodeStatus = (node: TimelineNode, locked: boolean) => {
  if (node.status === "playing") {
    return locked ? "live turn · unwinnable" : "live turn"
  }

  if (node.status === "win") {
    return "win"
  }

  return deathWords.get(node.reason ?? "") ?? node.status
}

const describe = (node: TimelineNode, locked: boolean) => {
  const start = node.turn > 0 ? "resumed here" : "start"
  const how = node.move === "WAIT" ? "wait" : (node.move ?? start)

  return `turn ${node.turn} · ${how} · ${nodeStatus(node, locked)}`
}

export const TimelineTree = Html.component({
  name: "TimelineTree",
  props: TimelineTreePropsSchema,
  model: TimelineTreeModelSchema,
  message: TimelineTreeMessageSchema,
  events: TimelineTreeEventsSchema,

  restore: false,
}).make({
  init: () => ({ width: 0 }),
  update: {
    ClickedNode: ($, { id }) => (refusesPick($.props, id) ? $.model : $.emit(TimelineTreeEventsSchema.Picked({ id }))),
    PressedNodeKey: ($, { id }) =>
      refusesPick($.props, id) ? $.model : $.emit(TimelineTreeEventsSchema.Picked({ id })),
    ResizedTimeline: ($, { width }) => $.evolve({ width }),
  },
  view: (h, model) => {
    const { busy, disabled, marks, maxTurns, rewindTo, timeline } = h.props
    const layout = layoutTree(timeline, maxTurns, model.width)
    const active = activeNode(timeline)
    const onPath = pathTo(timeline, timeline.activeId)
    const root = Arr.getUnsafe(timeline.nodes, timeline.rootId)
    const { turnX } = layout
    const rootY = layout.laneY(root.id)
    const turns = Array.from({ length: maxTurns + 1 }, (_, turn) => turn)
    const divisions = layout.stepX >= 60 ? 5 : 2
    const marksPerTurn = Array.from({ length: divisions - 1 }, (_, i) => i + 1)

    const tickPath = turns
      .slice(0, -1)
      .flatMap((turn) => marksPerTurn.map((tick) => `M${turnX(turn) + (tick * layout.stepX) / divisions} 24v4`))
      .join("")

    return h.footer
      .class("timeline", disabled && "dimmed")
      .attr("aria-label", "Timeline")
      .children(
        h.div.class("timeline-head").children(
          h.span.class("label").children("TIMELINE"),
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
              "live",
              h.i.class("lg", "win"),
              "solved",
              h.i.class("lg", "dead"),
              "ended",
              h.i.class("lg", "lock"),
              "locked",
              h.span.class("lg-hint").children("Click any node to jump")
            ),

          h.span.class("timeline-touch-hint").attr("aria-hidden", "true").children("Tap any node to rewind")
        ),
        h.div
          .class("timeline-scroll")
          .onMount(
            FollowActive({ x: turnX(active.turn), y: layout.laneY(active.id) }).pipe(
              Mount.map((width) => TimelineTreeMessageSchema.ResizedTimeline({ width }))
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
                  h.path.class("divisions").attr("d", tickPath),
                  h.path.class("track").attr("d", `M${turnX(0)} 28H${turnX(maxTurns)}`),
                  turns.map((turn) =>
                    h.path
                      .key(`axis-${turn}`)
                      .class("tick", turn === maxTurns && "limit", turn === active.turn && "now")
                      .attr("d", `M${turnX(turn)} 19v10`)
                  ),
                  turns.map((turn) =>
                    h.svgText
                      .key(`label-${turn}`)
                      .class(turn === active.turn && "now")
                      .attrs({ x: String(turnX(turn)), y: "13" })
                      .children(String(turn))
                  )
                ),

                timeline.nodes.length === 1 &&
                  layout.width - turnX(root.turn) >= 570 &&
                  h.svgText
                    .class("tree-hint")
                    .attrs({
                      x: String(turnX(root.turn) + layout.radius + 16),
                      y: String(rootY + 0.5),
                    })
                    .children("Every move stays live here — rewind and branch without losing earlier paths"),
                h.g.class("edges").children(
                  layout.placed.flatMap(({ node, x: x1, y: y1 }) => {
                    if (node.parentId === null) {
                      return []
                    }

                    const parent = Arr.getUnsafe(timeline.nodes, node.parentId)
                    const x0 = turnX(parent.turn)
                    const y0 = layout.laneY(parent.id)
                    const span = (x1 - x0) * 0.5
                    const d = `M${x0},${y0}C${x0 + span},${y0} ${x1 - span},${y1} ${x1},${y1}`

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
                      .on("click", TimelineTreeMessageSchema.ClickedNode({ id: node.id }))
                      .on(
                        "keydown",
                        ({ key }) =>
                          key === "Enter" || key === " "
                            ? TimelineTreeMessageSchema.PressedNodeKey({ id: node.id })
                            : undefined,
                        { preventDefault: true }
                      )
                      .children(
                        h.g
                          .class("node-in")
                          .children(
                            (node.id === rewindTo || isActive) &&
                              h.circle.class("halo").attr("r", String(layout.radius + 5)),
                            h.circle.class("hit").attr("r", String(Math.min(15, layout.stepX / 2 - 0.5))),
                            h.circle.class("bezel").attr("r", String(layout.radius + 1.5)),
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
