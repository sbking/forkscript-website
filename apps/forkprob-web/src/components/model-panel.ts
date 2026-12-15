import type { BayesKind, DemoId } from "#domain/demos"
import type { EngineMode } from "#domain/engine"
import { modelExcerpt } from "#domain/highlight"

import { AppMessage } from "../app-message.ts"
import { CodeListing } from "./code.ts"
import { XrayCallout } from "./explain.ts"
import type { XrayCopy } from "./explain.ts"
import type { H } from "./plate.ts"

export const solverName: Record<EngineMode, string> = { exact: "Exact", importance: "Importance", smc: "Particles" }

export const modelOpening = (demo: DemoId, bayesKind: BayesKind, bundled = true): string => {
  if (demo !== "bayes" || !bundled) {
    return "export function model("
  }

  return bayesKind === "medical" ? "function medical(" : "function monty("
}

export type PanelFailure = "edit" | "edit-first" | "run"

export const modelFile = (demo: DemoId): string => `${demo}.model.ts`

export const failureNote: Record<PanelFailure, string> = {
  edit: "Latest edit has an error — showing previous model.",
  "edit-first": "Latest edit has an error — it has not run.",
  run: "The latest run hit an error — showing the previous result.",
}

export const ModelPanel = (
  h: H,
  options: {
    readonly demo: DemoId
    readonly source: string
    readonly bundled: string
    readonly engine: EngineMode
    readonly bayesKind: BayesKind
    readonly failure: PanelFailure | null

    readonly xray: XrayCopy | null
  }
) => {
  const edited = options.source !== options.bundled
  const excerpt = modelExcerpt(options.source, modelOpening(options.demo, options.bayesKind, !edited))
  const solver = solverName[options.engine].toUpperCase()
  const end = excerpt.start + excerpt.lines.length - 1
  const where = `lines ${excerpt.start}–${end}`

  return h.section
    .class("model-panel", options.xray !== null && "xray-region")
    .attrs({ id: "model-panel", "aria-labelledby": "model-panel-title" })
    .children(
      options.xray !== null && XrayCallout(h, { copy: options.xray, pointer: "down" }),
      h.div.class("model-head").children(
        h.h3
          .class("model-title")
          .attr("id", "model-panel-title")
          .children(
            h.span.class("model-file").children(modelFile(options.demo)),
            edited
              ? h.span
                  .class("model-title-sub")
                  .children(
                    ` · ${where} · `,
                    h.span.class("model-edited").attr("id", "model-edited").children("YOUR EDIT"),
                    h.span.class("model-title-solver").children(` · UNDER ${solver}`)
                  )
              : h.span
                  .class("model-title-sub")
                  .children(` · ${where}`, h.span.class("model-title-solver").children(` · UNCHANGED UNDER ${solver}`))
          ),
        h.div.class("model-head-actions").children(
          options.failure === null &&
            h.button
              .class("link-btn", "model-edit")
              .attrs({ id: "edit-model", type: "button" })
              .on("click", AppMessage.SelectedPlateTab({ value: "model" }))
              .children("Edit Model →")
        )
      ),
      options.failure !== null &&
        h.p
          .class("model-failure")
          .attrs({ id: "model-failure", role: "status" })
          .children(
            h.span.children(failureNote[options.failure]),
            " ",
            h.button
              .class("link-btn", "model-failure-link")
              .attrs({ id: "fix-model", type: "button" })
              .on("click", AppMessage.SelectedPlateTab({ value: "model" }))
              .children("Fix in Edit Model →")
          ),
      CodeListing(h, {
        start: excerpt.start,
        lines: excerpt.lines,
        id: "model-code",
        label: `The model's code, from line ${excerpt.start}`,
        className: "model-code",
      })
    )
}
