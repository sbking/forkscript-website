import { kilobytes, primaryOf, secondaryOf, Workflows } from "#domain/catalog"
import type { FlowNode } from "#domain/flow"
import type { Lane, Session } from "#domain/timeline"
import { nodeOf, rootId } from "#domain/timeline"

import { AppMessage } from "../app-message.ts"
import type { AppModel } from "../app-state.ts"
import { activeNodeOf, factsOf } from "./desk-facts.ts"
import type { H } from "./desk-facts.ts"

const SealMark = (h: H) =>
  h.svg
    .class("intake-mark")
    .attrs({ viewBox: "0 0 44 44", "aria-hidden": "true" })
    .children(
      h.circle.attrs({ cx: "22", cy: "22", r: "20.2", fill: "none", stroke: "currentColor", "stroke-width": "1.6" }),
      h.circle.attrs({
        cx: "22",
        cy: "22",
        r: "17",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "2.75",
        "stroke-dasharray": "0.85 2.12",
      }),
      h.circle.attrs({ cx: "22", cy: "22", r: "13.6", fill: "none", stroke: "currentColor", "stroke-width": "0.9" }),
      h.path.attrs({
        d: "M14.5 22L19.8 27.2L29.4 16.7",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "2.9",
        "stroke-linejoin": "round",
        "stroke-linecap": "round",
      })
    )

const Freeze = (h: H, model: AppModel, node: FlowNode | undefined, lane: Lane) => {
  const frozen = model.seal !== null && model.seal.workflowId === model.workflowId && model.seal.nodeId === node?.id
  const finished = node !== undefined && factsOf(node).summary !== null
  const label = lane === "run" ? "Freeze to URL" : `Freeze ${lane.toUpperCase()} URL`

  return h.button
    .key(lane)
    .class("btn", "seal-btn", `freeze-${lane}`)
    .attrs({
      type: "button",
      "aria-haspopup": "dialog",
      "aria-label": label,
      title: finished ? "Rewind a step to freeze a paused workflow" : label,
      disabled: model.session === null || finished || model.stepping > 0 || model.walking ? "" : undefined,
    })
    .on("click", AppMessage.RequestedSeal({ lane }))
    .children(
      h.svg.attrs({ viewBox: "0 0 20 20", "aria-hidden": "true" }).children(
        h.path.attrs({
          d: "M8 11.8L12 8.2M6.5 8.4L4.2 10.7A3.6 3.6 0 0 0 9.3 15.8L11.6 13.5M8.4 6.5L10.7 4.2A3.6 3.6 0 0 1 15.8 9.3L13.5 11.6",
        })
      ),
      label,
      frozen && model.seal !== null && h.span.class("seal-size").children(kilobytes(model.seal.bytes))
    )
}

export const ClearingStrip = (h: H, model: AppModel, session: Session | undefined) => {
  const active = activeNodeOf(model, session)
  const facts = active === undefined ? undefined : factsOf(active)
  const { workflowId } = model
  const split = model.split ?? { a: rootId, b: rootId }
  const workflow = Workflows[workflowId]
  const runCount = facts?.intakeRuns
  const baseline = facts?.frame?.step === 1 && workflowId === "tax-return"
  const primaryLabel = facts?.summary ? workflow.settledPrimaryLabel : workflow.primaryLabel
  const suffix = model.mode === "split" ? ` · ${model.scenario.toUpperCase()}` : ""

  return h.section
    .class("strip")
    .attr("aria-label", "Clearing figures")
    .children(
      h.div
        .class("intake", runCount === 1 && "intake-verified")
        .children(
          runCount === 1 && SealMark(h),
          h.dl.children(
            h.dt.children("Intake Step"),
            h.dd.class("metric-intake").children(runCount === 1 ? "Ran 1× · never replayed" : `Ran ${runCount ?? "–"}×`)
          )
        ),
      h.dl
        .class("metric-primary")
        .children(
          h.dt.children((baseline ? "Baseline Tax Est." : primaryLabel) + suffix),
          h.dd.class("metric-primary-value").children(facts === undefined ? "—" : primaryOf(workflowId, facts.metrics))
        ),
      h.dl
        .class("metric-secondary")
        .children(
          h.dt.children(workflow.secondaryLabel + suffix),
          h.dd
            .class("metric-secondary-value")
            .children(facts === undefined ? "—" : secondaryOf(workflowId, facts.metrics))
        ),
      h.div.class("url-tools").children(
        model.mode === "split" && session !== undefined
          ? [Freeze(h, model, nodeOf(session, split.a), "a"), Freeze(h, model, nodeOf(session, split.b), "b")]
          : Freeze(h, model, active, "run"),
        h.button
          .class("btn", "wake-btn")
          .attrs({ type: "button", "aria-haspopup": "dialog" })
          .on("click", AppMessage.ClickedWakeSave())
          .children(
            h.svg
              .attrs({ viewBox: "0 0 20 20", "aria-hidden": "true" })
              .children(h.path.attrs({ d: "M3 3V8H8M3.6 7.8A6.8 6.8 0 1 1 4.2 14M10 6V10L13 12" })),
            "Restore URL"
          )
      )
    )
}
