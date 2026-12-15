import { Component, Mount, UiSchema } from "@effect/ui"
import { ToggleGroup } from "@effect/ui-kit"
import { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"

import { HighlightedRows } from "#domain/highlight"
import { injectLoop } from "#domain/policy-ast"

import { RuleVariantSchema, SimFailureReasonSchema } from "../domain/sim.ts"
import type { RuleVariant } from "../domain/sim.ts"

export const AutoTuneToneSchema = Schema.Literals(["hero", "tune", "quiet"])

export type AutoTuneTone = typeof AutoTuneToneSchema.Type

export const autoTuneKeyClass: Record<AutoTuneTone, string> = { hero: "key-hero", tune: "key-tune", quiet: "key-quiet" }

export const LivePolicyEditorPropsSchema = Schema.Struct({
  file: Schema.String,
  templates: Schema.Struct({ buggy: Schema.String, fixed: Schema.String }),
  variant: RuleVariantSchema,
  initialSource: Schema.String,
  ran: Schema.String,
  failure: Schema.NullOr(
    Schema.Struct({ message: Schema.String, line: Schema.NullOr(Schema.Int), reason: SimFailureReasonSchema })
  ),
  running: Schema.Boolean,
  sweeping: Schema.Boolean,
  paramName: Schema.String,
  paramText: Schema.String,
  reset: Schema.Int,
  autoTune: AutoTuneToneSchema,
})

export type LivePolicyEditorProps = typeof LivePolicyEditorPropsSchema.Type

export const LivePolicyEditorModelSchema = Schema.Struct({
  draft: Schema.String,
  base: Schema.String,
  reset: Schema.Int,
})

export type LivePolicyEditorModel = typeof LivePolicyEditorModelSchema.Type

export const LivePolicyEditorMessage = UiSchema.TaggedEnum({
  UpdatedSource: { source: Schema.String },
  ClickedRun: {},
  ClickedAutoTune: {},
  ClickedInjectLoop: {},
  ClickedRestoreTemplate: {},
  ToggledRuleSwitch: { value: Schema.Array(Schema.String) },
})

export const LivePolicyEditorEvents = UiSchema.TaggedEnum({
  EditedDraft: { source: Schema.String },
  RequestedRun: { source: Schema.String },
  RequestedAutoTune: { source: Schema.String },
  RequestedInjectLoop: { source: Schema.String },
  PickedRule: { variant: RuleVariantSchema },
})

const INDENT = "  "

const selectedLines = (input: HTMLTextAreaElement) => {
  const { value } = input
  const start = value.lastIndexOf("\n", input.selectionStart - 1) + 1

  const tail =
    input.selectionEnd > input.selectionStart && value[input.selectionEnd - 1] === "\n"
      ? input.selectionEnd - 1
      : input.selectionEnd

  const found = value.indexOf("\n", tail)
  const end = found === -1 ? value.length : found

  return { start, end, lines: value.slice(start, end).split("\n") }
}

const replaceRange = (
  input: HTMLTextAreaElement,
  start: number,
  end: number,
  text: string,
  select: { readonly start: number; readonly end: number }
) => {
  input.setRangeText(text, start, end, "end")
  const InputEvent = input.ownerDocument.defaultView?.Event

  if (InputEvent) {
    input.dispatchEvent(new InputEvent("input", { bubbles: true }))
  }

  input.setSelectionRange(select.start, select.end)
}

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

  const next = lines.map((line) => {
    if (outdent) {
      return line.replace(/^ {1,2}|^\t/u, "")
    }

    return line === "" ? line : INDENT + line
  })

  const text = next.join("\n")

  if (text === lines.join("\n")) {
    return
  }

  if (multi) {
    replaceRange(input, start, end, text, { start, end: start + text.length + (trailingNewline ? 1 : 0) })
  } else {
    const caret = Math.max(start, from + (next[0]?.length ?? 0) - (lines[0]?.length ?? 0))
    replaceRange(input, start, end, text, { start: caret, end: caret })
  }
}

export const RestoreDraft = Mount.make(
  "RestoreDraft",
  { args: { source: Schema.String } },
  (node: HTMLElement, { source }, changes) => {
    const input = node.querySelector("textarea")

    const toTop = () => {
      if (input !== null && node.ownerDocument.activeElement === input) {
        return
      }

      node.scrollTop = 0
      node.scrollLeft = 0
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (input === null || event.isComposing) {
        return
      }

      if (event.key === "Escape") {
        input.blur()

        return
      }

      if (event.key !== "Tab" || event.metaKey || event.ctrlKey || event.altKey) {
        return
      }

      event.preventDefault()
      indentKey(input, event.shiftKey)
    }

    return Effect.sync(() => {
      if (input === null) {
        return
      }

      if (input.defaultValue === "" && source !== "") {
        input.defaultValue = source
      }

      input.addEventListener("keydown", onKeyDown)
    }).pipe(
      Effect.andThen(
        Stream.runForEach(changes, () =>
          Effect.sync(() => {
            toTop()
            node.ownerDocument.defaultView?.requestAnimationFrame(toTop)
          })
        )
      ),
      Effect.ensuring(Effect.sync(() => input?.removeEventListener("keydown", onKeyDown))),
      Effect.as(Component.noop)
    )
  }
)

