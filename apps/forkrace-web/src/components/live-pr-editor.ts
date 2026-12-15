import { Component, Mount, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"

import { pad2 } from "#domain/playback"

import { FollowLine, Highlight } from "./code-reel.ts"

const LivePrEditorPropsSchema = Schema.Struct({
  file: Schema.String,
  bundled: Schema.String,
  initialSource: Schema.String,
  requested: Schema.String,
  ran: Schema.NullOr(Schema.String),
  failure: Schema.NullOr(Schema.Struct({ message: Schema.String, line: Schema.NullOr(Schema.Int) })),
  failedSource: Schema.NullOr(Schema.String),
  running: Schema.Boolean,
  faultLine: Schema.NullOr(Schema.Int),
  faultTick: Schema.NullOr(Schema.Int),
  activeLine: Schema.NullOr(Schema.Int),
  activeLane: Schema.NullOr(Schema.Int),
  activeTick: Schema.NullOr(Schema.Int),
  hint: Schema.NullOr(Schema.Struct({ open: Schema.Boolean, text: Schema.String })),
})

export type LivePrEditorProps = typeof LivePrEditorPropsSchema.Type

export const LivePrEditorModel = Schema.Struct({ draft: Schema.String, adopted: Schema.String })

export const LivePrEditorMessage = UiSchema.TaggedEnum({
  TypedSource: { source: Schema.String },
  ClickedExplore: {},
  ClickedReset: {},
  ClickedDone: {},
  ClickedHint: {},
  AdoptedSource: { source: Schema.String },
})

export const LivePrEditorEvents = UiSchema.TaggedEnum({
  RequestedRun: { source: Schema.String },
  RequestedReset: {},
  RequestedDone: {},
  RequestedToggleHint: {},
})

export const RestoreDraft = Mount.make(
  "RestoreDraft",
  { args: { source: Schema.String } },
  (node: HTMLElement, { source }) =>
    Effect.sync(() => {
      const input = node.closest("textarea")

      if (input !== null && input.defaultValue === "" && source !== "") {
        input.defaultValue = source
      }
    }).pipe(Effect.as(Component.noop))
)

const INDENT = "  "

const insertText = (input: HTMLTextAreaElement, text: string) => {
  const start = input.selectionStart
  const end = input.selectionEnd

  input.setRangeText(text, start, end, "end")
  input.dispatchEvent(new Event("input", { bubbles: true }))
}

export const IndentOnTab = Mount.makeStream("IndentOnTab", {}, (node: HTMLElement) =>
  Stream.callback<never>(
    Effect.fnUntraced(function* handleIndent() {
      const input = node.querySelector("textarea")

      if (input === null) {
        return
      }

      let leaving = false

      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") {
          leaving = true

          return
        }

        if (event.key !== "Tab" || event.isComposing) {
          leaving = false

          return
        }

        if (leaving || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) {
          leaving = false

          return
        }

        event.preventDefault()
        insertText(input, INDENT)
      }

      const onBlur = () => {
        leaving = false
      }

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          input.addEventListener("keydown", onKeyDown)
          input.addEventListener("blur", onBlur)
        }),
        () =>
          Effect.sync(() => {
            input.removeEventListener("keydown", onKeyDown)
            input.removeEventListener("blur", onBlur)
          })
      )
    })
  )
)

export const AdoptRequested = Mount.makeStream(
  "AdoptRequested",
  { args: { requested: Schema.String, adopted: Schema.String } },
  (_node: HTMLElement, _args, changes) =>
    changes.pipe(
      Stream.filter((next) => next.requested !== next.adopted),
      Stream.map((next) => next.requested)
    )
)

const runLabel = (testing: boolean, failed: boolean, upToDate: boolean) => {
  if (testing) {
    return "Testing…"
  }

  if (failed) {
    return "Retry Run"
  }

  return upToDate ? "Up to date" : "Run Timings"
}

const editorStatus = (edited: boolean, pending: boolean, testing: boolean, upToDate: boolean, failed: boolean) => {
  if (pending) {
    return "Unsaved"
  }

  if (testing) {
    return "Testing…"
  }

  if (failed) {
    return "Failed"
  }

  if (edited && upToDate) {
    return "Tested"
  }

  return "Original"
}

const editorState = (props: LivePrEditorProps, draft: string) => {
  const edited = draft !== props.bundled

  const pending = draft !== props.requested

  const failure = props.failure !== null && props.failedSource === draft ? props.failure : null
  const testing = props.running && !pending
  const upToDate = !pending && failure === null && props.ran === draft

  const badge = editorStatus(edited, pending, testing, upToDate, failure !== null)
  const errorLine = failure?.line ?? null
  const faultLine = errorLine === null && upToDate ? props.faultLine : null
  const faultTick = faultLine === null ? null : props.faultTick
  const activeLine = errorLine === null && upToDate ? props.activeLine : null
  const activeLane = activeLine === null ? 0 : (props.activeLane ?? 0)
  const activeTick = activeLine === null ? null : props.activeTick

  return {
    edited,
    pending,
    failure,
    testing,
    upToDate,
    badge,
    errorLine,
    faultLine,
    faultTick,
    activeLine,
    activeLane,
    activeTick,
  }
}

const LivePrEditorDef = Html.component({
  name: "LivePrEditor",
  props: LivePrEditorPropsSchema,
  model: LivePrEditorModel,
  message: LivePrEditorMessage,
  events: LivePrEditorEvents,
})

