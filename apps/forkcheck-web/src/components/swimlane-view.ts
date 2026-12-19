import type { Html } from "@effect/ui/html"
import type { TraceEvent } from "@forkscript-website/forkcheck-core"

import { actorOf, channelOf } from "#domain/studio-state"
import type { Trace } from "#domain/studio-state"

import { Messages } from "../app-message.ts"
import type { AppMessage } from "../app-message.ts"
import type { Studio } from "../app-state.ts"
import { FollowSelection } from "./follow-selection.ts"
import { glyph } from "./glyph.ts"

type H = Html.H<AppMessage>

const controls = (h: H, { trace, model }: Studio) => {
  const total = trace.trace.length
  const { index } = trace
  const copied = model.copy?.target === "replay" && model.copy.success

  return h.div.class("pane-head", "swim-head").children(
    h.h2.children(glyph(h, "wave", 18), "ACTOR SWIMLANE"),
    h.span.class("step-count").children(`Step ${total === 0 ? 0 : index + 1} / ${total}`),
    h.div.class("transport").children(
      h.button
        .class("tool", "prev")
        .attrs({ type: "button", "aria-label": "Prev", "aria-keyshortcuts": "ArrowLeft" })
        .disabled(index === 0)
        .on("click", Messages.MovedStep({ delta: -1 }))
        .children(glyph(h, "prev"), h.span("Prev")),
      h.button
        .class("tool", "play")
        .attrs({ type: "button", "aria-label": model.playing ? "Pause" : "Play" })
        .disabled(total < 2)
        .on("click", Messages.ToggledPlayback())
        .children(glyph(h, model.playing ? "pause" : "play"), h.span(model.playing ? "Pause" : "Play")),
      h.button
        .class("tool", "next")
        .attrs({ type: "button", "aria-label": "Next", "aria-keyshortcuts": "ArrowRight" })
        .disabled(index >= total - 1)
        .on("click", Messages.MovedStep({ delta: 1 }))
        .children(h.span("Next"), glyph(h, "next"))
    ),
    h.button
      .class("copy", "tool")
      .attrs({ type: "button", "aria-label": copied ? "Copied" : "Copy Replay" })
      .disabled(trace.spine === null && total === 0)
      .on("click", Messages.RequestedCopy({ target: "replay" }))
      .children(glyph(h, copied ? "pass" : "copy"), h.span(copied ? "Copied" : "Copy Replay"))
  )
}

export const eventLabel = (event: TraceEvent) => {
  switch (event.kind) {
    case "schedule": {
      return event.actor
    }

    case "choice": {
      return `${event.label} = ${event.value}`
    }

    case "step": {
      return event.event
    }

    case "async": {
      return `check.exploreAsync [${event.schedule.join(", ")}]`
    }

    case "assert": {
      return event.message
    }

    default: {
      return ""
    }
  }
}

const readout = (h: H, event: TraceEvent) => {
  switch (event.kind) {
    case "schedule": {
      return [h.span.class("event-verb").children("Schedule"), h.strong.class("actor").children(event.actor)]
    }

    case "choice": {
      return [h.span.class("event-label").children(event.label), h.strong.class("boolean").children(event.value)]
    }

    case "assert": {
      return h.strong
        .class("event-assert")
        .children(event.message.startsWith("Deadlock: join()") ? "DEADLOCK" : "INVARIANT VIOLATED")
    }

    case "async": {
      return h.span.class("event-label").children(eventLabel(event))
    }

    case "step": {
      return [
        h.span.class("event-label").children(event.event),
        event.fromYield === true && h.span.class("yield-mark").children("↰"),
      ]
    }

    default: {
      return ""
    }
  }
}

const marker = (h: H, event: TraceEvent) => {
  switch (event.kind) {
    case "schedule": {
      return "S"
    }

    case "choice": {
      return h.span.class("diamond-text").children("?")
    }

    case "async": {
      return "A"
    }

    case "assert": {
      return glyph(h, "close", 16)
    }

    case "step": {
      return h.i.class("center")
    }

    default: {
      return ""
    }
  }
}

