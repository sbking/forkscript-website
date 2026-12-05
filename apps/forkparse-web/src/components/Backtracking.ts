import { Component, Mount } from "@effect/ui"
import { Effect, Option, Schema, Stream } from "effect"

/**
 * Plate 04's instruments: the backtracking flame-strip (every explored path as a bar from the fork it resumed at to
 * where it died, with the rewind arc back to the next path's fork), the path inspector the step scrubber drives, the
 * rewind trace, and the exponential scaling chart of branch counts the VM measured on `aⁿ!`.
 */
import type { Frame, RegexPath, RegexReport, ScalingPoint, Telemetry } from "#domain/Parse"
import { RegexPartitionJson } from "#domain/Parse"

import { AppMessage, type ExplainTopic } from "../AppMessage.ts"
import { ExplainButton } from "./Explain.ts"
import { count, type H } from "./Plate.ts"

export interface InlineExplain {
  readonly topic: ExplainTopic
  readonly label: string
  readonly active: boolean
}

const fmt = (n: number) => String(Math.round(n * 10) / 10)

/** The index of the first `k.abort()` frame (a failed path), or 0 when the log has none. */
export const firstAbortStep = (frames: ReadonlyArray<Frame>): number => {
  const index = frames.findIndex((frame) => frame.kind === "abort")
  return index < 0 ? 0 : index
}

/**
 * The frame the inspector shows for the Model's `step`: a negative step is "not chosen yet", which lands on the first
 * `k.abort()`, so the plate opens on a real partition, a crimson action and the cursor at the mismatch.
 */
export const resolveStep = (frames: ReadonlyArray<Frame>, step: number): number =>
  frames.length === 0 ? 0 : step < 0 ? firstAbortStep(frames) : Math.min(step, frames.length - 1)

/**
 * The drawn path a frame belongs to. With every path drawn (`pathStride` 1) it is the path with the frame's own
 * ordinal; with a sample, it is the row for the frame's bucket of `pathStride` paths, the row that stands for them
 * (or, past the last row, the last one).
 */
export const pathForFrame = (paths: ReadonlyArray<RegexPath>, frame: Frame, pathStride: number): number => {
  const stride = Math.max(1, pathStride)
  const bucket = Math.floor(frame.pathIndex / stride)
  let found = -1
  for (let index = 0; index < paths.length; index++) {
    if (Math.floor(paths[index]!.pathIndex / stride) > bucket) break
    found = index
  }
  return found
}

/** The flame strip's geometry: one column per input character, one row per path. */
export const flameGeometry = (input: string, paths: number) => {
  const cells = Math.max(1, input.length)
  const left = 8
  const width = 860
  const cell = (width - left * 2) / cells
  const top = 72
  const bar = Math.max(4, Math.min(10, 240 / Math.max(1, paths)))
  // The active row's band reaches 2.5 past its row: a 6-unit foot keeps it whole with the strip no taller than before.
  return { cells, left, width, cell, top, bar, height: top + paths * bar + 6 }
}

