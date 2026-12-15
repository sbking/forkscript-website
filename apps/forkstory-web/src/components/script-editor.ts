import { Component, Mount, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Option, Schema } from "effect"

import { canonicalStoryTypeScript, proverHandler } from "#domain/programs"
import { StoryIdSchema } from "#domain/seal-token"
import { hasStoryBug, injectStoryBug, storySpec } from "#domain/story-catalog"

import { ScriptProblemSchema } from "../app-message.ts"
import { CodeTokens } from "./code.ts"
import { RevealPausedLine } from "./reveal-paused-line.ts"
import { listingLines } from "./script-margin.ts"

export const ScriptEditorMessageSchema = UiSchema.TaggedEnum({
  UpdatedDraft: { text: Schema.String },
  ClickedInjectBug: {},
  ClickedReprove: {},
  SelectedFile: { handler: Schema.Boolean },
  ClickedRestore: {},
})

export type ScriptEditorMessage = typeof ScriptEditorMessageSchema.Type

export const ScriptEditorEventsSchema = UiSchema.TaggedEnum({
  UpdatedSource: { source: Schema.String },
  RequestedProve: { source: Schema.String },
})

export type ScriptEditorEvents = typeof ScriptEditorEventsSchema.Type

export const ScriptEditorPropsSchema = Schema.Struct({
  story: StoryIdSchema,
  initialSource: Schema.String,
  problem: Schema.NullOr(ScriptProblemSchema),
  proving: Schema.Boolean,
  live: Schema.Boolean,
})

export type ScriptEditorProps = typeof ScriptEditorPropsSchema.Type

export const ScriptEditorModelSchema = Schema.Struct({
  draft: Schema.String,
  handler: Schema.Boolean,
  note: Schema.NullOr(Schema.String),
})

export type ScriptEditorModel = typeof ScriptEditorModelSchema.Type

export const RestoreDefaultText = Mount.make(
  "RestoreDefaultText",
  { args: { text: Schema.String } },
  (node: HTMLTextAreaElement, { text }) =>
    Effect.sync(() => {
      if (node.defaultValue === "" && text !== "") {
        node.defaultValue = text
      }
    }).pipe(Effect.as(Component.noop))
)

const ScriptEditorDef = Html.component({
  name: "ScriptEditor",
  props: ScriptEditorPropsSchema,
  model: ScriptEditorModelSchema,
  message: ScriptEditorMessageSchema,
  events: ScriptEditorEventsSchema,
})

const prove = (source: string) => ScriptEditorEventsSchema.RequestedProve({ source })