const isVariant = Schema.is(RuleVariantSchema)

export const shownDraft = (model: LivePolicyEditorModel, props: LivePolicyEditorProps): string =>
  model.base === props.initialSource && model.reset === props.reset ? model.draft : props.initialSource

const variantLabel = (variant: RuleVariant): string => (variant === "buggy" ? "Buggy" : "Fixed")

export const badgeText = (props: LivePolicyEditorProps, draft: string): string => {
  if (draft === props.templates[props.variant]) {
    return `${variantLabel(props.variant)} template`
  }

  if (draft !== props.ran) {
    return "Edited · not run"
  }

  if (props.running) {
    return "Edited · running"
  }

  if (props.failure === null) {
    return "Edited · active"
  }

  const { reason } = props.failure

  if (reason === "timeout") {
    return "Edited · timed out"
  }

  return reason === "heap" || reason === "output" ? "Edited · stopped" : "Edited · error"
}

const editorState = (props: LivePolicyEditorProps, draft: string) => {
  const lines = draft.split("\n")
  const other: RuleVariant = props.variant === "buggy" ? "fixed" : "buggy"
  const pending = draft !== props.ran
  const failure = pending ? null : props.failure
  let columns = 0

  for (const line of lines) {
    columns = Math.max(columns, line.length)
  }

  return {
    lines,
    columns,
    other,
    edited: draft !== props.templates[props.variant],
    failed: failure !== null,
    alert: failure?.reason === "compile" || failure?.reason === "runtime" ? failure : null,
    errorLine: failure?.line ?? null,
    busy: props.running && !pending,
    tuning: props.sweeping && !pending,
  }
}

const variantItems: readonly { readonly value: RuleVariant; readonly label: string }[] = [
  { value: "buggy", label: "Buggy" },
  { value: "fixed", label: "Fixed" },
]

const LivePolicyEditorDef = Html.component({
  name: "LivePolicyEditor",
  props: LivePolicyEditorPropsSchema,
  model: LivePolicyEditorModelSchema,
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
      const variant = value[0] ?? $.props.variant

      if (!isVariant(variant)) {
        return $.model
      }

      const template = $.props.templates[variant]

      if (variant === $.props.variant && shownDraft($.model, $.props) === template) {
        return $.model
      }

      return $.evolve({ draft: template, base: template, reset: $.props.reset }).emit(
        LivePolicyEditorEvents.PickedRule({ variant })
      )
    },
  },
  view: (h, model) => {
    const { props } = h
    const draft = shownDraft(model, props)
    const { alert, busy, columns, edited, errorLine, failed, lines, other, tuning } = editorState(props, draft)

    return h.div
      .class("editor")
      .attrs({
        "data-edited": String(edited),
        "data-variant": props.variant,
        "data-failed": String(failed),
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
                .children(
                  h.svg
                    .class("key-icon")
                    .attrs({ viewBox: "0 0 20 20", "aria-hidden": "true" })
                    .children(
                      h.path.attrs({
                        fill: "none",
                        stroke: "currentColor",
                        "stroke-width": "1.7",
                        d: "M2 10h17M4 10C10 10 9 4 15 4h4M4 10c6 0 5 6 11 6h4",
                      })
                    ),
                  tuning ? "Tuning…" : "Run Auto-Tune"
                ),
              h.button
                .class("key", "key-run")
                .attrs({ id: "run-scenarios", type: "button", title: "Run this rule on all 50 cases" })
                .disabled(busy)
                .on("click", LivePolicyEditorMessage.ClickedRun())
                .children(
                  h.svg
                    .class("key-icon")
                    .attrs({ viewBox: "0 0 20 20", "aria-hidden": "true" })
                    .children(h.path.attrs({ fill: "currentColor", d: "M5 3l12 7-12 7z" })),
                  busy ? "Running…" : "Run 50 Cases"
                )
            ),
            h.div.class("deck-row", "deck-utility").children(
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
                .children("Test Infinite Loop")
            )
          ),
        h.div.class("editor-alerts").children(
          alert !== null &&
            h.div
              .class("editor-error")
              .attrs({ role: "alert", id: "editor-error" })
              .children(
                h.span.class("editor-error-line").children(alert.line === null ? "Error" : `Line ${alert.line}`),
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
        h.div.class("editor-well").children(
          h.div.class("editor-bar").children(
            h.span
              .class("editor-hint")
              .attr("id", "editor-hint")
              .children(
                "Editable TypeScript",
                h.span.class("editor-hint-keys").children(" · Tab indents · Esc exits editor")
              ),
            h.span
              .class(
                "badge",
                edited ? "badge-dirty" : "badge-clean",
                !edited && "sr-only",
                edited && failed && !props.running && "badge-fault"
              )
              .attrs({ id: "dirty-badge", role: "status" })
              .children(badgeText(props, draft)),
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
            )
        )
      )
  },
})