export const FlameStrip = (
  h: H,
  options: {
    readonly regex: RegexReport
    readonly telemetry: Telemetry
    readonly step: number
    readonly explain?: InlineExplain | undefined
  }
) => {
  const { regex, telemetry } = options
  const g = flameGeometry(regex.input, regex.paths.length)
  const x = (pos: number) => g.left + Math.min(pos, g.cells) * g.cell
  const sampled = regex.pathStride > 1
  const hasSampledMatch = sampled && regex.paths.some((path) => path.matched)
  const current = regex.frames.length === 0 ? undefined : regex.frames[resolveStep(regex.frames, options.step)]
  const activePath = current === undefined ? -1 : pathForFrame(regex.paths, current, regex.pathStride)
  const cells = regex.input.split("").map((char, index) => {
    // A match ends the search where it ends: what lies past it was never a mismatch, only unexamined.
    const state = regex.matched
      ? index < regex.matchEnd
        ? "matched"
        : "idle"
      : index < regex.reach
        ? "reached"
        : index === regex.reach
          ? "mismatch"
          : "idle"
    return h.g
      .class("cell", `cell-${state}`)
      .attr("data-cell", String(index))
      .children(
        h.rect.attrs({ x: fmt(x(index) + 1), y: "4", width: fmt(g.cell - 2), height: "42" }),
        h.svgText.attrs({ x: fmt(x(index) + g.cell / 2), y: "33", "text-anchor": "middle" }).children(char)
      )
  })
  const bars = regex.paths.map((path, index) => {
    const y = g.top + index * g.bar
    const from = Math.max(0, path.fork)
    const next = regex.paths[index + 1]
    // A rewind arc joins a path to the very next one only when every path is drawn: with a sample, the next row stands
    // for the next `pathStride` paths, and an arc would claim a rewind that never happened.
    const arc =
      sampled || next === undefined
        ? null
        : (() => {
            const x1 = x(path.end)
            const x2 = x(Math.max(0, next.fork))
            const y2 = y + g.bar
            return `M ${fmt(x1)} ${fmt(y + g.bar / 2)} C ${fmt(x1 + 10)} ${fmt(y + g.bar * 1.6)} ${fmt(x2 - 14)} ${fmt(
              y2 + g.bar * 0.2
            )} ${fmt(x2)} ${fmt(y2 + g.bar / 2)}`
          })()
    const active = index === activePath
    // A path that died where it forked has a bar too short to hold both marks: the fork tick steps left of the fork
    // and the dead-end tick right of the mismatch, so the blue and the red never share a pixel.
    const tight = x(path.end) - x(from) < 4
    const forkWidth = active ? 4 : 2.5
    return h.g
      .class("flame-path", path.matched ? "is-match" : "is-dead", active && "is-active")
      .attrs({
        "data-path": String(index),
        "data-path-index": String(path.pathIndex),
      })
      .children(
        // The current step's row sits on a full-width cobalt band, so its black bar reads at any size.
        active &&
          h.rect
            .class("flame-active-bg")
            .attrs({ x: "0", y: fmt(y - 2.5), width: String(g.width), height: fmt(g.bar + 5) }),
        // The prefix the path inherited through the fork's copy-on-write world: never re-run.
        from > 0 &&
          h.line
            .class("flame-prefix")
            .attrs({ x1: fmt(x(0)), y1: fmt(y + g.bar / 2), x2: fmt(x(from)), y2: fmt(y + g.bar / 2) }),
        h.rect.class("flame-bar").attrs({
          x: fmt(x(from)),
          y: fmt(active ? y - 1 : y + 1),
          width: fmt(Math.max(2, x(path.end) - x(from))),
          height: fmt(active ? g.bar + 2.5 : Math.max(2, g.bar - 2)),
        }),
        // A path with no fork (`fork` is -1) started the search: no fork tick, since nothing forked it.
        path.fork >= 0 &&
          h.rect.class("flame-fork").attrs({
            x: fmt(tight ? x(from) - 1 - forkWidth : x(from) - 1),
            y: fmt(active ? y - 2 : y),
            width: String(forkWidth),
            height: fmt(active ? g.bar + 4.5 : g.bar),
          }),
        arc !== null && h.path.class("flame-rewind").attrs({ d: arc }),
        // Sampled: where this row's path died and its k.abort() rewind began, with no claim about the next row.
        sampled &&
          !path.matched &&
          h.rect.class("flame-tick").attrs({
            x: fmt(tight ? x(path.end) - 0.5 : x(path.end) - 1),
            y: fmt(y),
            width: tight ? "3" : "2.5",
            height: fmt(g.bar),
          })
      )
  })
  const cursor = current === undefined ? null : x(current.pos)
  return h.figure.class("flame").children(
    h.figcaption
      .class("flame-head")
      .children(
        h.span
          .class("fig-caption")
          .children(
            h.span.class("fig-num").children("FIG. 04.A"),
            " · FLAME-STRIP · ",
            count(regex.paths.length),
            " / ",
            count(telemetry.branches),
            " PATHS",
            sampled ? ` (1 IN ${count(regex.pathStride)})` : ""
          ),
        options.explain !== undefined && ExplainButton(h, { ...options.explain, compact: true })
      ),
    h.div.class("flame-scroll").children(
      h.svg
        .class("flame-svg")
        .attrs({
          id: "flame-strip",
          viewBox: `0 0 ${g.width} ${fmt(g.height)}`,
          role: "img",
          "aria-label": `Backtracking flame strip: ${regex.paths.length} explored paths of /${regex.pattern}/`,
        })
        .children(
          h.g.class("cells").children(cells),
          h.g.class("paths").children(bars),
          cursor !== null &&
            h.line.class("flame-cursor").attrs({ x1: fmt(cursor), y1: "0", x2: fmt(cursor), y2: fmt(g.height) })
        )
    ),
    sampled &&
      h.p
        .class("flame-note")
        .attr("id", "flame-note")
        .children(
          // A sample keeps each bucket's deepest rewind, plus the match when there is one: say so only when it is drawn.
          hasSampledMatch
            ? `Showing ${count(regex.paths.length)} of ${count(telemetry.branches)} paths (buckets of up to ${count(
                regex.pathStride
              )}): each bucket shows the match if it contains one, otherwise its deepest rewind. `
            : `Showing ${count(regex.paths.length)} deepest-rewind paths (1 per ${count(regex.pathStride)}). `,
          hasSampledMatch
            ? "Grey prefixes are inherited through forks without re-running; green marks the match and red marks work down to a mismatch."
            : "Grey prefixes are inherited through forks without re-running; red bars mark new work down to the mismatch."
        ),
    h.p
      .class("legend")
      .children(
        activePath >= 0 &&
          h.span.class("key key-active").children(sampled ? "sampled path for current step" : "current step's path"),
        h.span.class("key key-bar").children("dead-end path"),
        telemetry.forks > 0 && h.span.class("key key-fork").children("fork"),
        sampled
          ? h.span.class("key key-tick").children("rewind point")
          : h.span.class("key key-rewind").children("rewind to the next path"),
        h.span.class("key key-prefix").children("inherited prefix, never re-run")
      )
  )
}

