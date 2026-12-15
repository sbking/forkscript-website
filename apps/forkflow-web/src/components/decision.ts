import { Predicate } from "effect"

import { askAt, askInfo, choiceAt, choiceInfo, Workflows } from "#domain/catalog"
import type { AskFrame, FlowNode, FlowSummary, WorkflowId } from "#domain/flow"
import { childOf, pathTo } from "#domain/timeline"
import type { Lane, Session } from "#domain/timeline"

import { AppMessage } from "../app-message.ts"
import type { AppModel } from "../app-state.ts"
import type { H } from "./desk-facts.ts"
import { askLine } from "./workflow-source.ts"

export const taxDisclaimer =
  "Illustrative 2024 federal tax model for software demonstration — omits state tax, AMT, QBI, NIIT, and post-2024 rules. Not tax or legal advice."

export const Premise = (h: H, workflow: WorkflowId) =>
  h.div
    .class("premise")
    .children(
      h.p.class("kicker").children(Workflows[workflow].lede),
      workflow === "tax-return" &&
        h.p.class("tax-footnote").attr("data-disclaimer", "tax-model").children(taxDisclaimer)
    )

const crumbName = (session: Session, node: FlowNode) => {
  if (node.parentId === null && session.woken && Predicate.isTagged(node.view, "Paused")) {
    return `Restored · Step ${node.view.frame.step}`
  }

  if (node.choice === null || node.askId === null) {
    return "Start"
  }

  return choiceInfo(node.askId, node.choice).short
}

export const Trail = (h: H, model: AppModel, session: Session, node: FlowNode, lane: Lane) => {
  const trail = pathTo(session, lane === "run" ? model.trailEnd : node.id)

  return (
    (trail.length > 1 || session.woken) &&
    h.nav
      .class("trail")
      .attr("aria-label", "Decision Trail")
      .children(
        h.span.class("trail-label").children("Decision Trail"),
        trail.map((step) => {
          const label = crumbName(session, step)
          const title = step.askId === null ? label : `${askInfo(step.askId).crumb} · ${label}`

          return h.button
            .key(String(step.id))
            .class("crumb")
            .attrs({
              type: "button",
              title,
              "data-node": String(step.id),
              "aria-current": node.id === step.id ? "step" : undefined,
              disabled: node.id === step.id || model.stepping > 0 ? "" : undefined,
            })
            .on("click", AppMessage.PickedCrumb({ lane, id: step.id }))
            .children(label)
        })
      )
  )
}

const choiceCard = (h: H, frame: AskFrame, choice: string, lane: Lane, enabled: boolean, known: boolean) => {
  const option = choiceAt(frame, choice)
  const action = option.action ?? option.short

  return h.button
    .key(choice)
    .class("choice-card")
    .attrs({
      "data-choice": choice,
      "data-kept": known ? "true" : undefined,
      type: "button",
      disabled: enabled ? undefined : "",
    })
    .on("click", AppMessage.PickedChoice({ lane, choice }))
    .children(
      h.span
        .class("choice-top")
        .children(
          h.span.class("choice-title").children(option.label),
          h.code.class("return-value").children(JSON.stringify(choice))
        ),
      h.span.class("rationale").children(option.rationale),
      h.span
        .class("choice-bottom")
        .children(
          h.span.class("impact", `tone-${option.tone}`).children(option.impact),
          h.span.class("action-pill").children(action, h.span.attr("aria-hidden", "true").children(" →"))
        ),
      known && h.span.class("kept").children("Kept")
    )
}

const ForkBridge = (h: H, frame: AskFrame, enabled: boolean) => {
  const label = frame.options.length === 2 ? "Fork & compare both paths" : "Fork & compare two choices"

  return h.div.class("bridge-row").children(
    h.button
      .class("fork-bridge", "btn")
      .attrs({ type: "button", disabled: enabled ? undefined : "" })
      .on("click", AppMessage.ClickedForkWhatIf())
      .children(
        h.svg.attrs({ viewBox: "0 0 20 20", "aria-hidden": "true" }).children(
          h.path.attrs({
            d: "M3 10H6Q10 10 10 7Q10 4 14 4H17M6 10Q10 10 10 13Q10 16 14 16H17M14 1L17 4L14 7M14 13L17 16L14 19",
          })
        ),
        label
      )
  )
}

export const Prompt = (h: H, model: AppModel, session: Session, node: FlowNode, lane: Lane, frame: AskFrame) => {
  const ask = askAt(frame)
  const line = askLine(session.workflowId, frame.askId)
  const enabled = model.session !== null && model.stepping === 0 && !model.walking

  return h.section.class("prompt").children(
    h.div
      .class("gate")
      .children(
        h.span.class("gate-mark").children("Approval Gate"),
        h.span.class("prompt-eyebrow").children(`Step ${frame.step} · Paused at line ${line}`)
      ),
    h.h2.class("prompt-question").children(ask.question),
    h.p.class("prompt-context").children(ask.context),
    h.div
      .class("choices")
      .attr("data-count", String(frame.options.length))
      .children(
        frame.options.map((choice) =>
          choiceCard(h, frame, choice, lane, enabled, childOf(session, node.id, choice) !== undefined)
        )
      ),
    lane === "run" && ForkBridge(h, frame, enabled)
  )
}

export const Terminal = (h: H, summary: FlowSummary, lane: Lane) =>
  h.section
    .class("terminal")
    .children(
      h.p.class("eyebrow").children(`Returned · ${summary.steps} steps`),
      h.h2.class("terminal-title").children(summary.headline),
      h.p.class("terminal-status").children(summary.metrics.status),
      lane === "run" &&
        h.button
          .class("btn", "fork-bridge")
          .attr("type", "button")
          .on("click", AppMessage.ClickedForkWhatIf())
          .children("Fork & compare the last decision")
    )
