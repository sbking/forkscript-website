import { Component, Mount } from "@effect/ui"
import type { Html } from "@effect/ui/html"
/**
 * The swimlane: one column per actor, one row per trace event. Steps are cards in their actor's lane, with their
 * payload on a line of its own; scheduler, choice and async decisions and the failure are full-width
 * banners. A step's card doesn't repeat the watched state: it is taken as the step is logged, before the step's own
 * writes, so a card would credit one step with the state another made. The failure banner, the passing
 * verdict and the inspector's watched state show it where it is true. The selected row follows clicks, Enter or Space on a focused row, and ←/→, and drives the inspector and
 * the editor's line mark. Only the selected row is in the Tab order. The swimlane's scroll area keeps the selected row
 * in view: on load, which opens on the trace's last event, and whenever the selection moves.
 *
 * A passing path ends on a verdict row of its own: that every path passed (or that this one did), and the watched
 * state where the path ended, after its last step ran. A trace the search's budget cut off is a bounded trace, and
 * one `m.assume()` discarded is a pruned trace: neither gets a verdict row, and the label says which. The label shows
 * over an empty trace too, above the message that says why it has no steps.
 *
 * Every row is a whole number of 24px lines, its text on the page's baseline grid, so the rows scroll in whole lines
 * and meet the sticky lane header at its hairline. Once the rows scroll under it, the header says earlier steps are
 * above, as a button that scrolls back to the first step.
 *
 * On a phone the lanes fold into one column: each step is a full-width card that names its actor in its lane color,
 * so nothing is squeezed into a quarter of the screen.
 *
 * It draws the swimlane tab's content; the studio's `Tabs` draw the panel around it.
 */
import { formatSnapshotValue, type SpineData, type TraceEvent } from "@forkscript-website/forkcheck-core"
import { Effect } from "effect"

import { EXPLAIN_SWIMLANE } from "#domain/ExplainContent"
import {
  actorsOfTrace,
  failureAriaLabelOf,
  failureLabelOf,
  failureOriginOf,
  laneToneOf,
  type TraceOutcome,
} from "#domain/StudioState"

import { ExplainPopover } from "./Explain.ts"
import { snapshotFields } from "./LeafInspector.ts"

export interface SwimlaneViewOptions<M> {
  readonly trace: ReadonlyArray<TraceEvent>
  /**
   * The model source the trace was checked against: the failure banner says what raised the failure from the line it
   * was recorded on, an assertion, the scheduler's deadlock, or only that the branch failed.
   */
  readonly source: string
  readonly selectedStep: number
  /** How the trace ended: on a failure, a passing path, or where the search's budget stopped it. */
  readonly outcome: TraceOutcome
  /** How the shown path ended, and the watched state there: a passing path ends on a verdict row. */
  readonly terminal?: SpineData["terminal"] | null
  /**
   * How many paths passed, when the search explored every path and each passed; `null` when it found a failure
   * elsewhere or stopped at its budget.
   */
  readonly verifiedPaths?: number | null
  /**
   * Whether the search stopped at its budget: a path that passed is then only this path, never a claim that every
   * path was explored.
   */
  readonly budgetReached?: boolean
  /**
   * Whether the search also discarded paths at an `m.assume`: then the passing paths are not every path it explored,
   * and the banner counts them as the completed ones.
   */
  readonly assumptionsPruned?: boolean
  /** Whether a check finished with a verdict: then an empty trace still carries the label saying how it ended. */
  readonly checked?: boolean
  /**
   * Whether the editor holds an edit whose own result hasn't landed (unchecked, or a check still on its way): the trace
   * is the previous run's, so a passing path never reads as the edit verified.
   */
  readonly unchecked?: boolean
  /** Shown instead of the swimlane when there is no trace: a failure, a pass with no logged steps, or a bounded search. */
  readonly emptyMessage: string
  readonly onSelectStep: (index: number) => M
  readonly explainOpen?: boolean
  readonly onOpenExplain?: M
  readonly onCloseExplain?: M
}

/** The swimlane scrolls in whole lines, so its sticky lane header stays on the 24px grid as the rows pass under it. */
const LINE = 24