/** A quantifier fork's two alternatives, in words. */
const quantifierMove = (label: string, alt: number): string =>
  label.endsWith("?")
    ? alt === 0
      ? "greedy, take it"
      : "skip it"
    : alt === 0
      ? "greedy, take one more"
      : "give back, stop"

/** The frame the scrubber shows, in words. */
export const describeFrame = (frame: Frame): string => {
  switch (frame.kind) {
    case "resume":
      return `fork at ${frame.label}: ${
        frame.op === "quantifier" ? quantifierMove(frame.label, frame.alt) : `try option ${frame.alt + 1}`
      }`
    case "abort":
      return `dead end: ${frame.label}, rewind`
    case "match":
      return "the pattern matched"
    case "cut":
      // Why the handler stopped trying this fork's options: the first match ended the search, or the cap did.
      return frame.partition === "matched"
        ? `matched: skipped untried options for ${frame.label}`
        : `branch cap: stopped untried options for ${frame.label}`
  }
}

const decodePartition = Schema.decodeUnknownOption(RegexPartitionJson)

/**
 * A partition as the inspector prints it: each of group 1's captures as `group 1: "aaa"`, and a group the cursor is
 * still inside marked open. A pattern without groups reads as the text matched so far. Each capture prints as a JSON
 * string, so a captured quote or backslash is escaped and `a", "b` reads as one capture, never two; `(` and `)` print as
 * themselves. The inspector and trace keep runs of spaces (`white-space: pre-wrap`), so `a  b` shows both spaces.
 */
export const formatPartition = (partition: string): string => {
  if (partition === "") return "(empty)"
  if (partition === "matched" || partition === "branch_cap")
    return partition === "matched" ? "first match found" : "branch cap"
  return Option.match(decodePartition(partition), {
    onNone: () => partition,
    onSome: (decoded) =>
      "plain" in decoded
        ? `matched so far: ${JSON.stringify(decoded.plain)}`
        : decoded.groups.length === 0
          ? "(empty)"
          : `group 1: ${decoded.groups.map((group) => `${JSON.stringify(group.text)}${group.open ? " (open)" : ""}`).join(", ")}`,
  })
}

