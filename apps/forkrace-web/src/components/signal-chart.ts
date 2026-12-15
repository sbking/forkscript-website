import { Component, Mount } from "@effect/ui"
import { Effect, Schema, Stream } from "effect"

import { isBlockingGuard } from "#domain/comparison"
import { pad2, spansOf, tickLabel } from "#domain/playback"
import type { Playback, Span } from "#domain/playback"
import type { Lane, TraceEvent } from "#domain/race"
import type { ScenarioId } from "#domain/scenario-catalog"

import { AppMessage } from "../app-message.ts"
import { laneClass, laneTag } from "./view.ts"
import type { H } from "./view.ts"

export const FollowPlayhead = Mount.make(
  "FollowPlayhead",
  { args: { tick: Schema.Int, key: Schema.String } },
  (node: HTMLElement, initial, changes) => {
    const center = ({ tick }: typeof initial) =>
      Effect.sync(() => {
        node.ownerDocument.defaultView?.requestAnimationFrame(() => {
          const step = node.querySelector<HTMLElement>(`[data-tick="${tick}"]`)

          if (step === null || node.scrollWidth <= node.clientWidth) {
            return
          }

          const x = step.offsetLeft + step.offsetWidth / 2
          const margin = Math.min(step.offsetWidth * 1.5, node.clientWidth / 3)
          const relative = x - node.scrollLeft

          if (relative < margin || relative > node.clientWidth - margin) {
            node.scrollLeft = x - node.clientWidth / 2
          }
        })
      })

    return center(initial).pipe(Effect.andThen(Stream.runForEach(changes, center)), Effect.as(Component.noop))
  }
)

const position = (tick: number, total: number) => `${((tick + 0.5) * 100) / (total + 1)}%`

export const spanName = (label: string, scenario: ScenarioId) => {
  if (label.startsWith("GET /search") && scenario === "search") {
    return "fetchSearch"
  }

  if (label.startsWith("res.json()")) {
    return "readJson"
  }

  if (label.startsWith("PATCH /cart")) {
    return "patchCart"
  }

  if (label.startsWith("POST /oauth/token")) {
    return "refreshToken"
  }

  if (label.startsWith("GET ")) {
    return "request"
  }

  return label.split("(")[0] ?? label
}

const suspension = (h: H, span: Span, total: number, offset: number) => {
  const left = span.from - offset
  const right = span.to - offset

  return h.span
    .key(`call-${span.lane}-${span.from}`)
    .class("suspension", !span.answered && "unanswered")
    .style({ left: position(left, total), width: `${((right - left) * 100) / (total + 1)}%` })
    .children(
      h.svg
        .class("conduit")
        .attrs({ viewBox: "0 0 100 24", preserveAspectRatio: "none", "aria-hidden": "true" })
        .children(
          h.path.class("conduit-fill").attr("d", "M0 12 5 3H95L100 12 95 21H5Z"),
          h.path
            .class("conduit-wire")
            .attrs({ d: "M0 12 5 3H95L100 12 95 21H5Z", "vector-effect": "non-scaling-stroke" }),
          h.path.class("conduit-braid").attrs({ d: "M0 12H100", "vector-effect": "non-scaling-stroke" })
        )
    )
}

const terminal = (h: H, step: TraceEvent, total: number, offset: number, now: number) => {
  const blocked = isBlockingGuard(step)

  return h.span
    .key(`event-${step.tick}`)
    .class("terminal", `is-${step.kind}`, blocked && "is-block", step.tick === now && "is-now")
    .attrs({ "data-kind": step.kind, "data-step": String(step.tick) })
    .style({ left: position(step.tick - offset, total) })
}

const collision = (h: H, event: TraceEvent, total: number, offset: number, active: boolean) => {
  const x = event.tick - offset

  return h.svg
    .key(`arc-${event.tick}`)
    .class("collision-arc", active && "is-live", x >= total - 1 && "reverse")
    .attrs({ viewBox: "0 0 52 72", "data-fault-tick": String(event.tick), "aria-hidden": "true", fill: "none" })
    .style({ left: position(x, total) })
    .children(
      h.path.class("arc-rim").attr("d", "M9 9C43 9 43 63 9 63"),
      h.path.class("arc-link").attr("d", "M9 9C43 9 43 63 9 63"),
      h.circle.class("arc-port").attrs({ cx: "9", cy: "9", r: "6" }),
      h.circle.class("arc-port").attrs({ cx: "9", cy: "63", r: "6" }),
      h.circle.class("arc-core").attrs({ cx: "9", cy: "9", r: "2.5" }),
      h.circle.class("arc-core").attrs({ cx: "9", cy: "63", r: "2.5" }),
      h.circle.class("arc-disc").attrs({ cx: "34.5", cy: "36", r: "13" }),
      h.path.class("arc-bolt").attr("d", "M37 26.5 27.5 37.8H33L31.5 45.5 41.5 34H36Z")
    )
}

interface Chart {
  readonly playback: Playback
  readonly scenario: ScenarioId
  readonly lanes: readonly Lane[]
  readonly total: number
  readonly offset: number
  readonly pinned: boolean
  readonly safe: boolean
}

