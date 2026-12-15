import { Mount } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"

import { highlightLines } from "#domain/highlight"
import type { Token } from "#domain/highlight"
import { changedLines, channelOf, frameLabel, scenarioOf, Strategy } from "#domain/studio-state"

import { Messages } from "../app-message.ts"
import type { AppMessage } from "../app-message.ts"
import type { Studio } from "../app-state.ts"
import { glyph } from "./glyph.ts"

type H = Html.H<AppMessage>

const RevealCode = Mount.makeStream(
  "RevealCode",
  { args: { line: Schema.Int, request: Schema.Int, source: Schema.String } },
  (well: HTMLElement, initial, changes) =>
    Stream.unwrap(
      Effect.sync(() => {
        const input = well.querySelector("textarea")

        if (input !== null && input.defaultValue === "") {
          input.defaultValue = initial.source
        }

        let previous = -1
        let lastRequest = -1

        return changes.pipe(
          Stream.mapEffect(({ line, request }) =>
            Effect.sync(() => {
              if (line <= 0 || (previous === line && lastRequest === request)) {
                return
              }

              const target = well.querySelector<HTMLElement>(`[data-source-line="${line}"]`)

              if (target === null || well.clientHeight === 0) {
                return
              }

              const reduced = well.ownerDocument.defaultView?.matchMedia("(prefers-reduced-motion: reduce)").matches
              const behavior = previous < 0 || reduced === true ? "instant" : "smooth"

              const top =
                target.getBoundingClientRect().top -
                well.getBoundingClientRect().top +
                well.scrollTop -
                Math.round((well.clientHeight * 0.43) / target.offsetHeight) * target.offsetHeight

              previous = line
              lastRequest = request
              well.scrollTo({ top: Math.max(0, top), left: 0, behavior })
            })
          ),
          Stream.drain
        )
      })
    )
)

export const renderTokens = (h: H, tokens: readonly Token[]) =>
  tokens.length === 0
    ? "\u200B"
    : tokens.map((token) => h.span.key(`token-${token.offset}`).class(`t-${token.kind}`).children(token.text))

const codeHeader = (h: H, { model, edited, search }: Studio) => {
  const { strategy } = model.options
  const counterpart = search.variant === "buggy" ? "fixed" : "buggy"

  return h.div.class("code-head").children(
    h.div.class("pane-head").children(
      h.h2.children(glyph(h, "code", 17), "MODEL SOURCE"),
      h.span
        .class("diff-note", search.variant)
        .children(edited ? "Edited locally" : `Showing diff against ${counterpart} model`),
      h.button
        .class("icon-button")
        .attrs({ type: "button", "aria-label": "Close code" })
        .on("click", Messages.SelectedView({ code: false, tab: search.tab }))
        .children(glyph(h, "close", 18))
    ),
    h.div.class("editor-tools").children(
      h.button
        .class("tool", "live")
        .attrs({ type: "button", "aria-pressed": model.live ? "true" : "false" })
        .on("click", Messages.ToggledLive())
        .children(h.i.class("switch"), "Live Check"),
      h.div
        .class("segments")
        .attrs({ role: "group", "aria-label": "Search strategy" })
        .children(
          Strategy.literals.map((value) =>
            h.button
              .key(value)
              .attrs({ type: "button", "aria-pressed": strategy === value ? "true" : "false" })
              .on("click", Messages.SelectedStrategy({ strategy: value }))
              .children(value.toUpperCase())
          )
        ),
      h.button
        .class("tool", "reset")
        .attr("type", "button")
        .disabled(!edited)
        .on("click", Messages.ResetSource())
        .children("Reset"),
      h.button
        .class("tool", "run")
        .attrs({ type: "button", "aria-keyshortcuts": "Meta+Enter Control+Enter" })
        .on("click", Messages.RequestedCheck())
        .children(glyph(h, "play", 14), "Run Check")
    )
  )
}

const source = (h: H, studio: Studio) => {
  const { model, search, trace, edited, stale, failure } = studio
  const diff = changedLines(scenarioOf(search.model), search.variant)
  const lines = highlightLines(model.source)
  const pointer = stale ? 0 : trace.line
  const active = failure?.line ?? pointer
  const target = model.reveal.line || active
  const frames = stale ? [] : trace.frames

  return h.div
    .class("code-scroll")
    .onMount(RevealCode({ line: target, request: model.reveal.request, source: model.source }))
    .children(
      h.div.class("editor", `variant-${search.variant}`).children(
        h.div
          .class("gutter")
          .attrs({ "aria-hidden": "true" })
          .children(
            lines.map((_tokens, offset) => {
              const line = offset + 1

              return h.span
                .key(`gutter-${line}`)
                .class("ln", !edited && diff.has(line) && "diff", line === target && "pointer")
                .children(String(line))
            })
          ),
        h.div.class("source-text").children(
          h.pre
            .class("highlight")
            .attrs({ "aria-hidden": "true" })
            .children(
              lines.map((tokens, offset) => {
                const line = offset + 1

                return h.span
                  .key(`source-${line}`)
                  .class(
                    "source-line",
                    line === active && "active",
                    line === target && "target",
                    line === active && failure !== null && "invalid"
                  )
                  .attrs({ "data-source-line": String(line), "data-active": String(line === active) })
                  .children(renderTokens(h, tokens))
              })
            ),
          h.textarea
            .class("source-input")
            .attrs({
              spellcheck: "false",
              autocapitalize: "off",
              autocomplete: "off",
              autocorrect: "off",
              wrap: "off",
              "aria-label": "TypeScript model source",
            })
            .value(model.source)
            .on("input", ({ value }) => Messages.EditedSource({ source: value }))
            .on(
              "keydown",
              (event) => (event.key === "Enter" && (event.meta || event.ctrl) ? Messages.RequestedCheck() : undefined),
              { preventDefault: true }
            )
        ),
        h.div.class("pins").children(
          lines.map((_tokens, offset) => {
            const line = offset + 1

            return h.div
              .key(`pins-${line}`)
              .class("pin-line")
              .children(
                frames.flatMap((frame) =>
                  frame.line === line
                    ? [
                        h.span
                          .key(`pin-${frame.actorId}`)
                          .class("pin", channelOf(trace.actors, frame.actor), frame.status)
                          .attr("title", `${frame.actor} · ${frame.status} · ${frameLabel(frame)}`)
                          .children(h.i.class("channel-light"), frame.actor),
                      ]
                    : []
                )
              )
          })
        )
      )
    )
}

export const CodeView = (h: H, studio: Studio) =>
  h.section
    .class("code-pane", "pane")
    .attrs({ "aria-label": "Model source" })
    .children(codeHeader(h, studio), source(h, studio))