/**
 * The operation a trace row shows, as a verb: a quantifier's option 0 is `greedy` (take one more) and option 1 `give
 * back` (`skip` on `?`, which took nothing); an alternation's options are `alt 1`, `alt 2`, ….
 */
export const traceOp = (frame: Frame): string => {
  switch (frame.kind) {
    case "resume":
      return frame.op === "quantifier"
        ? frame.alt === 0
          ? "greedy"
          : frame.label.endsWith("?")
            ? "skip"
            : "give back"
        : `alt ${frame.alt + 1}`
    case "abort":
      return "rewind"
    case "cut":
      return "cut"
    case "match":
      return "match"
  }
}

/**
 * Marks a scrolling list's frame (the trace's, or the readings') with whether rows still sit below the box's bottom
 * edge (`data-overflow`), so the bottom fade and the "scroll for more" footer show only while there is more to scroll
 * to: scrolled to the end, the last row is whole and uncovered. `data-scrolls` says whether the rows run past the box
 * at all, so the footer keeps its line (blank) at the end and nothing under the list moves.
 */
export const markOverflow = (list: HTMLElement) => {
  const wrap = list.parentElement
  if (wrap === null) return
  const moreBelow = String(list.scrollTop + list.clientHeight < list.scrollHeight - 2)
  const scrolls = String(list.scrollHeight > list.clientHeight + 2)
  if (wrap.dataset["overflow"] !== moreBelow) wrap.dataset["overflow"] = moreBelow
  if (wrap.dataset["scrolls"] !== scrolls) wrap.dataset["scrolls"] = scrolls
}

/**
 * Keeps the trace's current row in view inside the trace's own scroll box (never scrolling the page): on mount, and
 * each time the step moves. The row lands near the middle of the box's clear part (above the bottom fade, while one
 * shows), whole, with the box's top on a row's top edge, so no half row hangs under the tabs. On each of those, and on
 * a resize or a scroll, it measures whether rows remain below the box.
 */
export const FollowCurrentStep = Mount.make(
  "FollowCurrentStep",
  { args: { step: Schema.Int, rows: Schema.Int } },
  (list: HTMLElement, _args, changes) => {
    const measure = () => markOverflow(list)
    const reveal = () =>
      Effect.sync(() => {
        measure()
        const row = list.querySelector<HTMLElement>(".is-current")
        if (row === null) return
        const box = list.getBoundingClientRect()
        const at = row.getBoundingClientRect()
        // The box's clear part: its height less the bottom fade, which shows only while rows remain below.
        const wrap = list.parentElement
        const after = wrap === null ? null : getComputedStyle(wrap, "::after")
        const fade =
          after === null || after.content === "none" || after.content === "normal" ? 0 : parseFloat(after.height) || 0
        const clear = Math.max(at.height, box.height - fade)
        const margin = Math.min(at.height * 2, (clear - at.height) / 2)
        if (at.top < box.top + margin || at.bottom > box.top + clear) {
          // The row's own top in the list, and the scroll that would centre it in the clear part.
          const rowTop = list.scrollTop + at.top - box.top - list.clientTop
          const target = rowTop - (clear - at.height) / 2
          // The row top nearest that scroll that still shows the current row whole above the fade.
          let snapped: number | null = null
          let fallback = 0
          for (const child of Array.from(list.children)) {
            const top = list.scrollTop + child.getBoundingClientRect().top - box.top - list.clientTop
            if (top <= target) fallback = top
            const whole = rowTop >= top && rowTop + at.height <= top + clear
            if (whole && (snapped === null || Math.abs(top - target) < Math.abs(snapped - target))) snapped = top
          }
          list.scrollTop = snapped ?? fallback
          measure()
        }
      })
    return Effect.sync(() => {
      list.addEventListener("scroll", measure, { passive: true })
      window.addEventListener("resize", measure, { passive: true })
    }).pipe(
      Effect.andThen(reveal()),
      // A new step's row is drawn after its args arrive: look once the render has landed.
      Effect.andThen(Stream.runForEach(changes, () => Effect.andThen(Effect.sleep("20 millis"), reveal()))),
      Effect.ensuring(
        Effect.sync(() => {
          list.removeEventListener("scroll", measure)
          window.removeEventListener("resize", measure)
        })
      ),
      Effect.as(Component.noop)
    )
  }
)

