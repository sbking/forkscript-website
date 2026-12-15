import { Component, Mount, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Queue, Schema, Stream } from "effect"

import { highlightLines } from "#domain/highlight"

import { TokenLine } from "./code.ts"

const INDENT = "  "

export const LiveModelEditorPropsSchema = Schema.Struct({
  file: Schema.String,
  bundled: Schema.String,
  initialSource: Schema.String,
  ran: Schema.String,
  failure: Schema.NullOr(Schema.Struct({ message: Schema.String, line: Schema.NullOr(Schema.Int) })),
  running: Schema.Boolean,
})

export type LiveModelEditorProps = typeof LiveModelEditorPropsSchema.Type

export const LiveModelEditorModelSchema = Schema.Struct({ draft: Schema.String })

export type LiveModelEditorModel = typeof LiveModelEditorModelSchema.Type

export const LiveModelEditorMessage = UiSchema.TaggedEnum({
  UpdatedSource: { source: Schema.String },
  ClickedRun: {},
  ClickedReset: {},
})

export type EditorMessage = typeof LiveModelEditorMessage.Type

export const LiveModelEditorEvents = UiSchema.TaggedEnum({
  RequestedRun: { source: Schema.String },
  RequestedReset: {},
})

export type EditorEvent = typeof LiveModelEditorEvents.Type

export const RestoreDraft = Mount.make(
  "RestoreDraft",
  { args: { source: Schema.String } },
  (node: HTMLElement, { source }) =>
    Effect.sync(() => {
      const input = node.querySelector("textarea")

      if (input !== null && input.defaultValue === "" && source !== "") {
        input.defaultValue = source
      }
    }).pipe(Effect.as(Component.noop))
)

const replaceRange = (input: HTMLTextAreaElement, start: number, end: number, text: string, caret?: number) => {
  input.setRangeText(text, start, end, "end")
  input.dispatchEvent(new Event("input", { bubbles: true }))

  if (caret !== undefined) {
    input.setSelectionRange(caret, caret)
  }
}

const lineRange = (input: HTMLTextAreaElement) => {
  const { value } = input
  const start = value.lastIndexOf("\n", input.selectionStart - 1) + 1
  const found = value.indexOf("\n", input.selectionEnd)
  const end = found === -1 ? value.length : found

  return { start, end, lines: value.slice(start, end).split("\n") }
}

export const editKey = (input: HTMLTextAreaElement, event: KeyboardEvent, onRun: () => void): boolean => {
  const command = event.metaKey || event.ctrlKey

  if (event.isComposing) {
    return false
  }

  if (command && event.key === "Enter") {
    onRun()

    return true
  }

  if (event.key === "Tab" && !command && !event.altKey) {
    const { end, lines, start } = lineRange(input)
    const multi = input.value.slice(input.selectionStart, input.selectionEnd).includes("\n")

    if (event.shiftKey) {
      const next = lines.map((line) => line.replace(/^ {1,2}|^\t/u, "")).join("\n")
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
    const { value } = input
    const at = input.selectionStart
    const line = value.slice(value.lastIndexOf("\n", at - 1) + 1, at)
    const indent = /^[ \t]*/u.exec(line)?.[0] ?? ""
    const opens = /[{[(?:]\s*$/u.test(line)
    const text = `\n${indent}${opens ? INDENT : ""}`
    replaceRange(input, at, input.selectionEnd, text, at + text.length)

    return true
  }

  return false
}

export const EditorKeys = Mount.makeStream("EditorKeys", {}, (node: HTMLElement) =>
  Stream.callback<"run">(
    Effect.fnUntraced(function* runEditorKeys(queue) {
      const input = node.querySelector("textarea")

      if (input === null) {
        return
      }

      const onKeyDown = (event: KeyboardEvent) => {
        if (
          editKey(input, event, () => {
            Queue.offerUnsafe(queue, "run")
          })
        ) {
          event.preventDefault()
        }
      }

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          input.addEventListener("keydown", onKeyDown)
        }),
        () =>
          Effect.sync(() => {
            input.removeEventListener("keydown", onKeyDown)
          })
      )
    })
  )
)

const LiveModelEditorDef = Html.component({
  name: "LiveModelEditor",
  props: LiveModelEditorPropsSchema,
  model: LiveModelEditorModelSchema,
  message: LiveModelEditorMessage,
  events: LiveModelEditorEvents,
})

export const badgeOf = (edited: boolean, pending: boolean, failed = false, running = false): string => {
  if (!edited) {
    return "DEFAULT MODEL"
  }

  if (pending) {
    return "EDITED · NOT RUN"
  }

  if (running) {
    return "EDITED · RUNNING"
  }

  return failed ? "EDITED · FAILED" : "EDITED · ACTIVE"
}

const errorLabel = (line: number | null, pending: boolean) => {
  if (line === null) {
    return pending ? "LAST RUN" : "ERROR"
  }

  return `${pending ? "LAST RUN · " : ""}LINE ${line}`
}

export const LiveModelEditor = LiveModelEditorDef.make({
  init: ($) => ({ draft: $.props.initialSource }),
  update: {
    UpdatedSource: ($, { source }) => $.evolve({ draft: source }),
    ClickedRun: ($) =>
      $.model.draft === $.props.ran ? $.model : $.emit(LiveModelEditorEvents.RequestedRun({ source: $.model.draft })),
    ClickedReset: ($) => $.evolve({ draft: $.props.bundled }).emit(LiveModelEditorEvents.RequestedReset()),
  },
  view: (h, model) => {
    const { props } = h
    const lines = model.draft.split("\n")
    const highlighted = highlightLines(model.draft)
    const edited = model.draft !== props.bundled
    const pending = model.draft !== props.ran
    const failed = props.failure !== null && !props.running
    const active = edited && !pending
    const errorLine = !pending && !props.running ? (props.failure?.line ?? null) : null

    return h.div
      .class("editor")
      .attrs({ "data-edited": String(edited) })
      .children(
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
                active && props.running && "badge-running",
                active && !props.running && !failed && "badge-active",
                active && failed && "badge-failed"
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
              h.span.class("editor-error-line").children(errorLabel(props.failure.line, pending)),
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
                      h.span.class("editor-line", index + 1 === errorLine && "is-error").children(TokenLine(h, tokens))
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
                    cols: String(Math.max(20, ...lines.map((line) => line.length)) + 1),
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
