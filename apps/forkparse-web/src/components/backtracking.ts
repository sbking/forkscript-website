import { Component, Mount } from "@effect/ui"
import { Effect, Option, Schema, Stream } from "effect"
import { absurd } from "effect/Function"

import type { Frame, RegexPath, RegexReport, ScalingPoint, Telemetry } from "#domain/parse"
import { RegexPartitionJson } from "#domain/parse"

import { AppMessage } from "../app-message.ts"
import { afterPaint, count } from "./plate-format.ts"
import type { H } from "./plate-format.ts"

const fmt = (n: number) => String(Math.round(n * 10) / 10)

export const firstAbortStep = (frames: readonly Frame[]): number => {
  const index = frames.findIndex((frame) => frame.kind === "abort")

  return index === -1 ? 0 : index
}

export const resolveStep = (frames: readonly Frame[], step: number): number =>
  step < 0 ? firstAbortStep(frames) : Math.max(0, Math.min(step, frames.length - 1))

export const pathForFrame = (paths: readonly RegexPath[], frame: Frame, pathStride: number): number => {
  const stride = Math.max(1, pathStride)
  const bucket = Math.floor(frame.pathIndex / stride)
  let found = -1

  for (const [index, path] of paths.entries()) {
    if (Math.floor(path.pathIndex / stride) > bucket) {
      break
    }

    found = index
  }

  return found
}

export const flameGeometry = (input: string, paths: number) => {
  const cells = Math.max(1, input.length)
  const left = 8
  const width = 860
  const cell = (width - left * 2) / cells
  const top = 72
  const bar = Math.max(5, Math.min(10, 176 / Math.max(1, paths)))

  return { cells, left, width, cell, top, bar, height: top + paths * bar + 6 }
}

const stateFor = (regex: RegexReport, index: number) => {
  if (regex.matched) {
    return index < regex.matchEnd ? "matched" : "idle"
  }

  if (index < regex.reach) {
    return "reached"
  }

  return index === regex.reach ? "mismatch" : "idle"
}

export const terminalStep = (regex: RegexReport, path: RegexPath) =>
  regex.frames.findIndex(
    (frame) => frame.pathIndex === path.pathIndex && (frame.kind === "abort" || frame.kind === "match")
  )

const pathLabel = (path: RegexPath) =>
  `Inspect path ${path.pathIndex + 1}, ${path.matched ? "match" : "dead end"} at ${path.end}`

const selectPath = (key: string) => key === "Enter" || key === " "