export const StepInspector = (
  h: H,
  options: { readonly regex: RegexReport; readonly step: number; readonly explain?: InlineExplain | undefined }
) => {
  const frames = options.regex.frames
  if (frames.length === 0) return h.p.class("plate-empty").children("No frames recorded.")
  const step = resolveStep(frames, options.step)
  const frame = frames[step]!
  const char = options.regex.input[frame.pos]
  const firstAbort = firstAbortStep(frames)
  const go = (index: number) => AppMessage.MovedStepScrubber({ value: String(index) })
  return h.section
    .class("inspector")
    .attrs({ "aria-label": "Step scrubber and path inspector" })
    .children(
      h.div
        .class("inspector-head")
        .children(
          h.h3.class("micro").children("STEP SCRUBBER · PATH INSPECTOR"),
          options.explain !== undefined && ExplainButton(h, { ...options.explain, compact: true })
        ),
      h.div.class("scrub-row").children(
        h.button
          .class("btn", "btn-square")
          .attrs({ id: "step-prev", type: "button", "aria-label": "Previous step" })
          .disabled(step === 0)
          .on("click", go(step - 1))
          .children("‹"),
        h.input
          .class("scrubber")
          .attrs({
            id: "step-scrubber",
            type: "range",
            min: "0",
            max: String(frames.length - 1),
            step: "1",
            "aria-label": "Step through the search, fork by fork",
          })
          .value(String(step))
          .on("input", ({ value }) => AppMessage.MovedStepScrubber({ value })),
        h.button
          .class("btn", "btn-square")
          .attrs({ id: "step-next", type: "button", "aria-label": "Next step" })
          .disabled(step >= frames.length - 1)
          .on("click", go(step + 1))
          .children("›"),
        h.button
          .class("btn", "btn-abort")
          .attrs({ id: "step-first-abort", type: "button" })
          .disabled(step === firstAbort || frames[firstAbort]?.kind !== "abort")
          .on("click", go(firstAbort))
          .children("First dead end")
      ),
      h.p
        .class("step-count")
        .attr("id", "step-count")
        .children(
          "STEP ",
          count(frame.step + 1),
          " / ",
          count(options.regex.frameTotal),
          options.regex.frameTotal > frames.length ? ` · first ${count(frames.length)} logged` : ""
        ),
      h.dl
        .class("frame")
        .attr("id", "frame-inspector")
        .children(
          h.dt.children("PATH"),
          h.dd.children(`#${count(frame.pathIndex + 1)}`),
          h.dt.children("CURSOR"),
          h.dd.children(`pos ${frame.pos} (${char === undefined ? "end" : `'${char}'`})`),
          h.dt.children("PARTITION"),
          h.dd.class("mono", "partition-text").children(formatPartition(frame.partition)),
          h.dt.children("ACTION"),
          h.dd.class("mono", `action-${frame.kind}`).children(describeFrame(frame))
        )
    )
}

/**
 * Trace rows the server assumes overflow the box, before the page measures it: more than this many always do. The
 * page then marks the frame from the rows it actually drew, so a trace that fits never claims more to scroll to.
 */
export const TRACE_FIT_ROWS = 12

/**
 * The handler's log, row by row, in a bounded box that keeps the current row in view. When its rows run past the box
 * (`data-overflow`, measured once mounted), the last visible rows fade under a footer that says the trace scrolls.
 */