const laneLabels = (h: H, options: Chart, spans: readonly Span[], events: readonly TraceEvent[]) => {
  const { total, offset, scenario } = options

  const calls = spans.map((span) => ({
    tick: span.from,
    center: (span.from + span.to) / 2,
    name: spanName(span.label, scenario),
    kind: "call-label",
  }))

  const stops = events.flatMap((step) =>
    isBlockingGuard(step)
      ? [
          {
            tick: step.tick,
            center: step.tick,
            name: spanName(step.label, scenario),
            kind: "guard-label",
          },
        ]
      : []
  )

  const labels = [...calls, ...stops].toSorted((a, b) => a.center - b.center)

  return h.div.class("lane-labels").children(
    labels.map((label, index) => {
      const previous = labels[index - 1]
      const ticks = label.center - (previous?.center ?? offset - 0.5)
      const characters = (label.name.length - (previous?.name.length ?? 0)) / 2
      const size = `calc(${(ticks * 100) / (total + 1)}% + ${characters}ch + ${previous === undefined ? 3 : 0}px)`

      return h.span
        .key(tickLabel(label.tick))
        .class("label-slot")
        .style({ "--slot-size": size })
        .children(h.span.class(label.kind).children(label.name))
    })
  )
}

const laneTrace = (h: H, options: Chart, lane: number, spans: readonly Span[]) => {
  const { playback, total, offset } = options
  const calls = spans.filter((span) => span.lane === lane)
  const events = playback.run.trace.filter((step) => step.lane === lane && step.tick > offset)
  const last = events.at(-1)
  const lastFault = playback.run.trace.findLast((step) => step.kind === "fault")
  const end = last?.tick ?? offset
  const start = events[0]?.tick ?? offset

  return h.div
    .key(laneTag(lane))
    .class("conductor", laneClass(lane))
    .attr("aria-hidden", "true")
    .children(
      h.span.class("wire-track"),
      h.span
        .class("wire")
        .style({ left: position(start - offset, total), width: `${((end - start) * 100) / (total + 1)}%` }),
      last !== undefined &&
        lastFault !== undefined &&
        lastFault.tick > end &&
        h.span
          .class("fault-link")
          .style({ left: position(end - offset, total), width: `${((lastFault.tick - end) * 100) / (total + 1)}%` }),
      calls.map((span) => suspension(h, span, total, offset)),
      events.map((step) => terminal(h, step, total, offset, playback.tick)),
      laneLabels(h, options, calls, events)
    )
}

const ticksOf = (options: Chart) =>
  Array.from({ length: options.total + 1 }, (_, tick) => ({
    tick,
    step: options.playback.run.trace[tick + options.offset - 1],
  }))

const scale = (h: H, options: Chart) => {
  const { playback, pinned, offset } = options

  return h.div.class("step-grid").children(
    ticksOf(options).map(({ tick, step }) => {
      const current = tick === playback.tick - offset
      const label = `${tickLabel(tick)} · ${step?.label ?? "Start"}`

      if (pinned) {
        return h.span
          .key(tickLabel(tick))
          .class("tick-col", current && "current")
          .children(h.span.children(pad2(tick)))
      }

      return h.button
        .key(tickLabel(tick))
        .class("tick-col", current && "current", step?.kind === "fault" && "fault-tick")
        .attrs({ type: "button", "aria-label": label, "data-tick": String(tick), title: label })
        .attr("aria-current", current ? "step" : undefined)
        .on("click", AppMessage.ClickedStepColumn({ tick }))
        .children(h.span.children(pad2(tick)))
    })
  )
}

export const SignalChart = (h: H, options: Chart) => {
  const { playback, total, offset, pinned, safe, lanes } = options
  const { trace } = playback.run
  const spans = spansOf(trace)

  const chart = h.div
    .class("chart")
    .style({ "--columns": String(total + 1) })
    .children(
      scale(h, options),
      laneTrace(h, options, 0, spans),
      laneTrace(h, options, 1, spans),
      h.span
        .class("needle")
        .attr("aria-hidden", "true")
        .style({ left: position(playback.tick - offset, total) }),
      trace.flatMap((event) =>
        event.kind === "fault" ? [collision(h, event, total, offset, event.tick === playback.tick)] : []
      )
    )

  const window = h.div.class("chart-window")

  return h.div
    .class("scope", pinned && "pinned", safe && "safe-trace")
    .attrs({
      "data-playhead": String(playback.tick - offset),
      "data-vm-tick": String(playback.tick),
      "data-schedule-key": playback.scheduleKey,
    })
    .children(
      h.div.class("ports").children(
        h.span.class("axis-name").children("TICK"),
        lanes.map((lane, index) => {
          const tag = laneTag(index)

          return h.div
            .class("port", laneClass(index))
            .key(lane.label)
            .children(h.span.class("port-id").children(tag), h.span.class("port-label").children(lane.label))
        })
      ),
      pinned
        ? window.children(chart)
        : window.onMount(FollowPlayhead({ tick: playback.tick, key: playback.scheduleKey })).children(chart)
    )
}
