/**
 * The Policy Rule column's editor: the domain's policy as editable, syntax-highlighted TypeScript, with line numbers,
 * the failing line lit, a status badge, a one-click Restore template on a rule that doesn't compile or throws (a
 * sandbox stop is told by the matrix and the case panel, not here), and the action deck that acts
 * on the draft: Run Auto-Tune (the primary action), Run 50 Cases, the Buggy | Fixed template switch and Test
 * infinite loop.
 *
 * The code is a transparent `textarea` laid pixel for pixel over a highlighted copy of the same text (`pre`), in one
 * scroller: same font, size, line height, padding and tab size, one row per line, so the caret, the selection and
 * the colors stay in step while the visitor types. Tab and Shift+Tab indent and outdent by two spaces.
 *
 * The editor owns its draft; the page owns which source runs. The page keeps one editor per domain alive, so a
 * half-finished edit is still there after visiting another domain. When the page puts a different source in place
 * (Restore template from the matrix or the case panel, Load fixed rule), the editor shows that source instead of its
 * draft.
 */
import { Component, Mount, UiSchema } from "@effect/ui"
import { ToggleGroup } from "@effect/ui-kit"
import { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"

import { injectLoop } from "../domain/Domains.ts"
import { RuleVariant, SimFailureReason } from "../domain/Sim.ts"
import { HighlightedRows } from "./Highlight.ts"

/**
 * How lit Auto-Tune is: `hero`, the amber primary action; `tune`, a quiet amber outline once every case passes;
 * `quiet`, a plain neutral key while another action owns the screen (Apply optimal, or Restore template).
 */
export const AutoTuneTone = Schema.Literals(["hero", "tune", "quiet"])
export type AutoTuneTone = typeof AutoTuneTone.Type

/** The key class each tone wears. */
export const autoTuneKeyClass: Record<AutoTuneTone, string> = { hero: "key-hero", tune: "key-tune", quiet: "key-quiet" }

export const LivePolicyEditorProps = Schema.Struct({
  /** The policy's file name. */
  file: Schema.String,
  templates: Schema.Struct({ buggy: Schema.String, fixed: Schema.String }),
  /** The template the policy started from. */
  variant: RuleVariant,
  /** The source running now; the draft starts from it. */
  initialSource: Schema.String,
  /** The source of the run on screen, so the badge can say whether the draft has run. */
  ran: Schema.String,
  /** The last run's failure, with the policy line it points at. */
  failure: Schema.NullOr(
    Schema.Struct({ message: Schema.String, line: Schema.NullOr(Schema.Int), reason: SimFailureReason })
  ),
  running: Schema.Boolean,
  sweeping: Schema.Boolean,
  /** The tuned parameter as a person says it (`Discount cap`), for the Auto-Tune key's hint. */
  paramName: Schema.String,
  paramText: Schema.String,
  /**
   * How many times the page has put a template back in this domain. A new count shows the page's source in place of
   * the draft, even when that source is the same text as before (the active template restored over an edit).
   */
  reset: Schema.Int,
  /** How lit Auto-Tune is: the column's primary action, or quiet while another action owns the screen. */
  autoTune: AutoTuneTone,
})
export type LivePolicyEditorProps = typeof LivePolicyEditorProps.Type

export const LivePolicyEditorModel = Schema.Struct({
  draft: Schema.String,
  /**
   * The page's source (`initialSource`) the draft is in step with: the page's source while the user types, and the
   * source the editor just asked the page to run or restore. When the page's source moves somewhere else (the page
   * restored a template from the matrix or the case panel), the editor shows the page's source instead of its draft.
   */
  base: Schema.String,
  /** The page's `reset` count the draft was typed against. */
  reset: Schema.Int,
})
export type LivePolicyEditorModel = typeof LivePolicyEditorModel.Type

export const LivePolicyEditorMessage = UiSchema.TaggedEnum({
  UpdatedSource: { source: Schema.String },
  ClickedRun: {},
  ClickedAutoTune: {},
  ClickedInjectLoop: {},
  ClickedRestoreTemplate: {},
  ToggledRuleSwitch: { value: Schema.Array(Schema.String) },
})
export type LivePolicyEditorMessage = typeof LivePolicyEditorMessage.Type

export const LivePolicyEditorEvents = UiSchema.TaggedEnum({
  /** The draft changed under the user's hands: the page keeps it, so its own actions run what the editor shows. */
  EditedDraft: { source: Schema.String },
  RequestedRun: { source: Schema.String },
  RequestedAutoTune: { source: Schema.String },
  RequestedInjectLoop: { source: Schema.String },
  PickedRule: { variant: RuleVariant },
})
export type LivePolicyEditorEvents = typeof LivePolicyEditorEvents.Type

const INDENT = "  "

/**
 * The fewest code rows the editor's window holds on a desktop, in every domain: the pricing rule (20 rows), a row of
 * its own for Test infinite loop, and the row under the bottom fade. Every domain's columns share that height.
 */
const POLICY_FLOOR = 22

/** Rows from the top of the file through the default-exported policy function's closing brace, or `fallback`. */
const policyFunctionRows = (text: ReadonlyArray<string>, fallback: number): number => {
  const signature = text.findIndex((line) => line.startsWith("export default function"))
  const closing = signature < 0 ? -1 : text.findIndex((line, index) => index > signature && line === "}")
  return closing < 0 ? fallback : closing + 1
}

/** The lines a selection touches: from the start of its first line to the end of its last. */
const selectedLines = (input: HTMLTextAreaElement) => {
  const value = input.value
  const start = value.lastIndexOf("\n", input.selectionStart - 1) + 1
  // A selection that ends right after a newline doesn't take in the next line.
  const tail =
    input.selectionEnd > input.selectionStart && value[input.selectionEnd - 1] === "\n"
      ? input.selectionEnd - 1
      : input.selectionEnd
  const found = value.indexOf("\n", tail)
  const end = found < 0 ? value.length : found
  return { start, end, lines: value.slice(start, end).split("\n") }
}

/**
 * Replaces a range of the field's text. The browser's own editing command keeps undo working and sends the `input`
 * event the editor listens to; where there is none, the text is set directly and the event sent by hand.
 */
const replaceRange = (
  input: HTMLTextAreaElement,
  start: number,
  end: number,
  text: string,
  select: { readonly start: number; readonly end: number }
) => {
  input.setSelectionRange(start, end)
  const inserted =
    typeof input.ownerDocument.execCommand === "function" && input.ownerDocument.execCommand("insertText", false, text)
  if (!inserted) {
    input.setRangeText(text, start, end, "end")
    input.dispatchEvent(new Event("input", { bubbles: true }))
  }
  input.setSelectionRange(select.start, select.end)
}

/** Tab inserts two spaces (or indents every selected line); Shift+Tab outdents the lines the selection touches. */
export const indentKey = (input: HTMLTextAreaElement, outdent: boolean): void => {
  const from = input.selectionStart
  const to = input.selectionEnd
  const trailingNewline = to > from && input.value.charAt(to - 1) === "\n"
  const multi = input.value.slice(from, to).includes("\n")
  if (!outdent && !multi) {
    replaceRange(input, from, to, INDENT, { start: from + INDENT.length, end: from + INDENT.length })
    return
  }
  const { end, lines, start } = selectedLines(input)
  const next = lines.map((line) => (outdent ? line.replace(/^ {1,2}|^\t/, "") : line === "" ? line : INDENT + line))
  const text = next.join("\n")
  if (text === lines.join("\n")) return
  if (multi) {
    // Preserve a trailing newline in the selection so repeated Tab presses keep indenting the selected line(s).
    replaceRange(input, start, end, text, { start, end: start + text.length + (trailingNewline ? 1 : 0) })
  } else {
    const caret = Math.max(start, from + (next[0]?.length ?? 0) - (lines[0]?.length ?? 0))
    replaceRange(input, start, end, text, { start: caret, end: caret })
  }
}

/**
 * Wires the editor's scroller once it's on the page.
 *
 * - Puts the server-rendered source back as the textarea's default text. Hydration adopts the server's textarea,
 *   writes its controlled value (unchanged, so skipped), then drops the element's text child, and the browser resets
 *   a field the user hasn't touched to its now-empty default. A value the user typed before hydration is left alone.
 * - Tab and Shift+Tab indent instead of leaving the field; Escape exits it, so the next Tab moves on.
 * - A source the page puts in place while the field doesn't have focus (a template restored or switched to, an
 *   injected loop) opens at its first line: the scroller goes back to the top-left instead of keeping the old draft's
 *   offset and half-clipping a line. A source the user is typing keeps its scroll.
 */
export const RestoreDraft = Mount.make(
  "RestoreDraft",
  { args: { source: Schema.String } },
  (node: HTMLElement, { source }, changes) => {
    const input = node.querySelector("textarea")
    const toTop = () => {
      if (input !== null && node.ownerDocument.activeElement === input) return
      node.scrollTop = 0
      node.scrollLeft = 0
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (input === null || event.isComposing) return
      if (event.key === "Escape") {
        input.blur()
        return
      }
      if (event.key !== "Tab" || event.metaKey || event.ctrlKey || event.altKey) return
      event.preventDefault()
      indentKey(input, event.shiftKey)
    }
    return Effect.sync(() => {
      if (input === null) return
      if (input.defaultValue === "" && source !== "") input.defaultValue = source
      input.addEventListener("keydown", onKeyDown)
    }).pipe(
      Effect.andThen(
        Stream.runForEach(changes, () =>
          Effect.sync(() => {
            toTop()
            // Again once the new text has laid out, in case the old offset survived the patch.
            if (typeof requestAnimationFrame === "function") requestAnimationFrame(toTop)
          })
        )
      ),
      Effect.ensuring(Effect.sync(() => input?.removeEventListener("keydown", onKeyDown))),
      Effect.as(Component.noop)
    )
  }
)

const isVariant = Schema.is(RuleVariant)

/** The source the editor shows: its draft, unless the page has since put another source in place. */
export const shownDraft = (model: LivePolicyEditorModel, props: LivePolicyEditorProps): string =>
  model.base === props.initialSource && model.reset === props.reset ? model.draft : props.initialSource

const variantLabel = (variant: RuleVariant): string => (variant === "buggy" ? "Buggy" : "Fixed")

/** The status badge: whether the draft differs from its template, and what became of it. */
export const badgeText = (props: LivePolicyEditorProps, draft: string): string => {
  if (draft === props.templates[props.variant]) return `${variantLabel(props.variant)} template`
  if (draft !== props.ran) return "Edited · not run"
  if (props.running) return "Edited · running"
  if (props.failure === null) return "Edited · active"
  // In the gate's own plain words: a time limit timed the edit out; a memory or output limit stopped it.
  const reason = props.failure.reason
  return reason === "timeout"
    ? "Edited · timed out"
    : reason === "heap" || reason === "output"
      ? "Edited · stopped"
      : "Edited · error"
}

const variantItems: ReadonlyArray<{ readonly value: RuleVariant; readonly label: string }> = [
  { value: "buggy", label: "Buggy" },
  { value: "fixed", label: "Fixed" },
]

const LivePolicyEditorDef = Html.component({
  name: "LivePolicyEditor",
  props: LivePolicyEditorProps,
  model: LivePolicyEditorModel,
  message: LivePolicyEditorMessage,
  events: LivePolicyEditorEvents,
})

export const LivePolicyEditor = LivePolicyEditorDef.make({
  init: ($) => ({ draft: $.props.initialSource, base: $.props.initialSource, reset: $.props.reset }),
  update: {
    UpdatedSource: ($, { source }) =>
      $.evolve({ draft: source, base: $.props.initialSource, reset: $.props.reset }).emit(
        LivePolicyEditorEvents.EditedDraft({ source })
      ),
    // A source the editor sends becomes the page's source: the draft is in step with it.
    ClickedRun: ($) => {
      const source = shownDraft($.model, $.props)
      return $.evolve({ draft: source, base: source, reset: $.props.reset }).emit(
        LivePolicyEditorEvents.RequestedRun({ source })
      )
    },
    ClickedAutoTune: ($) => {
      const source = shownDraft($.model, $.props)
      return $.evolve({ draft: source, base: source, reset: $.props.reset }).emit(
        LivePolicyEditorEvents.RequestedAutoTune({ source })
      )
    },
    ClickedInjectLoop: ($) => {
      const source = injectLoop(shownDraft($.model, $.props))
      return $.evolve({ draft: source, base: source, reset: $.props.reset }).emit(
        LivePolicyEditorEvents.RequestedInjectLoop({ source })
      )
    },
    ClickedRestoreTemplate: ($) => {
      const template = $.props.templates[$.props.variant]
      return $.evolve({ draft: template, base: template, reset: $.props.reset }).emit(
        LivePolicyEditorEvents.PickedRule({ variant: $.props.variant })
      )
    },
    ToggledRuleSwitch: ($, { value }) => {
      // A toggle pressed off reports no value: that is the active rule, pressed again, and one rule simply stays
      // selected. On an edited draft neither key is pressed, so either one reports its own rule and puts its
      // template back.
      const variant = value[0] ?? $.props.variant
      if (!isVariant(variant)) return $.model
      const template = $.props.templates[variant]
      if (variant === $.props.variant && shownDraft($.model, $.props) === template) return $.model
      return $.evolve({ draft: template, base: template, reset: $.props.reset }).emit(
        LivePolicyEditorEvents.PickedRule({ variant })
      )
    },
  },
  view: (h, model) => {
    const props = h.props
    const draft = shownDraft(model, props)
    const lines = draft.split("\n")
    const template = props.templates[props.variant]
    const edited = draft !== template
    const other: RuleVariant = props.variant === "buggy" ? "fixed" : "buggy"
    const pending = draft !== props.ran
    // Pin inline diagnostics strictly to the source that produced them: editing past a fault clears stale line marks.
    const errorLine = pending ? null : (props.failure?.line ?? null)
    // The inline alert belongs to faults in the code itself, pinned to a line: a compile or runtime error. A sandbox
    // stop (time, memory, output) is the matrix's and the case panel's to tell, so the code keeps its full height.
    const alert =
      !pending && props.failure !== null && (props.failure.reason === "compile" || props.failure.reason === "runtime")
        ? props.failure
        : null
    const busy = props.running && !pending
    const tuning = props.sweeping && !pending
    const columns = lines.reduce((widest, line) => Math.max(widest, line.length), 0)
    // The rows up to the policy function's closing brace, plus the row the bottom fade dims: the editor is never
    // shorter than that, so the whole function is in view, its brace clear of the fade, and only the type
    // declarations below it scroll. The template's function plus one row, and `POLICY_FLOOR`, are the floor, so the
    // line Test infinite loop adds fits without moving the columns' bottom rail.
    const policyRows = Math.max(
      policyFunctionRows(lines, Math.min(lines.length, 20)) + 1,
      policyFunctionRows(template.split("\n"), 19) + 1,
      POLICY_FLOOR
    )
    return h.div
      .class("editor")
      .attrs({
        "data-edited": String(edited),
        "data-variant": props.variant,
        "data-failed": String(props.failure !== null && !pending),
        "data-alert": String(alert !== null),
      })
      .children(
        h.div
          .class("deck")
          .attrs({ role: "group", "aria-label": "Policy actions" })
          .children(
            h.div.class("deck-row", "deck-main").children(
              h.button
                .class("key", autoTuneKeyClass[props.autoTune])
                .attrs({
                  id: "auto-tune",
                  type: "button",
                  title: `Try 7 ${props.paramName.toLowerCase()} values against all 50 cases and pick the best safe one`,
                })
                .disabled(tuning)
                .on("click", LivePolicyEditorMessage.ClickedAutoTune())
                .children(tuning ? "Tuning…" : "Run Auto-Tune"),
              h.button
                .class("key", "key-run")
                .attrs({ id: "run-scenarios", type: "button", title: "Run this rule on all 50 cases" })
                .disabled(busy)
                .on("click", LivePolicyEditorMessage.ClickedRun())
                .children(busy ? "Running…" : "Run 50 Cases")
            ),
            h.div.class("deck-row", "deck-utility").children(
              // An edited draft is neither template, so neither key reads as pressed; either one puts its template back.
              ToggleGroup(h, {
                key: "rule",
                props: { value: edited ? [] : [props.variant], items: variantItems.map(({ value }) => ({ value })) },
                onEmit: ({ value }) => LivePolicyEditorMessage.ToggledRuleSwitch({ value }),
                view: (toggleGroup) =>
                  toggleGroup
                    .root(
                      h.div.class("switch", "switch-rule").attrs({ id: "rule-switch", "aria-label": "Rule template" })
                    )
                    .children(
                      variantItems.map((item) =>
                        toggleGroup
                          .item({
                            element: h.button.key(item.value).attrs({
                              "data-variant": item.value,
                              title:
                                item.value === props.variant && edited
                                  ? `Restore the ${item.value} template`
                                  : `Load the ${item.value} template`,
                            }),
                            value: item.value,
                          })
                          .children(h.span.class("switch-led").attr("aria-hidden", "true"), item.label)
                      )
                    ),
              }),
              h.button
                .class("key", "key-ghost", "key-loop")
                .attrs({
                  id: "inject-loop",
                  type: "button",
                  title:
                    "Put while (true) {} at the top of the rule and run it: the sandbox stops it at its time budget",
                })
                .on("click", LivePolicyEditorMessage.ClickedInjectLoop())
                .children("Test infinite loop")
            )
          ),
        // Always present (and boxless when empty), so a failure coming or going never remounts the field below it.
        h.div.class("editor-alerts").children(
          alert !== null &&
            h.div
              .class("editor-error")
              .attrs({ role: "alert", id: "editor-error" })
              .children(
                h.span.class("editor-error-line").children(alert.line !== null ? `Line ${alert.line}` : "Error"),
                h.span.class("editor-error-text").children(alert.message),
                h.button
                  .class("key", "key-restore", "key-compact")
                  .attrs({
                    id: "editor-restore",
                    type: "button",
                    title: `Put the ${props.variant} template back and run it`,
                  })
                  .on("click", LivePolicyEditorMessage.ClickedRestoreTemplate())
                  .children("Restore template")
              )
        ),
        // The code well: a top bar with the field's hint and, once the draft differs from its template, its status;
        // then the code. A clean template's status is still announced, without a pill repeating the switch above.
        // The policy's row count sizes the well (its floor), and the code's window is cut to whole rows inside it.
        h.div
          .class("editor-well")
          .style({ "--policy-rows": String(policyRows) })
          .children(
            h.div.class("editor-bar").children(
              h.span.class("editor-hint").attr("id", "editor-hint").children(
                "Editable TypeScript",
                // Keyboard keys: a phone drops this part.
                h.span.class("editor-hint-keys").children(" · Tab indents · Esc exits editor")
              ),
              h.span
                .class(
                  "badge",
                  edited ? "badge-dirty" : "badge-clean",
                  !edited && "sr-only",
                  edited && props.failure !== null && !pending && !props.running && "badge-fault"
                )
                .attrs({ id: "dirty-badge", role: "status" })
                .children(badgeText(props, draft)),
              // Phones only: the Buggy | Fixed switch sits a screen above the code, so the code's own bar can flip it.
              h.button
                .class("inline-link", "editor-switch")
                .attrs({
                  id: "editor-switch",
                  type: "button",
                  title: `Load the ${other} template and run it`,
                })
                .on("click", LivePolicyEditorMessage.ToggledRuleSwitch({ value: [other] }))
                .children(`Switch to ${variantLabel(other)}`)
            ),
            // The code is as wide as its longest line (`--cols`), so a long line scrolls instead of being clipped.
            h.div
              .class("editor-scroll")
              .style({ "--cols": String(columns) })
              .onMount(RestoreDraft({ source: draft }))
              .children(
                h.div
                  .class("editor-gutter")
                  .attr("aria-hidden", "true")
                  .children(
                    lines.map((_, index) =>
                      h.div.class("editor-num", index + 1 === errorLine && "is-error").children(String(index + 1))
                    )
                  ),
                h.div.class("editor-code").children(
                  h.pre
                    .class("editor-hl")
                    .attr("aria-hidden", "true")
                    .children(HighlightedRows(h, draft, errorLine)),
                  h.textarea
                    .class("editor-input")
                    .attrs({
                      id: "policy-source",
                      spellcheck: "false",
                      autocapitalize: "off",
                      autocomplete: "off",
                      autocorrect: "off",
                      wrap: "off",
                      rows: String(lines.length),
                      "aria-label": "Policy TypeScript source",
                      "aria-describedby": "editor-hint",
                    })
                    .value(draft)
                    .on("input", ({ value }) => LivePolicyEditorMessage.UpdatedSource({ source: value }))
                )
              ),
            // Laid over the last whole row in view: it dims that row, number and code alike, while more lines are below,
            // so the window's bottom edge never reads as a line cut in half.
            h.div.class("editor-fade").attr("aria-hidden", "true")
          )
      )
  },
})