export const ScriptEditor = ScriptEditorDef.make({
  init: ($) => ({
    draft: $.props.initialSource,
    handler: false,
    note: hasStoryBug($.props.story, $.props.initialSource) ? storySpec($.props.story).bugExplanation : null,
  }),
  update: {
    SelectedFile: ($, { handler }) => $.evolve({ handler }),
    UpdatedDraft: ($, { text }) =>
      $.evolve({ draft: text, note: null }).emit(ScriptEditorEventsSchema.UpdatedSource({ source: text })),
    ClickedInjectBug: ($) => {
      const { story } = $.props
      const spec = storySpec(story)

      return Option.match(injectStoryBug(story, $.model.draft), {
        onNone: () =>
          $.evolve({
            note: hasStoryBug(story, $.model.draft)
              ? spec.bugExplanation
              : `The target condition was edited away—restore Clean Draft to test the Broken Draft bug.`,
          }),
        onSome: (draft) => $.evolve({ draft, note: spec.bugExplanation }).emit(prove(draft)),
      })
    },
    ClickedReprove: ($) => ($.props.proving ? $.model : $.emit(prove($.model.draft))),
    ClickedRestore: ($) => {
      const canonical = canonicalStoryTypeScript($.props.story)

      return $.evolve({ draft: canonical, note: null }).emit(prove(canonical))
    },
  },
  view: (h, model) => {
    const { live, problem, proving, story } = h.props
    const spec = storySpec(story)
    const canonical = canonicalStoryTypeScript(story)
    const lines = listingLines(model.handler ? proverHandler(story) : model.draft)
    const bugged = hasStoryBug(story, model.draft)
    const edited = model.draft !== canonical

    const statusNote = () => {
      if (problem !== null) {
        return `${problem.line === null ? "" : `Line ${problem.line}: `}${problem.message}`
      }

      return model.note ?? ""
    }

    const showNote = () => !model.handler && (problem !== null || model.note !== null)

    return h.section
      .class("editor")
      .attr("aria-label", `${spec.fileName} editor`)
      .children(
        h.header.class("editor-head").children(
          h.div.class("file-tabs").children(
            ...[false, true].map((handler) =>
              h.button
                .key(String(handler))
                .class("file-tab")
                .attrs({ type: "button", "aria-pressed": handler === model.handler ? "true" : "false" })
                .on("click", ScriptEditorMessageSchema.SelectedFile({ handler }))
                .children(
                  handler ? "prover-handler.ts" : spec.fileName,
                  h.span.class("edit-badge").children(handler ? "Read-only" : "Editable")
                )
            )
          ),
          !model.handler &&
            h.div.class("editor-actions").children(
              h.button
                .class("btn", "danger-outline")
                .attrs({ type: "button", disabled: !live || bugged ? "" : undefined, "data-testid": "inject-bug" })
                .on("click", ScriptEditorMessageSchema.ClickedInjectBug())
                .children("Load Broken Draft"),
              h.button
                .class("btn", "primary")
                .attrs({
                  type: "button",
                  disabled: live ? undefined : "",
                  "aria-busy": proving ? "true" : "false",
                  "data-testid": "verify-script",
                })
                .on("click", ScriptEditorMessageSchema.ClickedReprove())
                .children(proving ? "Verifying…" : "Verify Story"),
              h.button
                .class("btn", "ghost")
                .attrs({ type: "button", disabled: !live || !edited ? "" : undefined, "data-testid": "restore-clean" })
                .on("click", ScriptEditorMessageSchema.ClickedRestore())
                .children("Restore Clean Draft")
            )
        ),
        showNote() &&
          h.p
            .class("editor-note", problem !== null && "is-error", bugged && problem === null && "is-bug-note")
            .attr("role", problem === null ? "status" : "alert")
            .children(statusNote()),
        h.div
          .key(model.handler ? "prover" : "editable")
          .class("editor-body")
          .attr("data-focus", String(problem?.line ?? bugged))
          .onMount(RevealPausedLine())
          .children(
            h.ol
              .class("editor-gutter")
              .attr("aria-hidden", "true")
              .children(
                lines.map(({ line, text }) =>
                  h.li
                    .key(`g${line}`)
                    .class(
                      !model.handler && problem?.line === line && "is-error",
                      !model.handler && text.includes(spec.bugLineMatch) && "is-bug"
                    )
                    .children(String(line).padStart(2, "0"))
                )
              ),
            h.div.class("editor-field").children(
              h.pre
                .class("editor-highlight")
                .attr("aria-hidden", "true")
                .children(
                  lines.map(({ line, text }) =>
                    h.span
                      .key(`h${line}`)
                      .class(
                        "hl-line",
                        !model.handler && problem?.line === line && "is-error",
                        !model.handler && text.includes(spec.bugLineMatch) && "is-bug"
                      )
                      .children(CodeTokens(h, text))
                  )
                ),
              !model.handler &&
                h.textarea
                  .class("editor-input")
                  .attrs({
                    "aria-label": `${spec.fileName} story source (TypeScript)`,
                    spellcheck: "false",
                    autocapitalize: "off",
                    autocomplete: "off",
                    wrap: "off",
                    rows: String(lines.length),
                  })
                  .value(model.draft)
                  .on("input", ({ value }) => ScriptEditorMessageSchema.UpdatedDraft({ text: value }))
                  .onMount(RestoreDefaultText({ text: model.draft }))
            )
          )
      )
  },
})
