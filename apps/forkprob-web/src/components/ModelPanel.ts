/**
 * The model under the companion figure: the code that produced the run on screen (the bundled model, or the user's
 * edit that ran), with the solver it ran under and the way to the editor. The same lines run under Exact, Importance
 * and Particles; the `p.*` calls in them are where the figure beside it branches, samples or weighs a path.
 *
 * A newer edit that failed never takes the place of the code that ran: the panel keeps showing what produced the
 * figures, and says that the latest edit has an error.
 */
import type { BayesKind, DemoId } from "#domain/Demos"
import type { EngineMode } from "#domain/Engine"
import { modelExcerpt } from "#domain/Highlight"

import { AppMessage, type ExplainTopic } from "../AppMessage.ts"
import { CodeListing } from "./Code.ts"
import { ExplainButton, XrayCallout, type XrayCopy } from "./Explain.ts"
import type { H } from "./Plate.ts"

export const solverName: Record<EngineMode, string> = { exact: "Exact", importance: "Importance", smc: "Particles" }

/**
 * The function a demo's panel shows. The bundled Bayes model shows the problem on screen (`medical` or `monty`); an
 * edited source is shown from its own `model`, since its helpers may be renamed, rewritten or gone.
 */
export const modelOpening = (demo: DemoId, bayesKind: BayesKind, bundled = true): string =>
  demo === "bayes" && bundled
    ? bayesKind === "medical"
      ? "function medical("
      : "function monty("
    : "export function model("

/**
 * Why the panel isn't showing the latest request: `edit` when an edit failed and the previous model's run is on
 * screen, `edit-first` when an edit failed before anything ran, `run` when the bundled model's run failed.
 */
export type PanelFailure = "edit" | "edit-first" | "run"

/** The file a demo's model lives in, as the editor names it. */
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
    /** The source that produced the run on screen. */
    readonly source: string
    readonly bundled: string
    readonly engine: EngineMode
    readonly bayesKind: BayesKind
    readonly failure: PanelFailure | null
    /** Active inline explain popover topic, if any. */
    readonly activeExplain?: ExplainTopic | null
    /** X-ray callout shown over the model panel when global guide mode is active. */
    readonly xray?: XrayCopy | null
  }
) => {
  const edited = options.source !== options.bundled
  const excerpt = modelExcerpt(options.source, modelOpening(options.demo, options.bayesKind, !edited))
  const solver = solverName[options.engine].toUpperCase()
  const end = excerpt.start + excerpt.lines.length - 1
  // The file and the lines shown, so a listing that starts at line 3 (or 14) reads as a cut, not an accident.
  const where = `lines ${excerpt.start}–${end}`
  return h.section
    .class("model-panel", options.xray != null && "xray-region")
    .attrs({ id: "model-panel", "aria-labelledby": "model-panel-title" })
    .children(
      options.xray != null && XrayCallout(h, { copy: options.xray, pointer: "down" }),
      h.div.class("model-head").children(
        h.h3
          .class("model-title")
          .attr("id", "model-panel-title")
          .children(
            h.span.class("model-file").children(modelFile(options.demo)),
            // The solver suffix gives way first on a narrow phone, so the file, its lines and Edit Model share one row.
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
          ExplainButton(h, {
            topic: "model",
            label: "Explain the probabilistic model code",
            active: options.activeExplain === "model",
            compact: true,
          }),
          // A failure's own banner below carries the way to the editor: one link, not two stacked.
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