export const LivePrEditor = LivePrEditorDef.make({
  init: ($) => ({ draft: $.props.initialSource, adopted: $.props.initialSource }),
  update: {
    TypedSource: ($, { source }) => $.evolve({ draft: source }),
    ClickedExplore: ($) =>
      $.evolve({ adopted: $.model.draft }).emit(LivePrEditorEvents.RequestedRun({ source: $.model.draft })),
    ClickedReset: ($) =>
      $.evolve({ draft: $.props.bundled, adopted: $.props.bundled }).emit(LivePrEditorEvents.RequestedReset()),
    ClickedDone: ($) => $.emit(LivePrEditorEvents.RequestedDone()),
    ClickedHint: ($) => $.emit(LivePrEditorEvents.RequestedToggleHint()),
    AdoptedSource: ($, { source }) => $.evolve({ draft: source, adopted: source }),
  },
  view: (h, model) => {
    const { props } = h
    const lines = model.draft.split("\n").map((text, index) => ({ text, lineNo: index + 1 }))

    const {
      edited,
      pending,
      failure,
      testing,
      upToDate,
      badge,
      errorLine,
      faultLine,
      faultTick,
      activeLine,
      activeLane,
      activeTick,
    } = editorState(props, model.draft)

    return h.div
      .class("editor")
      .attrs({ "data-edited": String(edited) })
      .onMount(
        AdoptRequested({ requested: props.requested, adopted: model.adopted }).pipe(
          Mount.map((source) => LivePrEditorMessage.AdoptedSource({ source }))
        )
      )
      .children(
        h.div.class("editor-error-slot").children(
          failure !== null &&
            h.div
              .class("editor-error")
              .attrs({ role: "alert", id: "editor-error" })
              .children(
                h.span.class("editor-error-line").children(failure.line === null ? "RUN" : `LINE ${failure.line}`),
                " ",
                h.span.children(failure.message)
              )
        ),
        h.div
          .class("editor-scroll")
          .onMount(FollowLine({ line: errorLine ?? activeLine, lines: pending ? 0 : lines.length, follow: true }))
          .children(
            h.div
              .class("editor-gutter")
              .attr("aria-hidden", "true")
              .children(
                lines.map(({ lineNo }) =>
                  h.div
                    .class(
                      "editor-num",
                      lineNo === errorLine && "is-error",
                      lineNo === activeLine && "is-active-line",
                      lineNo === faultLine && activeTick === faultTick && "is-fault",
                      lineNo === faultLine && lineNo !== activeLine && "is-fault-line"
                    )
                    .key(`g-${lineNo}`)
                    .children(String(lineNo))
                )
              ),
            h.div
              .class("editor-code")
              .onMount(IndentOnTab())
              .children(
                h.pre
                  .class("editor-highlight")
                  .attr("aria-hidden", "true")
                  .children(
                    lines.map(({ text, lineNo }) => {
                      const isAct = lineNo === activeLine && activeTick !== null
                      const isFaultPin = lineNo === faultLine && faultTick !== null && !isAct

                      return h.span
                        .class(
                          "editor-hl-line",
                          lineNo === errorLine && "is-error",
                          isAct && "is-active-line",
                          isAct && faultTick === activeTick && "is-fault",
                          isFaultPin && "is-fault-line"
                        )
                        .key(`h-${lineNo}`)
                        .attr("data-line", String(lineNo))
                        .children(
                          Highlight(h, text),
                          isFaultPin && h.span.class("editor-fault-pill").children(`✕ t${pad2(faultTick)}`),
                          isAct &&
                            h.span
                              .class("editor-step-pill", activeLane === 0 ? "lane-a" : "lane-b")
                              .children(`${activeLane === 0 ? "A" : "B"} · t${pad2(activeTick)}`)
                        )
                    })
                  ),
                h.textarea
                  .class("editor-input")
                  .onMount(RestoreDraft({ source: model.draft }))
                  .attrs({
                    id: "pr-source",
                    spellcheck: "false",
                    autocapitalize: "off",
                    autocomplete: "off",
                    wrap: "off",
                    rows: "1",
                    cols: "20",
                    "aria-label": "Pull request TypeScript source",
                    "aria-describedby": "editor-keys",
                  })
                  .value(model.draft)
                  .on("input", ({ value }) => LivePrEditorMessage.TypedSource({ source: value }))
              )
          ),
        props.hint !== null &&
          props.hint.open &&
          h.p.class("desk-hint", "editor-hint").attr("id", "fix-hint").children(props.hint.text),
        h.div.class("editor-actions").children(
          h.span.class("editor-badge").id("dirty-badge").children(badge),
          h.button
            .class("btn", "btn-replay", "btn-run", upToDate && "is-tested")
            .attrs({
              id: "explore-schedules",
              type: "button",
            })
            .disabled(testing || upToDate)
            .on("click", LivePrEditorMessage.ClickedExplore())
            .children(runLabel(testing, failure !== null, upToDate)),
          h.button
            .class("btn", "btn-secondary", "btn-reset")
            .attrs({ id: "reset-pr", type: "button" })
            .disabled(!edited && props.requested === props.bundled)
            .on("click", LivePrEditorMessage.ClickedReset())
            .children("Reset"),
          h.button
            .class("btn", "btn-secondary", "btn-done", upToDate && "is-primary")
            .attrs({ id: "editor-done", type: "button" })
            .on("click", LivePrEditorMessage.ClickedDone())
            .children("Done"),
          h.span.class("editor-keys").attr("id", "editor-keys").children("Tab indents · Esc then Tab exits"),
          props.hint !== null &&
            h.button
              .class("hint-toggle", "editor-hint-toggle")
              .attrs({
                id: "hint-toggle",
                type: "button",
                "aria-expanded": props.hint.open ? "true" : "false",
                "aria-controls": "fix-hint",
              })
              .on("click", LivePrEditorMessage.ClickedHint())
              .children(props.hint.open ? "Hide hint" : "Show hint")
        )
      )
  },
})
