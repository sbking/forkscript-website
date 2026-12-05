import { Component, Mount, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Queue, Schema, Stream } from "effect"

/**
 * The Edit Model plate: the demo's model as editable TypeScript over a syntax-highlighted copy of itself, with line
 * numbers, a status badge, and the compile or runtime error of the last run pinned to its line.
 *
 * The editor owns its draft. The page owns which source runs: `Run Model` asks it to run the draft, and `Reset` puts
 * the bundled model back and asks it to run that. The page keeps one editor per demo alive across tab switches, so a
 * half-finished edit is still there when the user comes back to it.
 *
 * The field is a transparent `textarea` laid exactly over a highlighted `pre` with the same font, size, line height,
 * padding and tab size, so the caret and the selection sit on the highlighted glyphs. The `EditorKeys` mount adds the
 * keys a code editor needs: Tab and Shift+Tab indent by two spaces, Enter keeps the line's indent, and Cmd/Ctrl+Enter
 * runs the model once the draft differs from the source that last ran.
 */
import { highlightLines } from "#domain/Highlight"

import { TokenLine } from "./Code.ts"

const INDENT = "  "

export const LiveModelEditorProps = Schema.Struct({
  /** The demo's file name, for the plate's caption. */
  file: Schema.String,
  /** The bundled model: what Reset restores, and what the draft is compared against. */
  bundled: Schema.String,
  /** The source running now: the bundled model, or the last draft the user ran. The draft starts from it. */
  initialSource: Schema.String,
  /** The source the page last asked to run, so the editor can say whether the draft has run. */
  ran: Schema.String,
  /** The failure of that run, with the model line it points at: the draft that produced it never reads as active. */
  failure: Schema.NullOr(Schema.Struct({ message: Schema.String, line: Schema.NullOr(Schema.Int) })),
  running: Schema.Boolean,
})
export type LiveModelEditorProps = typeof LiveModelEditorProps.Type

export const LiveModelEditorModel = Schema.Struct({ draft: Schema.String })
export type LiveModelEditorModel = typeof LiveModelEditorModel.Type

export const LiveModelEditorMessage = UiSchema.TaggedEnum({
  UpdatedSource: { source: Schema.String },
  ClickedRun: {},
  ClickedReset: {},
})
export type LiveModelEditorMessage = typeof LiveModelEditorMessage.Type

export const LiveModelEditorEvents = UiSchema.TaggedEnum({
  RequestedRun: { source: Schema.String },
  RequestedReset: {},
})
export type LiveModelEditorEvents = typeof LiveModelEditorEvents.Type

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

/** Replaces a range through the browser's editing commands, so undo works and an `input` event follows. */
const replaceRange = (input: HTMLTextAreaElement, start: number, end: number, text: string, caret?: number) => {
  input.setSelectionRange(start, end)
  if (!input.ownerDocument.execCommand("insertText", false, text)) {
    input.setRangeText(text, start, end, "end")
    input.dispatchEvent(new Event("input", { bubbles: true }))
  }
  if (caret !== undefined) input.setSelectionRange(caret, caret)
}

/** The whole lines the selection touches. */
const lineRange = (input: HTMLTextAreaElement) => {
  const value = input.value
  const start = value.lastIndexOf("\n", input.selectionStart - 1) + 1
  const found = value.indexOf("\n", input.selectionEnd)
  const end = found < 0 ? value.length : found
  return { start, end, lines: value.slice(start, end).split("\n") }
}

/**
 * Handles a key the editor treats specially, and says whether it did. `onRun` is Cmd/Ctrl+Enter. Escape is left to
 * the browser, so the keyboard can always leave the field.
 */
