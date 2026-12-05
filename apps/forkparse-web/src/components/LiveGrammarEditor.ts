/**
 * The Live Grammar plate: the specimen's lexicon, BNF grammar or regex as editable text, with line numbers, syntax
 * highlighting, a dirty badge, and the last run's diagnostic pinned to its line.
 *
 * The highlighting is a `pre` drawn under a transparent textarea in the same grid cell, with the same font, padding
 * and white-space, so each highlighted character sits under the one the user types. Both grow to the text's size and
 * scroll together in one container. Tab indents by two spaces; Escape then Tab moves focus on, as in most editors.
 *
 * The editor owns its draft. The page owns which text runs: `Run` asks it to run the draft, and `Reset` puts the
 * bundled text back and asks it to run that. The page keeps one editor per specimen alive across tab switches, so a
 * half-finished edit is still there when the user comes back to it.
 */
import { Command, Component, Mount, UiSchema } from "@effect/ui"
import { Html, HtmlCommand } from "@effect/ui/html"
import { Effect, Schema } from "effect"

import { highlightLines, type Language, tokenClass } from "./SyntaxHighlight.ts"

export const LiveGrammarEditorProps = Schema.Struct({
  /** The text's file name, for the plate's caption. */
  file: Schema.String,
  /** What the text is, for the textarea's label: `Lexicon`, `BNF grammar`, `Regular expression`. */
  kind: Schema.String,
  /** How to highlight it. */
  language: Schema.Literals(["lexicon", "bnf", "regex"]),
  /** The bundled text: what Reset restores, and what the draft is compared against. */
  bundled: Schema.String,
  /** The text running now. The draft starts from it. */
  initialSource: Schema.String,
  /** The text of the shown run, so the editor can say whether the draft has run. */
  ran: Schema.String,
  /**
   * Whether trailing line breaks are dropped before the draft is compared or run (the regex), so an Enter at the end
   * never counts as an edit. A lexicon or grammar keeps its text as typed.
   */
  stripTrailingNewlines: Schema.Boolean,
  /** The last run's failure, with the line it points at. */
  failure: Schema.NullOr(Schema.Struct({ message: Schema.String, line: Schema.NullOr(Schema.Int) })),
  running: Schema.Boolean,
  note: Schema.String,
})
export type LiveGrammarEditorProps = typeof LiveGrammarEditorProps.Type

export const LiveGrammarEditorModel = Schema.Struct({
  draft: Schema.String,
  /** Escape was pressed: the next Tab moves focus instead of indenting. */
  tabLeaves: Schema.Boolean,
})
export type LiveGrammarEditorModel = typeof LiveGrammarEditorModel.Type

export const LiveGrammarEditorMessage = UiSchema.TaggedEnum({
  UpdatedSource: { source: Schema.String },
  PressedTab: { start: Schema.Int, end: Schema.Int },
  PressedEscape: {},
  FocusedSource: {},
  ClickedRun: {},
  ClickedReset: {},
})
export type LiveGrammarEditorMessage = typeof LiveGrammarEditorMessage.Type

export const LiveGrammarEditorEvents = UiSchema.TaggedEnum({
  RequestedRun: { source: Schema.String },
  RequestedReset: {},
})
export type LiveGrammarEditorEvents = typeof LiveGrammarEditorEvents.Type

/** Two spaces: what Tab inserts. */
const INDENT = "  "

/** The field, for placing the caret after an indent. */
export const SourceField = Html.ref("GrammarSource", "textarea")

/** The Command that puts the caret at `at`, after Tab inserted the indent before it. */
export const placeCaret = (at: number) => HtmlCommand.Select.make({ ref: SourceField, options: { start: at, end: at } })