/**
 * Scrolls `container` the least whole number of 24px lines that shows `row` below its sticky lane header, then onto a
 * row's edge: a row the header would cut (a two-line card, say) shows whole when `row` still fits below it, else goes
 * wholly under the header. Every row is whole lines tall, so a row's edge is a whole-line scroll too. Only the
 * container moves, never the page: a container that doesn't scroll (the phone layout, where the page does) is left
 * alone. The swimlane's bottom padding is what lets the last row show at the last whole line.
 */
export const revealRow = (container: HTMLElement, row: HTMLElement): void => {
  const max = container.scrollHeight - container.clientHeight
  if (max <= 1) return
  const box = container.getBoundingClientRect()
  const rect = row.getBoundingClientRect()
  const current = container.scrollTop
  const head = container.querySelector<HTMLElement>(".swim-head")
  // Where the header's hairline sits once it sticks: rows show from there down.
  const stuck =
    head === null
      ? box.top
      : box.top +
        parseFloat(getComputedStyle(container).paddingTop || "0") +
        parseFloat(getComputedStyle(head).top || "0") +
        head.offsetHeight
  const top = Math.max(box.top, stuck)
  const limit = Math.floor(max / LINE) * LINE
  const wanted =
    rect.top < top
      ? Math.floor((current - (top - rect.top)) / LINE) * LINE
      : rect.bottom > box.bottom
        ? Math.ceil((current + rect.bottom - box.bottom) / LINE) * LINE
        : current
  let next = Math.max(0, Math.min(limit, wanted))
  // Where viewport y (measured now) sits at scroll `at`, and the scroll that puts it on the hairline.
  const at = (y: number, scroll: number) => y + current - scroll
  const onHairline = (y: number) => y + current - top
  const cut = Array.from(row.parentElement?.children ?? []).find((el) => {
    const r = el.getBoundingClientRect()
    return at(r.top, next) < top - 1 && at(r.bottom, next) > top + 1
  })
  if (cut !== undefined) {
    const r = cut.getBoundingClientRect()
    const showWhole = onHairline(r.top)
    const hideWhole = onHairline(r.bottom)
    if (showWhole >= 0 && at(rect.bottom, showWhole) <= box.bottom) next = showWhole
    else if (hideWhole <= limit && at(rect.top, hideWhole) >= top) next = hideWhole
  }
  if (next !== current) container.scrollTop = next
}

/**
 * What the button over scrolled-up rows says: how many numbered steps are above the lane header, or that the trace
 * starts there when only its banners are.
 */
export const earlierLabel = (steps: number): string =>
  steps <= 0 ? "↑ Start of trace" : `↑ ${steps} earlier ${steps === 1 ? "step" : "steps"}`

/** The numbered step rows of `container` scrolled up under its sticky lane header, wholly or in part. */
export const stepsAbove = (container: HTMLElement): number => {
  const head = container.querySelector<HTMLElement>(".swim-head")
  if (head === null) return 0
  const hairline = head.getBoundingClientRect().bottom
  let count = 0
  for (const row of container.querySelectorAll<HTMLElement>(".swim-rows > .swim-row")) {
    if (row.getBoundingClientRect().top < hairline - 1) count++
  }
  return count
}

/**
 * Keeps the selected row in view inside the swimlane's scroll area: once the page is laid out, and whenever the
 * selection moves after, whether playback, the keyboard, the scrubber or a click moved it. It mounts once on a
 * hidden marker beside the rows and watches which row is `aria-current`, and the rows' size, so a step needs no new
 * mount and a reflow (fonts loading, the pane resizing) settles the rows again. It also marks
 * the scroll area `data-scrolled` while rows are scrolled up under the lane header, which then says so, counting
 * the numbered steps above (`↑ 2 earlier steps`), and its button scrolls smoothly back to the top.
 */
