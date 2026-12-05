import { Component, Mount } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"

/**
 * The packet bus: the selected arrival order laid out step by step, one swimlane per concurrent call. Requests and their
 * responses are signal-blue spans, page writes and guards are nodes, faults are crimson; a phosphor-amber playhead
 * marks the current step. Each span carries the call's name, so the bus reads without hovering; a legend names the
 * glyphs. Broadcast transport controls, an accessible scrubber and clickable step columns move it, and the postmortem
 * line says what happened at that step. A schedule whose trace hit its step cap says so, and its last step is the
 * page it ended on.
 *
 * The bus sizes its step columns from the step count alone: every column is at least `--col-min`, and a span's label
 * is drawn over its span, so no label ever widens a column. When the steps don't fit (a phone, a long edited trace),
 * the bus scrolls, and `FollowPlayhead` keeps the current step in view.
 */
import { pad2, type Playback, type Span, spansOf } from "#domain/Playback"
import type { Lane, TraceEvent, TraceKind } from "#domain/Race"
import type { ScenarioId } from "#domain/Scenarios"

import { AppMessage, type ExplainTopic } from "../AppMessage.ts"
import { ExplainTrigger } from "./ExplainGuide.ts"
import { type H, laneClass, laneTag } from "./View.ts"

/**
 * Scrolls the bus sideways so the current step's column shows whole, with a column of context on either side, when
 * the bus overflows its scroller: on mount, and whenever the step or the schedule changes. A bus that fits never
 * scrolls. The column moves in the commit that patches it, so the scroll waits for the next frame.
 *
 * Mounted on `BusFollow`'s marker, the deck's first child, which is there before any schedule is: the scroller is
 * looked up in the deck at every step, since it comes and goes with the schedule.
 */
export const FollowPlayhead = Mount.make(
  "FollowPlayhead",
  { args: { tick: Schema.Int, ticks: Schema.Int } },
  (marker: HTMLElement, args, changes) => {
    const afterCommit = (run: () => void) => {
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(run)
      else queueMicrotask(run)
    }
    const follow = ({ tick }: { readonly tick: number }) =>
      Effect.sync(() =>
        afterCommit(() => {
          const node = marker.parentElement?.querySelector<HTMLElement>(".bus-scroll") ?? null
          if (node === null) return
          const view = node.clientWidth
          if (node.scrollWidth <= view + 1) return
          const target = node.querySelector<HTMLElement>(`.tick-col[data-tick="${Math.max(1, tick)}"]`)
          if (target === null) return
          const lane = node.querySelector<HTMLElement>(".bus-corner")?.offsetWidth ?? 0
          const step = Math.max(1, target.offsetWidth)
          const left = target.offsetLeft - step
          const right = target.offsetLeft + 2 * step
          let next = node.scrollLeft
          // The lane labels take the scroller's left edge: the column must clear them.
          if (left < next + lane) next = left - lane
          else if (right > next + view) next = right - view
          const max = Math.max(0, node.scrollWidth - view)
          next = Math.min(max, Math.max(0, tick <= 1 ? 0 : next))
          if (Math.abs(next - node.scrollLeft) < 1) return
          const smooth = typeof matchMedia === "function" && !matchMedia("(prefers-reduced-motion: reduce)").matches
          if (typeof node.scrollTo === "function") node.scrollTo({ left: next, behavior: smooth ? "smooth" : "auto" })
          else node.scrollLeft = next
        })
      )
    return follow(args).pipe(Effect.andThen(Stream.runForEach(changes, follow)), Effect.as(Component.noop))
  }
)

export const BusFollowProps = Schema.Struct({ tick: Schema.Int, ticks: Schema.Int })
export type BusFollowProps = typeof BusFollowProps.Type

const BusFollowDef = Html.component({
  name: "BusFollow",
  props: BusFollowProps,
  model: Schema.Struct({}),
  message: Schema.Never,
})

/**
 * The home of `FollowPlayhead`: an invisible marker at the start of the deck, there whether or not a schedule is. Its
 * own component, as the code reel is for `FollowLine`, so the one thing on the bus that reads the DOM is kept to
 * itself.
 */
