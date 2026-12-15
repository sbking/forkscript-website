import { Command, Component, Mount, UiSchema } from "@effect/ui"
import { Html, HtmlCommand } from "@effect/ui/html"
import { Effect, Schema } from "effect"

import { highlightLines, tokenClass } from "#domain/syntax-highlight"
import type { Language } from "#domain/syntax-highlight"

export const LiveGrammarEditorPropsSchema = Schema.Struct({
  file: Schema.String,
  kind: Schema.String,
  language: Schema.Literals(["lexicon", "bnf", "regex"]),
  bundled: Schema.String,
  initialSource: Schema.String,
  ran: Schema.String,
  stripTrailingNewlines: Schema.Boolean,
  failure: Schema.NullOr(Schema.Struct({ message: Schema.String, line: Schema.NullOr(Schema.Int) })),
  running: Schema.Boolean,
  note: Schema.String,
})

export type LiveGrammarEditorProps = typeof LiveGrammarEditorPropsSchema.Type

export const LiveGrammarEditorModel = Schema.Struct({
  draft: Schema.String,
  tabLeaves: Schema.Boolean,
})

export const LiveGrammarEditorMessage = UiSchema.TaggedEnum({
  UpdatedSource: { source: Schema.String },
  PressedTab: { start: Schema.Int, end: Schema.Int },
  PressedEscape: {},
  FocusedSource: {},
  ClickedRun: {},
  ClickedReset: {},
})

export const LiveGrammarEditorEvents = UiSchema.TaggedEnum({
  RequestedRun: { source: Schema.String },
  RequestedReset: {},
})

const INDENT = "  "

export const SourceField = Html.ref("GrammarSource", "textarea")

export const placeCaret = (at: number) => HtmlCommand.Select.make({ ref: SourceField, options: { start: at, end: at } })

export const RestoreDraft = Mount.make(
  "RestoreDraft",
  { args: { source: Schema.String } },
  (node: HTMLElement, { source }) =>
    Effect.sync(() => {
      const input = node.querySelector("textarea")

      if (input !== null && input.defaultValue === "" && source !== "") {
        input.defaultValue = source
      }

      const layer = node.querySelector<HTMLElement>(".editor-highlight")

      if (input !== null && layer !== null) {
        input.addEventListener(
          "scroll",
          () => {
            layer.style.transform =
              input.scrollTop === 0 && input.scrollLeft === 0
                ? ""
                : `translate(${-input.scrollLeft}px, ${-input.scrollTop}px)`
          },
          { passive: true }
        )
      }
    }).pipe(Effect.as(Component.noop))
)

const LiveGrammarEditorDef = Html.component({
  name: "LiveGrammarEditor",
  props: LiveGrammarEditorPropsSchema,
  model: LiveGrammarEditorModel,
  message: LiveGrammarEditorMessage,
  events: LiveGrammarEditorEvents,
})

const Highlight = (h: Html.H<typeof LiveGrammarEditorMessage.Type>, language: Language, lines: readonly string[]) =>
  h.pre
    .class("editor-highlight", `lang-${language}`)
    .attr("aria-hidden", "true")
    .children(
      highlightLines(language, lines).flatMap((tokens, index) => [
        index > 0 && "\n",
        ...tokens.map((token) =>
          token.kind === "plain" ? token.text : h.span.class(tokenClass(token.kind)).children(token.text)
        ),
      ]),
      "\n "
    )

export const effectiveDraft = (props: { readonly stripTrailingNewlines: boolean }, draft: string): string =>
  props.stripTrailingNewlines ? draft.replace(/[\r\n]+$/u, "") : draft

const editorStatus = (failure: LiveGrammarEditorProps["failure"], edited: boolean, pending: boolean) => {
  if (failure !== null) {
    return { tone: "is-failed", text: failure.line === null ? "Run error" : "Syntax error" }
  }

  if (edited) {
    return { tone: "is-edited", text: pending ? "Edited · not run" : "Running yours" }
  }

  return { tone: "is-bundled", text: "Default preset" }
}