export const FollowPlayhead = Mount.make("FollowPlayhead", {}, (marker: HTMLElement) =>
  Effect.callback<typeof Component.noop>(() => {
    const rows = marker.parentElement?.querySelector<HTMLElement>(".swim-rows") ?? null
    const container = marker.closest<HTMLElement>(".view-swimlane")
    if (rows === null || container === null) return
    const marked = () => {
      if (container.scrollTop <= 0) {
        container.removeAttribute("data-scrolled")
        return
      }
      container.setAttribute("data-scrolled", "")
      const button = container.querySelector<HTMLElement>(".swim-earlier")
      if (button === null) return
      const steps = stepsAbove(container)
      const label = earlierLabel(steps)
      if (button.textContent !== label) button.textContent = label
      button.dataset["earlierSteps"] = String(steps)
      button.setAttribute(
        "aria-label",
        steps > 0 ? `Scroll back to the first step: ${label.slice(2)} above` : "Scroll back to the start of the trace"
      )
    }
    // Whether the rows run past the scroll area: a short window's compact layout keeps its bottom slack (the room
    // that lets the last row show on a whole-line scroll) only then, so a trace that fits needs no scrolling at all.
    const overflows = () => {
      const last = container.querySelector<HTMLElement>("#swim-verified") ?? rows.lastElementChild
      const end =
        last === null
          ? 0
          : last.getBoundingClientRect().bottom - container.getBoundingClientRect().top + container.scrollTop
      if (end > container.clientHeight + 1) container.setAttribute("data-overflows", "")
      else container.removeAttribute("data-overflows")
    }
    const follow = () => {
      overflows()
      const row = rows.querySelector<HTMLElement>('[aria-current="step"]')
      if (row !== null) revealRow(container, row)
      marked()
    }
    const frame = typeof requestAnimationFrame === "function" ? requestAnimationFrame(follow) : (follow(), 0)
    const observer = new MutationObserver(follow)
    observer.observe(rows, { subtree: true, attributes: true, attributeFilter: ["aria-current"] })
    // Rows change height as the fonts load and the pane resizes: settle again on a row's edge then.
    const resized = typeof ResizeObserver === "function" ? new ResizeObserver(follow) : null
    resized?.observe(rows)
    container.addEventListener("scroll", marked, { passive: true })
    const toTop = (event: Event) => {
      if (!(event.target instanceof Element) || event.target.closest(".swim-earlier") === null) return
      container.scrollTo({ top: 0, behavior: "smooth" })
    }
    container.addEventListener("click", toTop)
    return Effect.sync(() => {
      observer.disconnect()
      resized?.disconnect()
      container.removeEventListener("scroll", marked)
      container.removeEventListener("click", toTop)
      container.removeAttribute("data-scrolled")
      container.removeAttribute("data-overflows")
      if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame)
    })
  })
)

/**
 * A step's payload as a reader would write it: a flat JSON object such as `{"token": 2}` reads `token: 2`. Anything
 * else is left as it is.
 */
export const formatPayload = (text: string): string => {
  const trimmed = text.trim()
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return text
  try {
    const value: unknown = JSON.parse(trimmed)
    if (typeof value !== "object" || value === null || Array.isArray(value)) return text
    const entries = Object.entries(value)
    if (entries.length === 0) return text
    return entries.map(([key, field]) => `${key}: ${JSON.stringify(field) ?? String(field)}`).join(", ")
  } catch {
    return text
  }
}

/** The watched state a path ended with, one `key: value` per field, or `null` without a snapshot. */
export const finalStateOf = (terminal: SpineData["terminal"] | null | undefined): string | null => {
  const fields = snapshotFields(terminal?.snapshot, null)
  if (fields === null || fields.length === 0) return null
  return fields.map((field) => `${field.key}: ${formatSnapshotValue(field.after)}`).join(" · ")
}

/** The label over the trace: neither a bounded trace nor one `m.assume()` pruned ever reads as passing. */
export const traceLabel: Record<TraceOutcome, string> = {
  fail: "FAILING TRACE",
  pass: "PASSING TRACE",
  truncated: "BOUNDED TRACE",
  pruned: "PRUNED TRACE",
}

const columnsStyle = (count: number) => ({ gridTemplateColumns: `34px repeat(${Math.max(1, count)}, minmax(0, 1fr))` })