export const RewindTrace = (h: H, options: { readonly regex: RegexReport; readonly step: number }) => {
  const rows = options.regex.frames.length
  return h.div
    .class("trace-wrap")
    .attrs({
      "data-overflow": String(rows > TRACE_FIT_ROWS),
      "data-scrolls": String(rows > TRACE_FIT_ROWS),
    })
    .children(
      TraceList(h, options),
      // Drawn for any trace, shown only while `data-overflow` is "true" (and kept as a blank line at the end of a long one).
      rows > 0 &&
        h.p
          .class("trace-cue")
          .attr("id", "trace-cue")
          .children(`${count(rows)} steps · scroll for more`)
    )
}

const TraceList = (h: H, options: { readonly regex: RegexReport; readonly step: number }) => {
  const { frames, frameTotal } = options.regex
  const current = resolveStep(frames, options.step)
  return h.ol
    .class("trace")
    .attrs({
      id: "rewind-trace",
      "aria-label":
        frameTotal > frames.length
          ? `Rewind trace: first ${count(frames.length)} of ${count(frameTotal)} steps`
          : "Rewind trace: every fork and dead end",
    })
    .onMount(FollowCurrentStep({ step: current, rows: frames.length }))
    .children(
      options.regex.frames.map((frame, index) =>
        h.li
          .class("trace-row", `trace-${frame.kind}`, index === current && "is-current")
          .key(`f${frame.step}`)
          .children(
            h.button
              .class("trace-pick")
              .attrs({
                type: "button",
                "data-step": String(index),
                "aria-current": index === current ? "step" : "false",
                "aria-label": `Inspect step ${frame.step + 1}: ${describeFrame(frame)}`,
              })
              .on("click", AppMessage.MovedStepScrubber({ value: String(index) }))
              .children(
                h.span.class("trace-step").children(String(frame.step + 1).padStart(4, "0")),
                h.span.class("trace-op").children(traceOp(frame)),
                h.span.class("trace-pos").children(`pos ${frame.pos}`),
                h.span
                  .class("trace-note")
                  .children(
                    frame.kind === "resume" || frame.kind === "cut"
                      ? frame.kind === "cut"
                        ? describeFrame(frame)
                        : frame.label
                      : frame.partition === ""
                        ? frame.label
                        : `${frame.label} · ${formatPartition(frame.partition)}`
                  )
              )
          )
      )
    )
}

// ---------------------------------------------------------------------------------------------------------------
// The scaling chart
// ---------------------------------------------------------------------------------------------------------------

