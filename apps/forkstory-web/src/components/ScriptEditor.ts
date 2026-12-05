import { Component, Mount, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Option, Schema } from "effect"

import { hasStoryBug, injectStoryBug, storySpec } from "#domain/GlassLedger"
import { canonicalStoryTypeScript } from "#domain/Programs"
import { StoryId } from "#domain/SealToken"

import { ScriptProblem } from "../AppMessage.ts"
import { CodeTokens } from "./Code.ts"
import { ExplainButton, ExplainCallout, ExplainId } from "./Explain.ts"

export const ScriptEditorMessage = UiSchema.TaggedEnum({
  UpdatedDraft: { text: Schema.String },
  ClickedInjectBug: {},
  ClickedReprove: {},
  ClickedRestore: {},
  ClickedExplain: { id: ExplainId },
  ClickedCloseExplain: {},
})
export type ScriptEditorMessage = typeof ScriptEditorMessage.Type

/** The editor asks its parent to prove the story as it now reads, or notes when the draft diverges. */
export const ScriptEditorEvents = UiSchema.TaggedEnum({
  UpdatedSource: { source: Schema.String },
  RequestedProve: { source: Schema.String },
  RequestedToggleExplain: { id: ExplainId },
  RequestedCloseExplain: {},
})
export type ScriptEditorEvents = typeof ScriptEditorEvents.Type

export const ScriptEditorProps = Schema.Struct({
  story: StoryId,
  initialSource: Schema.String,
  problem: Schema.NullOr(ScriptProblem),
  proving: Schema.Boolean,
  live: Schema.Boolean,
  explainAll: Schema.Boolean,
  openExplain: Schema.NullOr(ExplainId),
})
export type ScriptEditorProps = typeof ScriptEditorProps.Type

export const ScriptEditorModel = Schema.Struct({ draft: Schema.String, note: Schema.NullOr(Schema.String) })
export type ScriptEditorModel = typeof ScriptEditorModel.Type

/**
 * Restores textarea defaultValue after SSR hydration (`@effect/ui@d4a95d4` textarea hydration behavior).
 */
export const RestoreDefaultText = Mount.make(
  "RestoreDefaultText",
  { args: { text: Schema.String } },
  (node: HTMLTextAreaElement, { text }) =>
    Effect.sync(() => {
      if (node.defaultValue === "" && text !== "") node.defaultValue = text
    }).pipe(Effect.as(Component.noop))
)

const ScriptEditorDef = Html.component({
  name: "ScriptEditor",
  props: ScriptEditorProps,
  model: ScriptEditorModel,
  message: ScriptEditorMessage,
  events: ScriptEditorEvents,
})

const prove = (source: string) => ScriptEditorEvents.RequestedProve({ source })

/**
 * Editable TypeScript source for the active story. Re-keyed by `(story, draftNonce)` by the parent whenever
 * switching stories or flipping the `Clean Draft | Broken Draft` toggle so the draft always matches cleanly.
 */
export const ScriptEditor = ScriptEditorDef.make({
  init: ($) => ({
    draft: $.props.initialSource,
    note: hasStoryBug($.props.story, $.props.initialSource) ? storySpec($.props.story).bugExplanation : null,
  }),
  update: {
    UpdatedDraft: ($, { text }) =>
      $.evolve({ draft: text, note: null }).emit(ScriptEditorEvents.UpdatedSource({ source: text })),
    ClickedInjectBug: ($) => {
      const story = $.props.story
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
    ClickedExplain: ($, { id }) => $.emit(ScriptEditorEvents.RequestedToggleExplain({ id })),
    ClickedCloseExplain: ($) => $.emit(ScriptEditorEvents.RequestedCloseExplain()),
  },
  view: (h, model) => {
    const { explainAll, live, openExplain, problem, proving, story } = h.props
    const spec = storySpec(story)
    const canonical = canonicalStoryTypeScript(story)
    const lines = model.draft.split("\n")
    const bugged = hasStoryBug(story, model.draft)
    const edited = model.draft !== canonical
    return h.section
      .class("editor")
      .attr("aria-label", `${spec.fileName} editor`)
      .children(
        h.header.class("editor-head").children(
          h.div.class("file-title").children(
            h.span.class("file-name").children(spec.fileName),
            h.span
              .class("file-meta")
              .children(
                bugged
                  ? `${lines.length} lines · broken draft`
                  : edited
                    ? `${lines.length} lines · edited`
                    : `${lines.length} lines · clean draft`
              ),
            h.span.class("edit-badge").children("editable"),
            ExplainButton(h, {
              story,
              id: "editor",
              openId: openExplain,
              live,
              align: "left",
              onToggle: (id) => ScriptEditorMessage.ClickedExplain({ id }),
              onClose: () => ScriptEditorMessage.ClickedCloseExplain(),
            })
          ),
          h.div.class("editor-actions").children(
            h.button
              .class("btn", "danger-outline")
              .attrs({ type: "button", disabled: !live || bugged ? "" : undefined, "data-testid": "inject-bug" })
              .on("click", ScriptEditorMessage.ClickedInjectBug())
              .children("Load Broken Draft"),
            h.button
              .class("btn", "primary")
              .attrs({
                type: "button",
                disabled: !live ? "" : undefined,
                "aria-busy": proving ? "true" : "false",
                "data-testid": "verify-script",
              })
              .on("click", ScriptEditorMessage.ClickedReprove())
              .children(proving ? "Verifying…" : "Verify Story"),
            h.button
              .class("btn", "ghost")
              .attrs({ type: "button", disabled: !live || !edited ? "" : undefined, "data-testid": "restore-clean" })
              .on("click", ScriptEditorMessage.ClickedRestore())
              .children("Restore Clean Draft")
          )
        ),
        ExplainCallout(h, {
          story,
          id: "editor",
          visible: explainAll,
          live,
          onInspect: (id) => ScriptEditorMessage.ClickedExplain({ id }),
        }),
        (problem !== null || model.note !== null) &&
          h.p
            .class("editor-note", problem !== null && "is-error", bugged && problem === null && "is-bug-note")
            .attr("role", problem !== null ? "alert" : "status")
            .children(
              problem === null
                ? (model.note ?? "")
                : `${problem.line === null ? "" : `Line ${problem.line}: `}${problem.message}`
            ),
        h.div.class("editor-body").children(
          h.ol
            .class("editor-gutter")
            .attr("aria-hidden", "true")
            .children(
              lines.map((line, index) =>
                h.li
                  .key(`g${index}`)
                  .class(problem?.line === index + 1 && "is-error", line.includes(spec.bugLineMatch) && "is-bug")
                  .children(String(index + 1).padStart(2, "0"))
              )
            ),
          h.div.class("editor-field").children(
            h.pre
              .class("editor-highlight")
              .attr("aria-hidden", "true")
              .children(
                lines.map((line, index) =>
                  h.span
                    .key(`h${index}`)
                    .class(
                      "hl-line",
                      problem?.line === index + 1 && "is-error",
                      line.includes(spec.bugLineMatch) && "is-bug"
                    )
                    .children(CodeTokens(h, line))
                )
              ),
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
              .on("input", ({ value }) => ScriptEditorMessage.UpdatedDraft({ text: value }))
              .onMount(RestoreDefaultText({ text: model.draft }))
          )
        )
      )
  },
})