/** A trace row: selectable by click, and by Enter or Space while it has focus. */
const rowAttrs = (index: number, selected: boolean, label: string) => ({
  "data-idx": String(index),
  role: "button" as const,
  tabindex: selected ? "0" : "-1",
  "aria-current": selected ? ("step" as const) : undefined,
  "aria-label": label,
})

/** The bar over the trace: how it ended, and (with steps to step through) the arrow keys' hint. */
const SwimBar = <M>(h: Html.H<M>, outcome: TraceOutcome, steppable: boolean, options: SwimlaneViewOptions<M>) =>
  h.div.class("swim-bar").children(
    h.span.class("swim-bar-label").attr("id", "swim-bar-label").children(traceLabel[outcome]),
    h.span.class("swim-bar-right").children(
      steppable && h.span.class("muted", "swim-bar-hint").children("← → to step"),
      options.onOpenExplain !== undefined &&
        options.onCloseExplain !== undefined &&
        ExplainPopover(h, {
          key: "explain-swimlane",
          id: "explain-swimlane",
          open: options.explainOpen === true,
          ariaLabel: "Explain the swimlane trace",
          content: EXPLAIN_SWIMLANE,
          side: "bottom",
          align: "end",
          compact: true,
          onOpen: options.onOpenExplain,
          onClose: options.onCloseExplain,
        })
    )
  )