export const BusFollow = BusFollowDef.make({
  init: () => ({}),
  update: {},
  view: (h) =>
    h.span
      .class("bus-follow")
      .attr("aria-hidden", "true")
      .onMount(FollowPlayhead({ tick: h.props.tick, ticks: h.props.ticks })),
})

const glyph: Readonly<Record<TraceKind, string>> = {
  request: "▸",
  response: "◂",
  state: "■",
  guard: "◆",
  fault: "✕",
  cap: "⋯",
}

const kindName: Readonly<Record<TraceKind, string>> = {
  request: "request",
  response: "response",
  state: "page write",
  guard: "guard",
  fault: "fault",
  cap: "trace cap",
}

/** The glyph legend, in the order a call happens. */
const legend: ReadonlyArray<readonly [TraceKind, string]> = [
  ["request", "req"],
  ["response", "res"],
  ["guard", "check"],
  ["state", "state"],
  ["fault", "fault"],
]

/** The `ctx` call a request's label names, short enough to sit inside its span: `chargeCard`, `fetchSearch`. */
export const spanName = (label: string, scenario?: ScenarioId): string => {
  if (scenario === "auth") {
    if (label.startsWith("POST /oauth/token")) return "refreshToken"
    const get = /^GET (\S+)/.exec(label)
    if (get !== null) return `request ${get[1]}`
    return /^(\w+)/.exec(label)?.[1] ?? label
  }
  if (label.startsWith("GET /search?q=") || (scenario === undefined && label.startsWith("GET /search")))
    return "fetchSearch"
  if (label.startsWith("res.json()")) return "readJson"
  if (label.startsWith("PATCH /cart")) return "patchCart"
  if (label.startsWith("POST /oauth/token")) return "refreshToken"
  const get = /^GET (\S+)/.exec(label)
  if (get !== null) return `request ${get[1]}`
  return /^(\w+)/.exec(label)?.[1] ?? label
}

const TransportButton = (
  h: H,
  options: {
    readonly id: string
    readonly label: string
    readonly text: string
    readonly message: AppMessage
    readonly disabled: boolean
    readonly play?: boolean
  }
) =>
  h.button
    .class("transport-btn", options.play && "is-play")
    .attrs({
      id: options.id,
      type: "button",
      "aria-label": options.label,
      title: options.label,
    })
    .disabled(options.disabled)
    .on("click", options.message)
    .children(options.text)

/** What the postmortem line says at the current step. */
export const calloutOf = (playback: Playback, lanes: ReadonlyArray<Lane>): string => {
  if (playback.event === null) {
    const names = lanes.map((lane) => lane.label).join(" and ")
    return playback.ticks === 0
      ? `${names} started together, but recorded no steps.`
      : `${names} start together. Step through to watch their awaits interleave.`
  }
  return playback.event.detail
}

const guardCaption = (event: TraceEvent): string | null => {
  if (event.kind !== "guard") return null
  if (event.label.startsWith("ignoreClick")) return "ignoreClick"
  if (event.label.startsWith("dropStale")) return "dropStale"
  return null
}

const Node = (h: H, event: TraceEvent, tick: number, laneCount: number) => {
  const caption = guardCaption(event)
  return h.span
    .class(
      "bus-node",
      `k-${event.kind}`,
      laneClass(event.lane),
      event.tick > tick && "is-future",
      event.tick === tick && "is-now"
    )
    .key(`n${event.tick}`)
    .style({
      gridColumn: String(event.tick + 1),
      // The cap step belongs to no lane: it is the page both lanes left.
      gridRow: event.kind === "cap" ? `2 / span ${Math.max(1, laneCount)}` : String(event.lane + 2),
    })
    .attrs({ title: `t${event.tick} · ${kindName[event.kind]} · ${event.label}`, "data-kind": event.kind })
    .children(
      caption !== null && h.span.class("bus-node-label").attr("aria-hidden", "true").children(caption),
      h.span.class("bus-glyph").attr("aria-hidden", "true").children(glyph[event.kind])
    )
}

/**
 * One call in flight, from its request's node to its response's, with the call's name drawn over it between the two
 * nodes. The span covers the columns of both nodes and insets itself by half a column at each end (`--cols`), so it
 * runs centre to centre; its label is positioned inside it, so it never sizes a column.
 */
