import { bundledSource } from "#domain/bundled-source"
import { lineDiff, plainLines } from "#domain/diff"
import type { Playback } from "#domain/playback"
import { scenarioMeta } from "#domain/scenario-catalog"

import { AppMessage } from "../app-message.ts"
import { activeSourceOf, AppDef } from "../app-state.ts"
import type { AppModel, Shown } from "../app-state.ts"
import { searchOf } from "../routes.ts"
import { CodeReel, codeProps } from "./code-reel.ts"
import { Icon } from "./icons.ts"
import { LivePrEditor } from "./live-pr-editor.ts"

const onEmit = {
  RequestedRun: ({ source }: { readonly source: string }) => AppMessage.RequestedRunEditor({ source }),
  RequestedReset: () => AppMessage.RequestedResetEditor(),
  RequestedDone: () => AppMessage.ToggledEditLiveSwitch({ checked: false }),
  RequestedToggleHint: () => AppMessage.ClickedHintToggle(),
}

const editorProps = (model: AppModel, shown: Shown, playback: Playback | null) => {
  const { tape, pr } = searchOf(model.route)
  const meta = scenarioMeta[tape]
  const bundled = bundledSource[tape][pr]
  const source = activeSourceOf(model, tape, pr)
  const { fault = null, event = null } = playback ?? {}

  return {
    file: meta.file,
    bundled,
    initialSource: source,
    requested: source,
    ran: shown.run?.source ?? null,
    failure: shown.failure,
    failedSource: shown.failure === null ? null : source,
    running: shown.waiting,
    faultLine: fault?.line ?? null,
    faultTick: fault?.tick ?? null,
    activeLine: event?.line ?? null,
    activeLane: event?.lane ?? null,
    activeTick: event?.tick ?? null,
    hint: pr === "buggy" ? { open: model.hintOpen, text: meta.fix } : null,
  }
}

export const CodeBench = AppDef.fragment((h, model: AppModel, shown: Shown, playback: Playback | null) => {
  const { tape, pr } = searchOf(model.route)
  const meta = scenarioMeta[tape]
  const bundled = bundledSource[tape][pr]
  const edited = model.edits[tape][pr]
  const source = activeSourceOf(model, tape, pr)
  const fixed = pr === "fixed" && edited === null

  const diff = fixed
    ? lineDiff(bundledSource[tape].buggy.trimEnd(), bundled.trimEnd())
    : plainLines(source.replace(/\n$/u, ""))

  const key = `${tape}-${pr}` as const

  return h.section
    .class("panel", "code-panel", model.editing && "is-editing", fixed && "is-fixed")
    .attrs({ id: "pr-desk", "aria-label": "Code View", "data-variant": pr })
    .children(
      h.div.class("panel-head").children(
        h.h2.children(Icon(h, "code"), "Code"),
        h.span.class("file").children(meta.file),
        edited !== null && h.span.class("edit-stamp").children("Your edit"),
        fixed &&
          !model.editing &&
          h.span
            .class("diff-stat")
            .children(
              h.span.class("diff-add").children(`+${diff.added}`),
              h.span.class("diff-del").children(`−${diff.removed}`)
            ),
        h.div.class("code-tools").children(
          !model.editing &&
            pr === "buggy" &&
            h.button
              .class("hint-toggle")
              .attrs({ type: "button", id: "hint-toggle", "aria-expanded": model.hintOpen ? "true" : "false" })
              .on("click", AppMessage.ClickedHintToggle())
              .children(model.hintOpen ? "Hide hint" : "Hint"),
          h.button
            .class("key", "edit-key")
            .attrs({ id: "edit-live", type: "button", "aria-pressed": model.editing ? "true" : "false" })
            .on("click", AppMessage.ToggledEditLiveSwitch({ checked: !model.editing }))
            .children(Icon(h, "edit"), "Edit Live")
        )
      ),
      !model.editing && model.hintOpen && pr === "buggy" && h.p.class("desk-hint").id("fix-hint").children(meta.fix),
      model.editing
        ? h.keepAlive((slot) => LivePrEditor(slot, { key, props: editorProps(model, shown, playback), onEmit }))
        : CodeReel(h, {
            key: "reel",
            props: codeProps("pr-code", meta.file, diff, playback),
          })
    )
})