export const SwimlaneView = <M>(h: Html.H<M>, options: SwimlaneViewOptions<M>) => {
  // A finished check with no logged steps still says how its path ended, above why there is nothing to show. A check
  // still on its way, or one that failed to run, has no path yet: its message stands alone.
  if (options.trace.length === 0) {
    return [
      options.checked === true && SwimBar(h, options.outcome, false, options),
      h.div.class("empty-msg").children(options.emptyMessage),
    ]
  }
  const select = (index: number) => options.onSelectStep(index)
  const onKey =
    (index: number) =>
    ({ key }: { readonly key: string }) =>
      key === "Enter" || key === " " ? select(index) : undefined

  const actors = actorsOfTrace(options.trace)
  let stepNumber = 0
  const rows = options.trace.map((event, index) => {
    const selected = index === options.selectedStep
    switch (event.kind) {
      case "step": {
        stepNumber++
        const tone = laneToneOf(actors, event.actor)
        return h.div
          .key(String(index))
          .class("swim-row", selected && "is-selected")
          .attrs(rowAttrs(index, selected, `Step ${stepNumber}: ${event.actor} ${event.event}`))
          .style(columnsStyle(actors.length))
          .on("click", select(index))
          .on("keydown", onKey(index), { preventDefault: true })
          .children(
            h.div.class("swim-num").children(String(stepNumber)),
            actors.map((actor) =>
              actor !== event.actor
                ? h.div.class("swim-cell", "is-empty").children(h.span.class("swim-wire"))
                : h.div
                    .class("swim-cell")
                    .children(
                      h.div
                        .class("swim-card", tone)
                        .children(
                          h.span.class("swim-card-actor").children(h.i.class("lane-dot"), event.actor),
                          h.div.class("swim-ev").children(event.event),
                          event.detail !== undefined &&
                            h.code
                              .class("swim-detail")
                              .attr("title", formatPayload(event.detail))
                              .children(formatPayload(event.detail))
                        )
                    )
            )
          )
      }
      case "choice":
        return h.div
          .key(String(index))
          .class("swim-banner", "is-choice", selected && "is-selected")
          .attrs(rowAttrs(index, selected, `Choice: ${event.label} = ${event.value}`))
          .on("click", select(index))
          .on("keydown", onKey(index), { preventDefault: true })
          .children(
            h.span.class("pill", "pill-amber").children("CHOICE"),
            h.span.class("banner-text").children(`${event.label} = `, h.strong.children(event.value))
          )
      case "schedule":
        return h.div
          .key(String(index))
          .class("swim-banner", "is-sched", selected && "is-selected")
          .attrs(rowAttrs(index, selected, `Scheduler ran ${event.actor}`))
          .on("click", select(index))
          .on("keydown", onKey(index), { preventDefault: true })
          .children(
            h.span.class("pill", "pill-blue").children("SCHEDULER"),
            h.span
              .class("banner-text")
              .children(
                "ran ",
                h.strong.children(event.actor),
                " ",
                h.span.class("muted").children(`(ready: ${event.readyActors.join(", ")})`)
              )
          )
      case "async":
        return h.div
          .key(String(index))
          .class("swim-banner", "is-sched", selected && "is-selected")
          .attrs(rowAttrs(index, selected, `Async schedule [${event.schedule.join(", ")}] → ${event.value}`))
          .on("click", select(index))
          .on("keydown", onKey(index), { preventDefault: true })
          .children(
            h.span.class("pill", "pill-blue").children("ASYNC SCHEDULE"),
            h.span
              .class("banner-text")
              .children(`[${event.schedule.join(", ")}] → `, h.code.children(formatPayload(event.value)))
          )
      case "assert": {
        const failed = failureLabelOf(failureOriginOf(event, options.trace[index - 1], options.source))
        return h.div
          .key(String(index))
          .class("swim-banner", "is-assert", selected && "is-selected")
          .attrs(rowAttrs(index, selected, failureAriaLabelOf(failed.label, event.message)))
          .on("click", select(index))
          .on("keydown", onKey(index), { preventDefault: true })
          .children(
            h.span.class("pill", "pill-red").children(`✗ ${failed.title}`),
            h.div.class("banner-text").children(
              h.strong.children(event.message),
              (event.snapshot?.diffs ?? []).map((diff, at) => h.div.key(String(at)).class("swim-diff").children(diff))
            )
          )
      }
    }
  })

  const terminal = options.terminal ?? null
  const passed = options.outcome === "pass" && terminal !== null && terminal.kind === "pass"
  const verified = options.verifiedPaths ?? null
  const finalState = passed ? finalStateOf(terminal) : null

  return [
    SwimBar(h, options.outcome, true, options),
    actors.length > 0 &&
      h.div
        .class("swim-head")
        .style(columnsStyle(actors.length))
        .children(
          h.div.class("swim-num").children("#"),
          actors.map((actor) =>
            h.div.key(actor).class("swim-actor", laneToneOf(actors, actor)).children(h.i.class("lane-dot"), actor)
          ),
          // Shown while rows are scrolled up under the header, in its own 24px line under the lanes, clear of the
          // hairline and the first row: a click scrolls back to the first step.
          h.div
            .class("swim-earlier-row")
            .attr("data-rhythm-ignore", "true")
            .children(
              h.button
                .class("swim-earlier")
                .attrs({
                  type: "button",
                  title: "Scroll back to the first step",
                  "aria-label": "Scroll back to the first step",
                })
                .children("↑ earlier steps")
            )
        ),
    h.div.class("swim-rows").attrs({ role: "group", "aria-label": "Trace events" }).children(rows),
    passed &&
      options.unchecked !== true &&
      h.div
        .key("verified")
        .class("swim-banner", "is-verified")
        .attrs({ id: "swim-verified", role: "note" })
        .children(
          h.span
            .class("pill", "pill-green")
            .children(verified !== null ? "✓ VERIFIED" : options.budgetReached === true ? "✓ PATH PASSED" : "✓ PASSED"),
          h.div
            .class("banner-text")
            .children(
              h.strong.children(
                verified !== null
                  ? `All ${verified} ${options.assumptionsPruned === true ? "completed" : "explored"} ${
                      verified === 1 ? "path" : "paths"
                    } satisfied every assertion`
                  : options.budgetReached === true
                    ? "This path satisfied every assertion · Other branches remain unexplored within budget"
                    : "This path satisfied every assertion"
              ),
              finalState !== null &&
                h.div
                  .class("swim-diff", "swim-final")
                  .children(h.span.class("muted").children("Final state: "), finalState)
            )
        ),
    // A soft edge where rows scroll out under the bottom of the pane.
    h.div.key("fade").class("swim-fade").attr("aria-hidden", "true"),
    h.span.key("follow-playhead").class("swim-follow").attr("hidden", "").onMount(FollowPlayhead()),
  ]
}