const BusSpan = (h: H, span: Span, tick: number, scenario?: ScenarioId) =>
  h.span
    .class("bus-span", laneClass(span.lane), span.from > tick && "is-future", !span.answered && "is-open")
    .key(`s${span.lane}-${span.from}`)
    .style({
      gridColumn: `${span.from + 1} / ${span.to + 2}`,
      gridRow: String(span.lane + 2),
      marginInline: `calc(100% / ${2 * (span.to - span.from + 1)})`,
    })
    .attr("title", span.answered ? span.label : `${span.label} · no response observed`)
    .children(
      h.span
        .class("bus-span-label", laneClass(span.lane))
        .attr("aria-hidden", "true")
        .children(spanName(span.label, scenario))
    )

/**
 * The bus's step columns: each at least `--col-min`, sharing the deck's width. A call answered within a step or two
 * has only the gap between its nodes for its name, so when the name is long for the steps it covers (more than six
 * characters a step), its columns take a larger share; the rest share what is left. On a bus too narrow for its
 * steps every column is `--col-min` and it scrolls.
 */
export const busColumns = (spans: ReadonlyArray<Span>, ticks: number, scenario?: ScenarioId): string => {
  const wide = new Set<number>()
  for (const span of spans) {
    if (spanName(span.label, scenario).length > 6 * (span.to - span.from)) {
      for (let t = span.from; t <= span.to; t++) wide.add(t)
    }
  }
  const columns = Array.from(
    { length: Math.max(1, ticks) },
    (_, i) => `minmax(var(--col-min), ${wide.has(i + 1) ? "1.5fr" : "1fr"})`
  )
  return `var(--lane-w) ${columns.join(" ")}`
}