export const ScalingChart = (
  h: H,
  options: {
    readonly active: ReadonlyArray<ScalingPoint>
    readonly linear: ReadonlyArray<ScalingPoint>
    readonly pattern: string
    readonly cap: number
    readonly n: number | null
    readonly explain?: InlineExplain | undefined
  }
) => {
  const width = 860
  const height = 230
  const left = 58
  const right = 220
  const top = 18
  const bottom = 34
  const ns = options.active.map((point) => point.n)
  const minN = Math.min(...ns)
  const maxN = Math.max(...ns)
  const x = (n: number) => left + ((n - minN) / Math.max(1, maxN - minN)) * (width - left - right)
  const y = (v: number) => top + (1 - Math.min(v, options.cap) / options.cap) * (height - top - bottom)
  const line = (points: ReadonlyArray<ScalingPoint>) =>
    points.map((point, index) => `${index === 0 ? "M" : "L"} ${fmt(x(point.n))} ${fmt(y(point.branches))}`).join(" ")
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(options.cap * f))
  // The active pattern explores exactly what the linear one does (it is a+$, or behaves like it): one curve.
  const same =
    options.active.length === options.linear.length &&
    options.active.every((point, index) => point.branches === options.linear[index]?.branches)
  const lastActive = options.active[options.active.length - 1]
  const lastLinear = options.linear[options.linear.length - 1]
  const labelX = width - right + 10
  const linearY = lastLinear === undefined ? 0 : y(lastLinear.branches) + 4
  // Two labels never share a baseline: the active one moves up when the curves end close together.
  const activeY = lastActive === undefined ? 0 : Math.min(y(lastActive.branches) + 4, linearY - 16)
  // Another pattern on the same curve matched a+$'s counts on these seven inputs: that is no proof it is O(n).
  const shared = same && options.pattern !== "a+$"
  const linearLabel = shared
    ? `/${options.pattern}/ & /a+$/`
    : same
      ? "/a+$/ · linear O(n)"
      : `/a+$/ ${lastLinear === undefined ? "" : count(lastLinear.branches)} · O(n)`
  return h.figure
    .class("scaling")
    .attr("id", "scaling")
    .children(
      h.figcaption
        .class("scaling-head")
        .children(
          h.span
            .class("fig-caption")
            .children(
              h.span.class("fig-num").children("FIG. 04.B"),
              " · EXPONENTIAL SCALING · BRANCHES EXPLORED ON aⁿ!"
            ),
          options.explain !== undefined && ExplainButton(h, { ...options.explain, compact: true })
        ),
      h.div.class("flame-scroll").children(
        h.svg
          .class("scaling-svg")
          .attrs({
            id: "scaling-chart",
            viewBox: `0 0 ${width} ${height}`,
            role: "img",
            "aria-label": shared
              ? `Branches explored for n = ${minN} to ${maxN}: /${options.pattern}/ explores the same branch counts as /a+$/ on these inputs`
              : same
                ? `Branches explored for n = ${minN} to ${maxN}: /a+$/ grows linearly`
                : `Branches explored for n = ${minN} to ${maxN}: /${options.pattern}/ against /a+$/`,
          })
          .children(
            ticks.map((tick) =>
              h.g
                .class("grid")
                .key(`t${tick}`)
                .children(
                  h.line.attrs({ x1: fmt(left), y1: fmt(y(tick)), x2: fmt(width - right), y2: fmt(y(tick)) }),
                  h.svgText
                    .class("axis-label")
                    .attrs({ x: fmt(left - 8), y: fmt(y(tick) + 4), "text-anchor": "end" })
                    .children(count(tick))
                )
            ),
            h.line
              .class("cap-rule")
              .attrs({ x1: fmt(left), y1: fmt(y(options.cap)), x2: fmt(width - right), y2: fmt(y(options.cap)) }),
            ns.map((n) =>
              h.svgText
                .class("axis-label", options.n === n && "is-current")
                .key(`n${n}`)
                .attrs({
                  x: fmt(x(n)),
                  y: fmt(height - 12),
                  "text-anchor": "middle",
                })
                .children(String(n))
            ),
            options.n !== null &&
              options.n >= minN &&
              options.n <= maxN &&
              h.line
                .class("n-rule")
                .attrs({ x1: fmt(x(options.n)), y1: fmt(top), x2: fmt(x(options.n)), y2: fmt(height - bottom) }),
            h.path.class("series series-linear").attrs({ d: line(options.linear) }),
            !same && h.path.class("series series-active").attrs({ d: line(options.active) }),
            !same &&
              options.active.map((point) =>
                h.circle
                  .class("dot dot-active", point.capped && "is-capped")
                  .key(`a${point.n}`)
                  .attrs({
                    cx: fmt(x(point.n)),
                    cy: fmt(y(point.branches)),
                    r: "4",
                    "data-n": String(point.n),
                    "data-branches": String(point.branches),
                  })
              ),
            options.linear.map((point) =>
              h.circle
                .class("dot dot-linear")
                .key(`l${point.n}`)
                .attrs({ cx: fmt(x(point.n)), cy: fmt(y(point.branches)), r: "3" })
            ),
            !same &&
              lastActive !== undefined &&
              h.svgText
                .class("series-label series-label-active")
                .attrs({ x: fmt(labelX), y: fmt(activeY) })
                .children(`/${options.pattern}/ ${lastActive.capped ? "≥ " : ""}${count(lastActive.branches)}`),
            lastLinear !== undefined &&
              h.svgText
                .class("series-label series-label-linear")
                .attrs({ x: fmt(labelX), y: fmt(shared ? linearY - 14 : linearY) })
                .children(linearLabel),
            shared &&
              lastLinear !== undefined &&
              h.svgText
                .class("series-note")
                .attr("id", "scaling-shared-note")
                .attrs({ x: fmt(labelX), y: fmt(linearY) })
                .children("same branch counts on these inputs")
          )
      )
    )
}
