import { Component, Mount, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"

/**
 * Edit Live: the PR as editable TypeScript, with line numbers, a dirty badge, and the compile or VM error of the
 * last exploration pinned to its line.
 *
 * The draft stays syntax-coloured while it is edited: a transparent `textarea` lies over a highlighted copy of the
 * draft in one grid cell, with the same font, size, leading, padding and tab size, so every caret and selection
 * lands on the coloured glyph beneath it. `IndentOnTab` makes Tab indent by two spaces, and Escape hands the
 * keyboard back to the page.
 *
 * The editor owns its draft. The page owns which source runs: `Run Arrival Orders` asks it to run the draft (again,
 * after a failure: `Retry Run`), `Reset` puts the PR back as written and asks it to run that, and `Done` asks it to
 * turn Edit Live off. The page keeps one editor per tape and variant
 * alive, so a half-finished edit is still there after switching tapes or turning Edit Live off and on.
 */
import { pad2 } from "#domain/Playback"

import { tokenize } from "./CodeReel.ts"

export const LivePrEditorProps = Schema.Struct({
  /** The PR's file name, for the caption. */
  file: Schema.String,
  /** The PR as written: what Reset restores, and what the draft is compared against. */
  bundled: Schema.String,
  /** The source exploring now: the PR as written, or the last draft the user explored. The draft starts from it. */
  initialSource: Schema.String,
  /** The source the page explores and shows for this PR now. */
  requested: Schema.String,
  /** The source of the exploration on air, or `null` while none is: one still running, or one that failed. */
  ran: Schema.NullOr(Schema.String),
  /** The last exploration's failure, with the PR line it points at. */
  failure: Schema.NullOr(Schema.Struct({ message: Schema.String, line: Schema.NullOr(Schema.Int) })),
  /** The source that failure belongs to: it is pinned only while the draft is still that source. */
  failedSource: Schema.NullOr(Schema.String),
  running: Schema.Boolean,
  /** Optional 1-based fault and active step anchors, kept synced with the timeline while up to date. */
  faultLine: Schema.optional(Schema.NullOr(Schema.Int)),
  faultTick: Schema.optional(Schema.NullOr(Schema.Int)),
  activeLine: Schema.optional(Schema.NullOr(Schema.Int)),
  activeLane: Schema.optional(Schema.NullOr(Schema.Int)),
  activeTick: Schema.optional(Schema.NullOr(Schema.Int)),
  /** Optional fix hint for buggy PRs, kept inside the editor footer so it never orphans a row below. */
  hint: Schema.NullOr(Schema.Struct({ open: Schema.Boolean, text: Schema.String })),
})
export type LivePrEditorProps = typeof LivePrEditorProps.Type

export const LivePrEditorModel = Schema.Struct({ draft: Schema.String, adopted: Schema.String })
export type LivePrEditorModel = typeof LivePrEditorModel.Type

export const LivePrEditorMessage = UiSchema.TaggedEnum({
  TypedSource: { source: Schema.String },
  ClickedExplore: {},
  ClickedReset: {},
  ClickedDone: {},
  ClickedHint: {},
  AdoptedSource: { source: Schema.String },
})
export type LivePrEditorMessage = typeof LivePrEditorMessage.Type

export const LivePrEditorEvents = UiSchema.TaggedEnum({
  RequestedRun: { source: Schema.String },
  RequestedReset: {},
  RequestedDone: {},
  RequestedToggleHint: {},
})
export type LivePrEditorEvents = typeof LivePrEditorEvents.Type

/**
 * Puts the server-rendered source back as the textarea's default text. Hydration adopts the server's textarea,
 * writes its controlled value (unchanged, so skipped), then drops the element's text child, and the browser resets a
 * field the user hasn't touched to its now-empty default. A value the user typed before hydration is left alone.
 */
export const RestoreDraft = Mount.make(
  "RestoreDraft",
  { args: { source: Schema.String } },
  (node: HTMLElement, { source }) =>
    Effect.sync(() => {
      const input = node.querySelector("textarea")
      if (input !== null && input.defaultValue === "" && source !== "") input.defaultValue = source
    }).pipe(Effect.as(Component.noop))
)

const INDENT = "  "

/** Inserts `text` over the selection through the browser's editing command, so undo works and `input` follows. */
const insertText = (input: HTMLTextAreaElement, text: string) => {
  const start = input.selectionStart
  const end = input.selectionEnd
  if (!input.ownerDocument.execCommand("insertText", false, text)) {
    input.setRangeText(text, start, end, "end")
    input.dispatchEvent(new Event("input", { bubbles: true }))
  }
}

/**
 * Tab indents the draft by two spaces at the caret, keeping focus in the editor; the `input` event that follows keeps
 * the model and the highlighted copy in step. Escape lets the next Tab leave the editor, so the keyboard is never
 * trapped. Modified Tabs (Shift, Ctrl, Alt, Meta) keep their browser meaning.
 */
export const IndentOnTab = Mount.makeStream("IndentOnTab", {}, (node: HTMLElement) =>
  Stream.callback<never>(
    Effect.fnUntraced(function* () {
      const input = node.querySelector("textarea")
      if (input === null) return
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

const LivePrEditorDef = Html.component({
  name: "LivePrEditor",
  props: LivePrEditorProps,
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
    const props = h.props
    const lines = model.draft.split("\n")
    const edited = model.draft !== props.bundled
    // The draft hasn't been sent to test yet.
    const pending = model.draft !== props.requested
    // A failure is pinned only to the draft it came from: typing a new draft clears it until that one is run.
    const failure = props.failure !== null && props.failedSource === model.draft ? props.failure : null
    const testing = props.running && !pending
    const upToDate = !pending && failure === null && props.ran === model.draft
    const badge = !edited
      ? failure !== null
        ? "FAILED"
        : testing
          ? "TESTING…"
          : "ORIGINAL"
      : pending
        ? "UNSAVED"
        : props.ran === model.draft
          ? "TESTED"
          : props.running
            ? "TESTING…"
            : "FAILED"
    const errorLine = failure?.line ?? null
    const faultLine = errorLine === null && upToDate ? (props.faultLine ?? null) : null
    const faultTick = faultLine !== null ? (props.faultTick ?? null) : null
    const activeLine = errorLine === null && upToDate ? (props.activeLine ?? null) : null
    const activeLane = activeLine !== null ? (props.activeLane ?? 0) : 0
    const activeTick = activeLine !== null ? (props.activeTick ?? null) : null
    return h.div
      .class("editor")
      .attrs({ "data-edited": String(edited) })
      .onMount(
        AdoptRequested({ requested: props.requested, adopted: model.adopted }).pipe(
          Mount.map((source) => LivePrEditorMessage.AdoptedSource({ source }))
        )
      )
      .children(
        h.div.class("reel-head").children(
          h.span.class("reel-file").children(props.file),
          h.span
            .class("editor-badge", pending || failure !== null ? "is-dirty" : edited ? "is-tested" : "is-clean")
            .id("dirty-badge")
            .children(badge)
        ),
        // A fixed slot for the pinned failure, so its coming and going never re-creates the field being typed in.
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
          .onMount(RestoreDraft({ source: model.draft }))
          .children(
            h.div
              .class("editor-gutter")
              .attr("aria-hidden", "true")
              .children(
                lines.map((_, index) =>
                  h.div
                    .class(
                      "editor-num",
                      index + 1 === errorLine && "is-error",
                      index + 1 === activeLine && "is-active-line",
                      index + 1 === faultLine && index + 1 !== activeLine && "is-fault-line"
                    )
                    .children(String(index + 1))
                )
              ),
            h.div
              .class("editor-code")
              .onMount(IndentOnTab())
              .children(
                // The coloured copy of the draft the textarea's transparent text lies over: the reader sees this one.
                h.pre
                  .class("editor-highlight")
                  .attr("aria-hidden", "true")
                  .children(
                    lines.map((line, index) => {
                      const lineNo = index + 1
                      const isAct = lineNo === activeLine && activeTick !== null
                      const isFaultPin = lineNo === faultLine && faultTick !== null && !isAct
                      return h.span
                        .class(
                          "editor-hl-line",
                          lineNo === errorLine && "is-error",
                          isAct && "is-active-line",
                          isFaultPin && "is-fault-line"
                        )
                        .key(`h${index}`)
                        .children(
                          line === ""
                            ? " "
                            : tokenize(line).map((token) =>
                                token.kind === "plain"
                                  ? token.text
                                  : h.span.class(`t-${token.kind}`).children(token.text)
                              ),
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
                  .attrs({
                    id: "pr-source",
                    spellcheck: "false",
                    autocapitalize: "off",
                    autocomplete: "off",
                    wrap: "off",
                    rows: String(lines.length + 1),
                    cols: String(lines.reduce((widest, line) => Math.max(widest, line.length), 20) + 1),
                    "aria-label": "Pull request TypeScript source",
                    "aria-describedby": "editor-keys",
                  })
                  .value(model.draft)
                  .on("input", ({ value }) => LivePrEditorMessage.TypedSource({ source: value }))
              )
          ),
        props.hint !== null &&
          props.hint.open &&
          h.p
            .class("desk-hint", "editor-hint")
            .attr("id", "fix-hint")
            .children(h.strong.children("Hint: "), props.hint.text),
        h.div
          .class("editor-meta")
          .children(h.span.class("editor-keys").attr("id", "editor-keys").children("Tab indents · Esc then Tab exits")),
        h.div.class("editor-actions").children(
          h.button
            .class("btn", "btn-replay", "btn-run", upToDate && "is-tested")
            .attrs({
              id: "explore-schedules",
              type: "button",
              ...(upToDate ? { title: "Edit the code above to re-run timings" } : {}),
            })
            .disabled(testing || upToDate)
            .on("click", LivePrEditorMessage.ClickedExplore())
            .children(
              testing ? "Testing…" : failure !== null ? "Retry Run" : upToDate ? "✓ Up to date" : "▶ Run Timings"
            ),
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