export const editKey = (input: HTMLTextAreaElement, event: KeyboardEvent, onRun: () => void): boolean => {
  const command = event.metaKey || event.ctrlKey
  if (event.isComposing) return false
  if (command && event.key === "Enter") {
    onRun()
    return true
  }
  if (event.key === "Tab" && !command && !event.altKey) {
    const { end, lines, start } = lineRange(input)
    const multi = input.value.slice(input.selectionStart, input.selectionEnd).includes("\n")
    if (event.shiftKey) {
      const next = lines.map((line) => line.replace(/^ {1,2}|^\t/, "")).join("\n")
      const removed = lines.join("\n").length - next.length
      replaceRange(input, start, end, next, Math.max(start, input.selectionStart - Math.min(removed, INDENT.length)))
    } else if (multi) {
      replaceRange(input, start, end, lines.map((line) => (line === "" ? line : INDENT + line)).join("\n"))
    } else {
      replaceRange(input, input.selectionStart, input.selectionEnd, INDENT)
    }
    return true
  }
  if (event.key === "Enter" && !command && !event.shiftKey && !event.altKey) {
    const value = input.value
    const at = input.selectionStart
    const line = value.slice(value.lastIndexOf("\n", at - 1) + 1, at)
    const indent = /^[ \t]*/.exec(line)?.[0] ?? ""
    const opens = /[{[(]\s*$/.test(line)
    const text = `\n${indent}${opens ? INDENT : ""}`
    replaceRange(input, at, input.selectionEnd, text, at + text.length)
    return true
  }
  return false
}

/** Adds the editing keys to the editor's field; reports each Cmd/Ctrl+Enter. */
export const EditorKeys = Mount.makeStream("EditorKeys", {}, (node: HTMLElement) =>
  Stream.callback<"run">(
    Effect.fnUntraced(function* (queue) {
      const input = node.querySelector("textarea")
      if (input === null) return
      const onKeyDown = (event: KeyboardEvent) => {
        if (editKey(input, event, () => Queue.offerUnsafe(queue, "run"))) event.preventDefault()
      }
      yield* Effect.acquireRelease(
        Effect.sync(() => input.addEventListener("keydown", onKeyDown)),
        () => Effect.sync(() => input.removeEventListener("keydown", onKeyDown))
      )
    })
  )
)

const LiveModelEditorDef = Html.component({
  name: "LiveModelEditor",
  props: LiveModelEditorProps,
  model: LiveModelEditorModel,
  message: LiveModelEditorMessage,
  events: LiveModelEditorEvents,
})

/**
 * The badge over the editor: the bundled model, the user's edit not yet run, an edit currently running, an edit that
 * ran and failed (the page still shows the previous model's run), or the edit the page now runs.
 */
export const badgeOf = (edited: boolean, pending: boolean, failed = false, running = false): string =>
  edited
    ? pending
      ? "EDITED · NOT RUN"
      : running
        ? "EDITED · RUNNING"
        : failed
          ? "EDITED · FAILED"
          : "EDITED · ACTIVE"
    : "DEFAULT MODEL"

export const LiveModelEditor = LiveModelEditorDef.make({
  init: ($) => ({ draft: $.props.initialSource }),
  update: {
    UpdatedSource: ($, { source }) => $.evolve({ draft: source }),
    // The draft that last ran, failed or not, would run under the same query and change nothing: Cmd/Ctrl+Enter waits
    // for an edit, as the disabled button does.
    ClickedRun: ($) =>
      $.model.draft === $.props.ran ? $.model : $.emit(LiveModelEditorEvents.RequestedRun({ source: $.model.draft })),
    ClickedReset: ($) => $.evolve({ draft: $.props.bundled }).emit(LiveModelEditorEvents.RequestedReset()),
  },
  view: (h, model) => {
    const props = h.props
    const lines = model.draft.split("\n")
    const highlighted = highlightLines(model.draft)
    const edited = model.draft !== props.bundled
    const pending = model.draft !== props.ran
    // A failure kept on screen while the next run is on its way belongs to the run before it.
    const failed = props.failure !== null && !props.running
    // Only pin an error to a line while the draft still matches the failed run: editing shifts lines.
    const errorLine = !pending && !props.running ? (props.failure?.line ?? null) : null
    const errorTag =
      props.failure === null
        ? ""
        : pending
          ? props.failure.line === null
            ? "LAST RUN"
            : `LAST RUN · LINE ${props.failure.line}`
          : props.failure.line === null
            ? "ERROR"
            : `LINE ${props.failure.line}`
    return h.div
      .class("editor")
      .attrs({ "data-edited": String(edited) })
      .children(
        // Keyed, so the error banner coming and going never re-creates the field under the reader's caret.
        h.div
          .class("editor-head")
          .key("head")
          .children(
            h.span.class("editor-file").children(props.file),
            " ",
            h.span
              .class(
                "badge",
                edited ? "badge-dirty" : "badge-clean",
                edited && !pending && props.running && "badge-running",
                edited && !pending && !props.running && !failed && "badge-active",
                edited && !pending && failed && "badge-failed"
              )
              .id("dirty-badge")
              .children(badgeOf(edited, pending, failed, props.running))
          ),
        props.failure !== null &&
          h.div
            .class("editor-error")
            .key("error")
            .attrs({ role: "alert", id: "editor-error" })
            .children(
              h.span.class("editor-error-line").children(errorTag),
              " ",
              h.span.children(props.failure.message)
            ),
        h.div
          .class("editor-scroll")
          .key("scroll")
          .onMount(RestoreDraft({ source: model.draft }))
          .children(
            h.div
              .class("editor-gutter")
              .attr("aria-hidden", "true")
              .children(
                lines.map((_, index) =>
                  h.div.class("editor-num", index + 1 === errorLine && "is-error").children(String(index + 1))
                )
              ),
            h.div
              .class("editor-layers")
              .onMount(EditorKeys().pipe(Mount.map(() => LiveModelEditorMessage.ClickedRun())))
              .children(
                h.pre
                  .class("editor-highlight")
                  .attr("aria-hidden", "true")
                  .children(
                    highlighted.map((tokens, index) =>
                      h.span
                        .class("editor-line", index + 1 === errorLine && "is-error")
                        .key(`l${index}`)
                        .children(TokenLine(h, tokens))
                    )
                  ),
                h.textarea
                  .class("editor-input")
                  .attrs({
                    id: "model-source",
                    spellcheck: "false",
                    autocapitalize: "off",
                    autocomplete: "off",
                    autocorrect: "off",
                    wrap: "off",
                    rows: String(lines.length),
                    cols: String(lines.reduce((widest, line) => Math.max(widest, line.length), 20) + 1),
                    "aria-label": "Model TypeScript source",
                    "aria-describedby": "editor-keys",
                  })
                  .value(model.draft)
                  .on("input", ({ value }) => LiveModelEditorMessage.UpdatedSource({ source: value }))
              )
          ),
        h.div
          .class("editor-actions")
          .key("actions")
          .children(
            h.button
              .class("btn", "btn-primary")
              .attrs({ id: "run-model", type: "button", title: "Run the model (⌘/Ctrl+Enter)" })
              // Nothing to run until the draft differs from what ran: rerunning a failed draft as it stands would fail again.
              .disabled(!pending)
              .on("click", LiveModelEditorMessage.ClickedRun())
              .children(props.running && !pending ? "Running…" : "Run Model"),
            h.button
              .class("btn")
              .attrs({ id: "reset-model", type: "button" })
              .disabled(!edited && props.ran === props.bundled)
              .on("click", LiveModelEditorMessage.ClickedReset())
              .children("Reset"),
            h.span.class("editor-keys").attr("id", "editor-keys").children("⌘/Ctrl+Enter runs · Tab indents")
          ),
        h.p
          .class("editor-note")
          .key("note")
          .children("Switch between Exact, Importance, and Particles above; this code runs unchanged.")
      )
  },
})
