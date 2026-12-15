import { Component, Mount } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"

import type { LineDiff } from "#domain/diff"
import { tickLabel } from "#domain/playback"
import type { Playback } from "#domain/playback"
import { tokenize } from "#domain/syntax"

import { laneClass, laneTag } from "./view.ts"

const LineSchema = Schema.Struct({ text: Schema.String, mark: Schema.Literals(["same", "added", "removed"]) })

const Pin = Schema.Struct({ line: Schema.Int, lane: Schema.Int, tick: Schema.Int, fault: Schema.Boolean })

const CodeReelPropsSchema = Schema.Struct({
  id: Schema.String,
  file: Schema.String,
  lines: Schema.Array(LineSchema),
  active: Schema.NullOr(Pin),
  fault: Schema.NullOr(Pin),
  follow: Schema.Boolean,
})

export type CodeReelProps = typeof CodeReelPropsSchema.Type

const pinOf = (event: Playback["event"], setup: number) =>
  event === null || event.line === null
    ? null
    : {
        line: event.line,
        lane: event.lane,
        tick: event.tick - setup,
        fault: event.kind === "fault",
      }

export const codeProps = (
  id: string,
  file: string,
  diff: LineDiff,
  playback: Playback | null,
  setup = 0
): CodeReelProps => ({
  id,
  file,
  lines: diff.lines,
  active: pinOf(playback?.event ?? null, setup),
  fault: pinOf(playback?.fault ?? null, setup),
  follow: true,
})

const followRow = (node: HTMLElement, line: number | null) => {
  if (line === null) {
    node.scrollTop = 0

    return
  }

  const row = node.querySelector<HTMLElement>(`[data-line="${line}"]`)

  if (row === null) {
    return
  }

  const height = row.offsetHeight
  const view = node.clientHeight
  const top = row.getBoundingClientRect().top - node.getBoundingClientRect().top

  if (row.classList.contains("is-added") && node.closest(".compare-channel") !== null) {
    let hunk: Element = row

    while (hunk.previousElementSibling?.matches(".is-added, .is-removed") === true) {
      hunk = hunk.previousElementSibling
    }

    const start = hunk.getBoundingClientRect().top - node.getBoundingClientRect().top

    if (top - start + height * 2 <= view) {
      node.scrollTop += start

      return
    }
  }

  if (top < height || top + height * 2 > view) {
    const context = Math.floor(view / (Math.max(height, 1) * 2))
    node.scrollTop = Math.max(0, node.scrollTop + top - context * height)
  }
}

export const FollowLine = Mount.make(
  "FollowLine",
  { args: { line: Schema.NullOr(Schema.Int), lines: Schema.Int, follow: Schema.Boolean } },
  (node: HTMLElement, args, changes) => {
    const follow = (next: typeof args) =>
      Effect.sync(() => {
        node.ownerDocument.defaultView?.requestAnimationFrame(() => {
          if (node.isConnected && next.lines !== 0) {
            followRow(node, next.follow ? next.line : null)
          }
        })
      })

    return follow(args).pipe(Effect.andThen(Stream.runForEach(changes, follow)), Effect.as(Component.noop))
  }
)

export const Highlight = <M>(h: Html.H<M>, line: string) =>
  line === ""
    ? " "
    : tokenize(line).map((token) =>
        token.kind === "plain"
          ? token.text
          : h.span.key(`token-${token.start}`).class(`t-${token.kind}`).children(token.text)
      )

const numberedLines = (lines: CodeReelProps["lines"]) => {
  let active = 0
  let original = 0

  return lines.map((line) => {
    if (line.mark !== "removed") {
      active += 1
    }

    if (line.mark !== "added") {
      original += 1
    }

    const deleted = line.mark === "removed"

    return { ...line, number: deleted ? null : active, key: deleted ? `old-${original}` : `line-${active}` }
  })
}

const CodeReelDef = Html.component({
  name: "CodeReel",
  props: CodeReelPropsSchema,
  model: Schema.Struct({}),
  message: Schema.Never,
})

const markOf = { same: " ", added: "+", removed: "−" } as const

export const CodeReel = CodeReelDef.make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const { id, file, lines, active, fault, follow } = h.props

    return h.div
      .class("reel-scroll")
      .attrs({ id, tabindex: "0", "aria-label": `${file} source` })
      .onMount(FollowLine({ line: active?.line ?? null, lines: lines.length, follow }))
      .children(
        h.pre.class("reel-pre").children(
          numberedLines(lines).map((row) => {
            const lit = active !== null && row.number === active.line
            const pinned = !lit && fault !== null && row.number === fault.line

            return h.span
              .class(
                "code-line",
                `is-${row.mark}`,
                lit && "is-active",
                lit && laneClass(active.lane),
                lit && active.fault && "is-fault",
                pinned && "is-fault-pin"
              )
              .key(row.key)
              .attr("data-line", row.number === null ? undefined : String(row.number))
              .attr("aria-current", lit ? "step" : undefined)
              .children(
                h.span.class("code-mark").attr("aria-hidden", "true").children(markOf[row.mark]),
                h.span
                  .class("code-num")
                  .attr("aria-hidden", "true")
                  .children(row.number === null ? "" : String(row.number)),
                h.span.class("code-text").children(Highlight(h, row.text)),
                lit && h.span.class("code-tag").children(`${laneTag(active.lane)} · ${tickLabel(active.tick)}`),
                pinned && h.span.class("code-tag", "is-fault-tag").children(tickLabel(fault.tick))
              )
          })
        )
      )
  },
})