const columns = (view: Trace) => {
  const actors: readonly string[] =
    view.actors.length === 0 ? [view.trace.some((event) => event.kind === "async") ? "async" : "main"] : view.actors

  let previous = actors[0] ?? ""

  const events = view.trace.map((event, order) => {
    const name = actorOf(event) ?? previous
    const from = Math.max(0, actors.indexOf(previous))
    const to = Math.max(0, actors.indexOf(name))
    previous = name

    return { event, name, from, to, order, label: eventLabel(event) }
  })

  return { actors, events }
}

const connector = (h: H, from: number, to: number, total: number) => {
  const x = ((from + 0.5) * 1000) / total
  const y = ((to + 0.5) * 1000) / total
  const d = `M${x} 0 V20 C${x} 70 ${y} 30 ${y} 80 V100`

  return h.svg
    .class("transfer")
    .attrs({ viewBox: "0 0 1000 100", preserveAspectRatio: "none", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d,
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "2",
        "vector-effect": "non-scaling-stroke",
      })
    )
}

const traceRows = (h: H, studio: Studio) => {
  const { trace, search } = studio
  const { actors, events } = columns(trace)
  const total = events.length

  return h.div
    .class("signal", "graticule", total < 6 && "sparse", actors.some((actor) => actor.length > 9) && "wide-names")
    .style({ "--channels": String(actors.length), "--events": String(Math.max(1, total)) })
    .children(
      h.div
        .class("lane-legend")
        .children(
          actors.map((name) =>
            h.span
              .key(name)
              .class("actor", channelOf(actors, name))
              .attr("title", name)
              .children(h.i.class("channel-light"), name)
          )
        ),
      h.div
        .class("sweep")
        .onMount(
          FollowSelection({
            active: String(trace.index),
            total,
            view: search.code ? "code" : search.tab,
            zoom: 1,
            fit: false,
          })
        )
        .children(
          h.div.class("sweep-field").children(
            h.div
              .class("rails")
              .attrs({ "aria-hidden": "true" })
              .children(actors.map((name) => h.i.key(name).class("rail", channelOf(actors, name)))),
            events.map(({ event, from, to, name, order, label }) => {
              const here = order === trace.index
              const last = order === total - 1
              const { kind } = event
              const title = `${name} · ${label}`

              return h.button
                .key(`event-${order}`)
                .class(
                  "swim-row",
                  channelOf(actors, name),
                  kind,
                  here && "selected",
                  last && trace.spine?.terminal.kind === "pass" && "passed"
                )
                .attrs({
                  type: "button",
                  "data-step": String(order + 1),
                  "data-line": String(event.line ?? 0),
                  "aria-label": `Step ${order + 1} · ${title}`,
                  "aria-current": here ? "step" : undefined,
                  title,
                })
                .on("click", Messages.SelectedStep({ index: order }))
                .children(
                  h.span.class("index").children(String(order + 1).padStart(2, "0")),
                  h.span
                    .class("pulse")
                    .attrs({ "aria-hidden": "true" })
                    .style({ "--at": `${((to + 0.5) * 100) / actors.length}%` })
                    .children(
                      order > 0 && connector(h, from, to, actors.length),
                      h.span.class("signal-lead"),
                      h.span.class("blip").children(marker(h, event))
                    ),
                  h.span.class("readout").children(readout(h, event)),
                  h.span.class("line-tag").children(event.line === undefined ? "" : `L${event.line}`)
                )
            })
          )
        ),
      total === 0 && trace.spine !== null && h.p.class("quiet").children(trace.spine.terminal.message)
    )
}

export const SwimlaneView = (h: H, studio: Studio) =>
  h.section
    .class("swimlane", "pane")
    .attrs({ "aria-label": "Actor swimlane" })
    .children(controls(h, studio), traceRows(h, studio))