export const FlameStrip = (
  h: H,
  options: {
    readonly regex: RegexReport
    readonly telemetry: Telemetry
    readonly step: number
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
    const state = stateFor(regex, index)

    return h.g
      .class("cell", `cell-${state}`)
      .attr("data-cell", String(index))
      .children(
        h.rect.attrs({ x: fmt(x(index) + 1), y: "4", width: fmt(g.cell - 2), height: "42" }),
        h.svgText
          .class("cell-character")
          .attrs({ x: fmt(x(index) + g.cell / 2), y: "33", "text-anchor": "middle" })
          .children(char),
        h.line.class("ruler-tick").attrs({ x1: fmt(x(index)), x2: fmt(x(index)), y1: "42", y2: "53" }),
        h.svgText
          .class("cell-index")
          .attrs({ x: fmt(x(index) + g.cell / 2), y: "63", "text-anchor": "middle" })
          .children(String(index)),
        h.line
          .class("ruler-guide")
          .attrs({ x1: fmt(x(index)), x2: fmt(x(index)), y1: fmt(g.top), y2: fmt(g.height - 6) })
      )
  })

  const bars = regex.paths.map((path, index) => {
    const y = g.top + index * g.bar
    const from = Math.max(0, path.fork)
    const next = regex.paths[index + 1]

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
    const tight = x(path.end) - x(from) < 4
    const forkWidth = active ? 4 : 2.5

    const terminal = terminalStep(regex, path)
    const jump = AppMessage.MovedStepScrubber({ value: String(terminal) })

    return h.g
      .class("flame-path", path.matched ? "is-match" : "is-dead", active && "is-active")
      .attrs({
        role: "button",
        tabindex: "0",
        "aria-label": pathLabel(path),
        "aria-pressed": active ? "true" : "false",
        "data-terminal": String(terminal),
        "data-path": String(index),
        "data-path-index": String(path.pathIndex),
      })
      .on("click", jump)
      .on("keydown", ({ key }) => (selectPath(key) ? jump : undefined), { preventDefault: true })
      .children(
        h.rect.class("path-hit").attrs({ x: "0", y: fmt(y), width: String(g.width), height: fmt(g.bar) }),
        active &&
          h.rect
            .class("flame-active-bg")
            .attrs({ x: "0", y: fmt(y - 2.5), width: String(g.width), height: fmt(g.bar + 5) }),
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
        path.fork >= 0 &&
          h.rect.class("flame-fork").attrs({
            x: fmt(tight ? x(from) - 1 - forkWidth : x(from) - 1),
            y: fmt(active ? y - 2 : y),
            width: String(forkWidth),
            height: fmt(active ? g.bar + 4.5 : g.bar),
          }),
        arc !== null && h.path.class("flame-rewind").attrs({ d: arc }),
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
            " · BACKTRACKING · ",
            count(regex.paths.length),
            " / ",
            count(telemetry.branches),
            " PATHS",
            sampled ? ` (1 IN ${count(regex.pathStride)})` : ""
          )
      ),
    h.div.class("flame-scroll").children(
      h.svg
        .class("flame-svg")
        .attrs({
          id: "flame-strip",
          viewBox: `0 0 ${g.width} ${fmt(g.height)}`,
          role: "group",
          "aria-label": `Backtracking trace: ${regex.paths.length} explored paths of /${regex.pattern}/`,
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
          hasSampledMatch
            ? `Each group of up to ${count(regex.pathStride)} paths shows its deepest rewind or its match.`
            : `Each row shows the deepest rewind in a group of ${count(regex.pathStride)} paths.`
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

const quantifierMove = (label: string, alt: number): string => {
  if (label.endsWith("?")) {
    return alt === 0 ? "greedy, take it" : "skip it"
  }

  return alt === 0 ? "greedy, take one more" : "give back, stop"
}

export const describeFrame = (frame: Frame): string => {
  switch (frame.kind) {
    case "resume": {
      return `fork at ${frame.label}: ${
        frame.op === "quantifier" ? quantifierMove(frame.label, frame.alt) : `try option ${frame.alt + 1}`
      }`
    }

    case "abort": {
      return `dead end: ${frame.label}, rewind`
    }

    case "match": {
      return "the pattern matched"
    }

    case "cut": {
      return frame.partition === "matched"
        ? `matched: skipped untried options for ${frame.label}`
        : `branch cap: stopped untried options for ${frame.label}`
    }

    default: {
      return absurd<never>(frame.kind)
    }
  }
}

const decodePartition = Schema.decodeUnknownOption(RegexPartitionJson)

export const formatPartition = (partition: string): string => {
  if (partition === "") {
    return "(empty)"
  }

  if (partition === "matched" || partition === "branch_cap") {
    return partition === "matched" ? "first match found" : "branch cap"
  }

  return Option.match(decodePartition(partition), {
    onNone: () => partition,
    onSome: (decoded) => {
      if ("plain" in decoded) {
        return `matched so far: ${JSON.stringify(decoded.plain)}`
      }

      return decoded.groups.length === 0
        ? "(empty)"
        : `group 1: ${decoded.groups.map((group) => `${JSON.stringify(group.text)}${group.open ? " (open)" : ""}`).join(", ")}`
    },
  })
}

export const traceOp = (frame: Frame): string => {
  switch (frame.kind) {
    case "resume": {
      if (frame.op !== "quantifier") {
        return `alt ${frame.alt + 1}`
      }

      if (frame.alt === 0) {
        return "greedy"
      }

      return frame.label.endsWith("?") ? "skip" : "give back"
    }

    case "abort": {
      return "rewind"
    }

    case "cut": {
      return "cut"
    }

    case "match": {
      return "match"
    }

    default: {
      return absurd<never>(frame.kind)
    }
  }
}

export const markOverflow = (list: HTMLElement) => {
  const wrap = list.parentElement

  if (wrap === null) {
    return
  }

  const moreBelow = String(list.scrollTop + list.clientHeight < list.scrollHeight - 2)
  const scrolls = String(list.scrollHeight > list.clientHeight + 2)

  if (wrap.dataset.overflow !== moreBelow) {
    wrap.dataset.overflow = moreBelow
  }

  if (wrap.dataset.scrolls !== scrolls) {
    wrap.dataset.scrolls = scrolls
  }
}

export const FollowCurrentStep = Mount.make(
  "FollowCurrentStep",
  { args: { step: Schema.Int, rows: Schema.Int } },
  (list: HTMLElement, _args, changes) => {
    const measure = () => {
      markOverflow(list)
    }

    const reveal = () =>
      Effect.sync(() => {
        measure()
        const row = list.querySelector<HTMLElement>(".is-current")

        if (row === null) {
          return
        }

        const box = list.getBoundingClientRect()
        const at = row.getBoundingClientRect()
        const wrap = list.parentElement
        const after = wrap === null ? null : getComputedStyle(wrap, "::after")

        const fade =
          after === null || after.content === "none" || after.content === "normal"
            ? 0
            : Number(after.height.replace("px", "")) || 0

        const clear = Math.max(at.height, box.height - fade)
        const margin = Math.min(at.height * 2, (clear - at.height) / 2)

        if (at.top < box.top + margin || at.bottom > box.top + clear) {
          const rowTop = list.scrollTop + at.top - box.top - list.clientTop
          const target = rowTop - (clear - at.height) / 2
          let snapped: number | null = null
          let fallback = 0

          for (const child of list.children) {
            const top = list.scrollTop + child.getBoundingClientRect().top - box.top - list.clientTop

            if (top <= target) {
              fallback = top
            }

            const whole = rowTop >= top && rowTop + at.height <= top + clear

            if (whole && (snapped === null || Math.abs(top - target) < Math.abs(snapped - target))) {
              snapped = top
            }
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
      Effect.andThen(Stream.runForEach(changes, () => Effect.andThen(afterPaint(list), reveal()))),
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

const go = (index: number) => AppMessage.MovedStepScrubber({ value: String(index) })

export const StepInspector = (h: H, options: { readonly regex: RegexReport; readonly step: number }) => {
  const { frames } = options.regex

  const step = resolveStep(frames, options.step)
  const frame = frames[step]

  if (frame === undefined) {
    return h.p.class("plate-empty").children("No frames recorded.")
  }

  const char = options.regex.input[frame.pos]
  const firstAbort = firstAbortStep(frames)

  return h.section
    .class("inspector")
    .attrs({ "aria-label": "Step scrubber and path inspector" })
    .children(
      h.div.class("inspector-head").children(h.h3.class("micro").children("STEP SCRUBBER · PATH INSPECTOR")),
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
          options.regex.frameTotal > frames.length ? ` · ${count(frames.length)} logged` : ""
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

export const TRACE_FIT_ROWS = 12

const frameNote = (frame: Frame) => {
  if (frame.kind === "cut") {
    return describeFrame(frame)
  }

  if (frame.kind === "resume" || frame.partition === "") {
    return frame.label
  }

  return `${frame.label} · ${formatPartition(frame.partition)}`
}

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
          ? `Rewind trace: ${count(frames.length)} of ${count(frameTotal)} steps`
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
                h.span.class("trace-note").children(frameNote(frame))
              )
          )
      )
    )
}

const curveLabels = (pattern: string, same: boolean, lastLinear: ScalingPoint | undefined) => {
  const name = pattern.length > 10 ? "Active" : `/${pattern}/`

  if (same && pattern !== "a+$") {
    return {
      name,
      linear: `${name} & /a+$/`,
      description: `/${pattern}/ explores the same branch counts as /a+$/ on these inputs`,
    }
  }

  if (same) {
    return { name, linear: "/a+$/ · linear O(n)", description: "/a+$/ grows linearly" }
  }

  return {
    name,
    linear: `/a+$/ ${lastLinear === undefined ? "" : count(lastLinear.branches)} · O(n)`,
    description: `/${pattern}/ against /a+$/`,
  }
}

export const ScalingChart = (
  h: H,
  options: {
    readonly active: readonly ScalingPoint[]
    readonly linear: readonly ScalingPoint[]
    readonly pattern: string
    readonly cap: number
    readonly n: number | null
  }
) => {
  const width = 860
  const height = 194
  const left = 58
  const right = 218
  const top = 21
  const bottom = 34
  const ns = options.active.map((point) => point.n)
  const minN = Math.min(...ns)
  const maxN = Math.max(...ns)
  const x = (n: number) => left + ((n - minN) / Math.max(1, maxN - minN)) * (width - left - right)
  const y = (v: number) => top + (1 - Math.min(v, options.cap) / options.cap) * (height - top - bottom)

  const line = (points: readonly ScalingPoint[]) =>
    points.map((point, index) => `${index === 0 ? "M" : "L"} ${fmt(x(point.n))} ${fmt(y(point.branches))}`).join(" ")

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(options.cap * f))

  const same =
    options.active.length === options.linear.length &&
    options.active.every((point, index) => point.branches === options.linear[index]?.branches)

  const lastActive = options.active.at(-1)
  const lastLinear = options.linear.at(-1)
  const labelX = width - right + 10
  const linearY = lastLinear === undefined ? 0 : y(lastLinear.branches) + 4
  const activeY = lastActive === undefined ? 0 : Math.min(y(lastActive.branches) + 4, linearY - 27)
  const shared = same && options.pattern !== "a+$"
  const labels = curveLabels(options.pattern, same, lastLinear)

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
              same
                ? " · LINEAR SCALING · BRANCHES EXPLORED ON aⁿ!"
                : " · EXPONENTIAL SCALING · BRANCHES EXPLORED ON aⁿ!"
            )
        ),
      h.div.class("flame-scroll").children(
        h.svg
          .class("scaling-svg")
          .attrs({
            id: "scaling-chart",
            viewBox: `0 0 ${width} ${height}`,
            role: "img",
            "aria-label": `Branches explored for n = ${minN} to ${maxN}: ${labels.description}`,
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
                .children(`${labels.name} ${lastActive.capped ? "≥ " : ""}${count(lastActive.branches)}`),
            lastLinear !== undefined &&
              h.svgText
                .class("series-label series-label-linear")
                .attrs({ x: fmt(labelX), y: fmt(shared ? linearY - 23 : linearY) })
                .children(labels.linear),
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