/**
 * Puts the server-rendered text back as the textarea's default text. Hydration adopts the server's textarea, writes
 * its controlled value (unchanged, so skipped), then drops the element's text child, and the browser resets a field
 * the user hasn't touched to its now-empty default. A value the user typed before hydration is left alone.
 *
 * It also keeps the highlight layer under the field if the field ever scrolls itself (it is sized to its text, so it
 * normally never does, but a browser may nudge it to keep the caret in view mid-keystroke).
 */
export const RestoreDraft = Mount.make(
  "RestoreDraft",
  { args: { source: Schema.String } },
  (node: HTMLElement, { source }) =>
    Effect.sync(() => {
      const input = node.querySelector("textarea")
      if (input !== null && input.defaultValue === "" && source !== "") input.defaultValue = source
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
  props: LiveGrammarEditorProps,
  model: LiveGrammarEditorModel,
  message: LiveGrammarEditorMessage,
  events: LiveGrammarEditorEvents,
})

/** The highlighted copy of the draft: one span per token, a line break between lines, and room for a last empty line. */
const Highlight = (h: Html.H<LiveGrammarEditorMessage>, language: Language, lines: ReadonlyArray<string>) =>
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

/** The text a draft runs as: without its trailing line breaks when the props say so. */
export const effectiveDraft = (props: { readonly stripTrailingNewlines: boolean }, draft: string): string =>
  props.stripTrailingNewlines ? draft.replace(/[\r\n]+$/, "") : draft

export const LiveGrammarEditor = LiveGrammarEditorDef.make({
  init: ($) => ({ draft: $.props.initialSource, tabLeaves: false }),
  update: {
    UpdatedSource: ($, { source }) => $.evolve({ draft: source, tabLeaves: false }),
    PressedTab: ($, { end, start }) => {
      const draft = $.model.draft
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
    const props = h.props
    const lines = model.draft.split("\n")
    const effective = effectiveDraft(props, model.draft)
    const edited = effective !== props.bundled
    const pending = effective !== props.ran
    // Only show a failure while the draft still matches the text that failed: editing clears stale diagnostics.
    const activeFailure = props.failure !== null && !pending ? props.failure : null
    const errorLine = activeFailure?.line ?? null
    return h.div
      .class("editor")
      .attrs({ "data-edited": String(edited) })
      .children(
        h.div.class("editor-head").children(
          h.span.class("editor-file").children(props.file),
          // A quiet status in words, never a second button beside Reset.
          h.span
            .class("editor-status", activeFailure !== null ? "is-failed" : edited ? "is-edited" : "is-bundled")
            .id("dirty-badge")
            .children(
              // Only a diagnostic pinned to a line of this text is a syntax error; the rest (an input over its limit, an
              // empty grammar, the engine's budget) failed the run without pointing at a line.
              activeFailure !== null
                ? activeFailure.line !== null
                  ? "Syntax error"
                  : "Run error"
                : edited
                  ? pending
                    ? "Edited · not run"
                    : "Running yours"
                  : "Default preset"
            )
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
                  ({ alt, composing, ctrl, key, meta, selectionEnd, selectionStart, shift }) =>
                    key === "Escape"
                      ? LiveGrammarEditorMessage.PressedEscape()
                      : key === "Tab" && !shift && !alt && !ctrl && !meta && !composing && !model.tabLeaves
                        ? LiveGrammarEditorMessage.PressedTab({
                            start: selectionStart ?? model.draft.length,
                            end: selectionEnd ?? selectionStart ?? model.draft.length,
                          })
                        : undefined,
                  { preventDefault: true }
                )
            )
          ),
        h.div.class("editor-actions").children(
          // Live only when the draft differs from what last ran: rerunning the same text would change nothing.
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
          // The short keyboard hint sits at the row's right end; on a narrow screen it wraps to its own line.
          h.span.class("editor-keys").attr("id", "editor-keys").children("Tab indents · Esc, Tab leaves")
        ),
        // What the text may say, as one full-width footnote under the actions.
        props.note !== "" && h.p.class("editor-note").children(props.note)
      )
  },
})