export const PacketBusDeck = (
  h: H,
  options: {
    readonly playback: Playback | null
    readonly lanes: ReadonlyArray<Lane>
    readonly capped: boolean
    readonly edited: boolean
    readonly playing: boolean
    readonly waiting: boolean
    readonly failed: boolean
    readonly explainTopic?: ExplainTopic | null
  }
) => {
  const { capped, playback, lanes, playing } = options
  if (playback === null) {
    return h.section
      .class("deck")
      .attrs({ id: "packet-bus", "aria-label": "Packet bus" })
      .children(
        BusFollow(h, { key: "follow", props: { tick: 0, ticks: 0 } }),
        h.p
          .class("deck-empty")
          .children(
            options.waiting
              ? "Testing promise timings with ForkScript…"
              : options.failed
                ? options.edited
                  ? "No replay available: the edited PR failed."
                  : "No replay available: the run failed."
                : "No replay available."
          )
      )
  }
  const { tick, ticks, run, camera, event } = playback
  const atStart = tick === 0
  const atEnd = tick >= ticks
  const branches = camera.schedules.length > 1
  const spans = spansOf(run.trace)
  return h.section
    .class("deck")
    .attrs({ id: "packet-bus", "aria-label": "Packet bus", "data-waiting": String(options.waiting) })
    .children(
      BusFollow(h, { key: "follow", props: { tick, ticks } }),
      h.div.class("transport").children(
        h.div
          .class("transport-buttons")
          .attrs({ role: "group", "aria-label": "Transport" })
          .children(
            TransportButton(h, {
              id: "step-first",
              label: "First step",
              text: "|<",
              message: AppMessage.ClickedFirstStep(),
              disabled: atStart,
            }),
            TransportButton(h, {
              id: "step-back",
              label: "Previous step",
              text: "−1",
              message: AppMessage.ClickedPreviousStep(),
              disabled: atStart,
            }),
            playing
              ? TransportButton(h, {
                  id: "transport-play",
                  label: "Pause",
                  text: "⏸",
                  message: AppMessage.ClickedPause(),
                  disabled: false,
                  play: true,
                })
              : TransportButton(h, {
                  id: "transport-play",
                  label: "Play",
                  text: "▶",
                  message: AppMessage.ClickedPlay(),
                  disabled: ticks === 0,
                  play: true,
                }),
            TransportButton(h, {
              id: "step-next",
              label: "Next step",
              text: "+1",
              message: AppMessage.ClickedNextStep(),
              disabled: atEnd,
            }),
            TransportButton(h, {
              id: "step-last",
              label: "Last step",
              text: ">|",
              message: AppMessage.ClickedLastStep(),
              disabled: atEnd,
            })
          ),
        // While a replay plays, the timecode changes every beat: it stays quiet, and speaks again when paused.
        h.div
          .class("timecode")
          .attrs({ id: "timecode", role: "status", "aria-live": playing ? "off" : "polite" })
          .children(
            h.span.class("timecode-label").children("STEP"),
            h.span.class("timecode-value").children(`${pad2(tick)} / ${pad2(ticks)}`)
          ),
        ExplainTrigger(h, {
          topic: "controls",
          active: options.explainTopic === "controls",
          label: "Explain replay controls and timing variants",
        }),
        h.div.class("deck-cam").children(
          h.span.class("deck-cam-id", `is-${camera.verdict}`).children(camera.id),
          // With the pill strip shown, the lit pill is the selected timing: no second copy here.
          !branches &&
            h.span
              .class("deck-cam-sched")
              .children(`${capped ? "Run" : "Timing"} 1 of 1 · ${ticks} ${ticks === 1 ? "step" : "steps"}`),
          run.traceCapped &&
            h.span
              .class("trace-capped")
              .attr("id", "trace-capped")
              .attr("title", "This run's steps hit the 160-step cap; its last step is the page it ended on.")
              .children("STEPS CAPPED")
        ),
        branches &&
          h.div
            .class("variants")
            .attrs({
              role: "group",
              "aria-label": capped
                ? `${camera.schedules.length} recorded runs end on this page`
                : `${camera.schedules.length} promise timings end on this page`,
            })
            .children(
              h.span
                .class("variants-label")
                .attr(
                  "title",
                  capped
                    ? "Recorded runs that end on this page (capped runs aren't grouped)"
                    : "Distinct promise timings that end on this page"
                )
                .children(`${capped ? "RUNS" : "TIMINGS"} (${camera.schedules.length})`),
              h.div.class("variants-scroll").children(
                camera.schedules.map((variant, index) => {
                  const label = capped
                    ? `Recorded run ${index + 1} of ${camera.schedules.length} · ${variant.trace.length} ${variant.trace.length === 1 ? "step" : "steps"}`
                    : `Promise timing ${index + 1} of ${camera.schedules.length} · ${variant.trace.length} ${variant.trace.length === 1 ? "step" : "steps"}`
                  return h.button
                    .class("variant-pill", index === playback.scheduleIndex && "is-on")
                    .key(`v${index}`)
                    .attrs({
                      type: "button",
                      "aria-pressed": index === playback.scheduleIndex ? "true" : "false",
                      "aria-label": label,
                      title: label,
                      "data-variant": String(index),
                    })
                    .on("click", AppMessage.ClickedScheduleVariant({ index }))
                    .children(`#${index + 1}`)
                })
              )
            ),
        h.div.class("bus-legend-wrap").children(
          h.p
            .class("bus-legend")
            .attr("aria-label", "Glyph legend")
            .children(
              legend.map(([kind, name], index) =>
                h.span
                  .class("legend-item", `k-${kind}`)
                  .key(kind)
                  .children(
                    index > 0 && h.span.class("legend-sep").attr("aria-hidden", "true").children("·"),
                    h.span.class("legend-glyph").attr("aria-hidden", "true").children(glyph[kind]),
                    ` ${name}`
                  )
              )
            ),
          ExplainTrigger(h, {
            topic: "timeline",
            active: options.explainTopic === "timeline",
            label: "Explain the race timeline lanes and symbols",
          })
        )
      ),
      h.div
        .class("bus-lane-key")
        .attr("aria-hidden", "true")
        .children(
          lanes.map((lane, index) =>
            h.span
              .class("bus-key-item", laneClass(index))
              .key(`k${index}`)
              .children(
                h.span.class("lane-tag").children(laneTag(index)),
                h.span.class("bus-key-name").children(lane.label)
              )
          )
        ),
      h.div.class("bus-scroll").children(
        h.div
          .class("bus")
          .attrs({ role: "group", "aria-label": `Packet bus, ${ticks} steps` })
          .style({
            gridTemplateColumns: busColumns(spans, ticks, camera.snapshot._tag),
            // As wide as the steps need and no wider: the bus fills its deck, and scrolls only when they don't fit.
            minWidth: `calc(var(--lane-w) + ${Math.max(1, ticks)} * var(--col-min) + 8px)`,
          })
          .children(
            h.span
              .class("bus-corner")
              .style({ gridColumn: "1", gridRow: "1" })
              .children(
                h.span.class("corner-long").children("LANE / STEP"),
                h.span.class("corner-short").children("LANE")
              ),
            run.trace.map((step) =>
              h.button
                .class(
                  "tick-col",
                  step.tick === tick && "is-now",
                  step.tick > tick && "is-future",
                  step.kind === "fault" && "is-fault"
                )
                .key(`t${step.tick}`)
                .style({ gridColumn: String(step.tick + 1), gridRow: "1" })
                .attrs({
                  type: "button",
                  "aria-label": `Step ${step.tick}: ${step.label}`,
                  "data-tick": String(step.tick),
                })
                .on("click", AppMessage.ClickedStepColumn({ tick: step.tick }))
                .children(pad2(step.tick))
            ),
            lanes.map((lane, index) =>
              h.span
                .class("bus-lane", laneClass(index))
                .key(`lane${index}`)
                .style({ gridColumn: "1", gridRow: String(index + 2) })
                .children(
                  h.span.class("lane-tag").children(laneTag(index)),
                  h.span.class("lane-name").children(lane.label)
                )
            ),
            lanes.map((_, index) =>
              h.span
                .class("bus-rail", laneClass(index))
                .key(`rail${index}`)
                .style({ gridColumn: "2 / -1", gridRow: String(index + 2) })
            ),
            spans.map((span) => BusSpan(h, span, tick, camera.snapshot._tag)),
            run.trace.map((step) => Node(h, step, tick, lanes.length)),
            h.span
              .class("playhead", atStart && "at-zero")
              .attr("aria-hidden", "true")
              .style({ gridColumn: String(Math.max(2, tick + 1)), gridRow: `1 / span ${lanes.length + 1}` })
          )
      ),
      h.p.class("bus-scroll-hint").attr("aria-hidden", "true").children("← Swipe timeline to inspect all steps →"),
      h.input
        .class("scrubber")
        .attrs({
          id: "scrubber",
          type: "range",
          min: "0",
          max: String(ticks),
          step: "1",
          "aria-label": "Scrub through the timing's steps",
          "aria-valuetext": `Step ${tick} of ${ticks}`,
        })
        .disabled(ticks === 0)
        .value(String(tick))
        .on("input", ({ value }) => AppMessage.MovedScrubber({ value })),
      h.p
        .class("callout", event?.kind === "fault" && "is-fault")
        .attrs({ id: "postmortem" })
        .children(
          h.span.class("callout-time").children(`t${pad2(tick)}`),
          event !== null &&
            event.kind !== "cap" &&
            h.span
              .class("callout-lane", laneClass(event.lane))
              .children(`${laneTag(event.lane)} · ${lanes[event.lane]?.label ?? ""}`),
          event !== null && h.span.class("callout-label").children(event.label),
          h.span.class("callout-text").children(calloutOf(playback, lanes)),
          (() => {
            const faults = run.trace.filter((step) => step.kind === "fault")
            const firstFault = faults[0] ?? null
            if (firstFault === null || firstFault.tick === tick) return null
            const multi = faults.length > 1
            return h.button
              .class("callout-jump")
              .attrs({
                id: "jump-to-fault",
                type: "button",
                "aria-label": `Jump to ${multi ? "first " : ""}fault at step ${firstFault.tick}: ${firstFault.label}`,
              })
              .on("click", AppMessage.ClickedStepColumn({ tick: firstFault.tick }))
              .children(`✕ ${multi ? "First fault" : "Fault"} at t${pad2(firstFault.tick)}`)
          })()
        )
    )
}