export const LiveGrammarEditor = LiveGrammarEditorDef.make({
  init: ($) => ({ draft: $.props.initialSource, tabLeaves: false }),
  update: {
    UpdatedSource: ($, { source }) => $.evolve({ draft: source, tabLeaves: false }),
    PressedTab: ($, { end, start }) => {
      const { draft } = $.model
      const from = Math.max(0, Math.min(start, end, draft.length))
      const to = Math.min(draft.length, Math.max(start, end))
      const caret = from + INDENT.length

      return $.evolve({ draft: draft.slice(0, from) + INDENT + draft.slice(to) }).run(
        placeCaret(caret).pipe(Command.asNoop)
      )
    },
    PressedEscape: ($) => $.evolve({ tabLeaves: true }),
    FocusedSource: ($) => ($.model.tabLeaves ? $.evolve({ tabLeaves: false }) : $.model),
    ClickedRun: ($) => $.emit(LiveGrammarEditorEvents.RequestedRun({ source: effectiveDraft($.props, $.model.draft) })),
    ClickedReset: ($) => $.evolve({ draft: $.props.bundled }).emit(LiveGrammarEditorEvents.RequestedReset()),
  },
  view: (h, model) => {
    const { props } = h
    const lines = model.draft.split("\n")
    const effective = effectiveDraft(props, model.draft)
    const edited = effective !== props.bundled
    const pending = effective !== props.ran
    const activeFailure = props.failure !== null && !pending ? props.failure : null
    const errorLine = activeFailure?.line ?? null
    const status = editorStatus(activeFailure, edited, pending)

    return h.div
      .class("editor")
      .attrs({ "data-edited": String(edited) })
      .children(
        h.div
          .class("editor-head")
          .children(
            h.span.class("editor-file").children(props.file),
            h.span.class("editor-status", status.tone).id("dirty-badge").children(status.text)
          ),
        activeFailure !== null &&
          h.div
            .class("editor-error")
            .attrs({ role: "alert", id: "editor-error" })
            .children(
              h.span
                .class("editor-error-line")
                .children(activeFailure.line === null ? "DIAGNOSTIC" : `LINE ${activeFailure.line}`),
              " ",
              h.span.children(activeFailure.message)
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
                  h.div.class("editor-num", index + 1 === errorLine && "is-error").children(String(index + 1))
                )
              ),
            h.div.class("editor-field").children(
              Highlight(h, props.language, lines),
              h.textarea
                .class("editor-input")
                .ref(SourceField)
                .attrs({
                  id: "grammar-source",
                  spellcheck: "false",
                  autocapitalize: "off",
                  autocomplete: "off",
                  wrap: "off",
                  rows: String(lines.length + 1),
                  "aria-label": props.kind,
                  "aria-describedby": "editor-keys",
                })
                .value(model.draft)
                .on("input", ({ value }) => LiveGrammarEditorMessage.UpdatedSource({ source: value }))
                .on("focus", () => LiveGrammarEditorMessage.FocusedSource())
                .on(
                  "keydown",
                  ({ alt, composing, ctrl, key, meta, selectionEnd, selectionStart, shift }) => {
                    if (key === "Escape") {
                      return LiveGrammarEditorMessage.PressedEscape()
                    }

                    const indent = key === "Tab" && !shift && !alt && !ctrl && !meta && !composing && !model.tabLeaves

                    return indent
                      ? LiveGrammarEditorMessage.PressedTab({
                          start: selectionStart ?? model.draft.length,
                          end: selectionEnd ?? selectionStart ?? model.draft.length,
                        })
                      : undefined
                  },
                  { preventDefault: true }
                )
            )
          ),
        h.div.class("editor-actions").children(
          h.button
            .class("btn", "btn-ink")
            .attrs({ id: "run-grammar", type: "button" })
            .disabled(!pending || props.running)
            .on("click", LiveGrammarEditorMessage.ClickedRun())
            .children(props.running && !pending ? "Running…" : "Run grammar"),
          h.button
            .class("btn")
            .attrs({ id: "reset-grammar", type: "button" })
            .disabled(!edited && props.ran === props.bundled)
            .on("click", LiveGrammarEditorMessage.ClickedReset())
            .children("Reset"),
          h.span.class("editor-keys").attr("id", "editor-keys").children("Tab indents · Esc, Tab leaves")
        ),
        props.note !== "" && h.p.class("editor-note").children(props.note)
      )
  },
})
