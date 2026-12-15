import { ToggleGroup } from "@effect/ui-kit"
import { Predicate } from "effect"

import { choiceInfo, deltaOf, primaryOf, secondaryOf, Workflows } from "#domain/catalog"
import type { FlowNode } from "#domain/flow"
import { nodeOf, pathTo, rootId } from "#domain/timeline"
import type { Session, Split } from "#domain/timeline"

import { AppMessage } from "../app-message.ts"
import type { AppModel, Scenario } from "../app-state.ts"
import { Prompt, Terminal, Trail, taxDisclaimer } from "./decision.ts"
import { factsOf, lineOf } from "./desk-facts.ts"
import type { H } from "./desk-facts.ts"
import { ForkDiagram } from "./fork-diagram.ts"
import { LedgerTable } from "./ledger.ts"
import { Contract, cursorOf, InspectCode, Locals, SourceListing } from "./source-inspector.ts"

const scenarios = ["a", "b"] as const

const ScenarioSwitch = (h: H, scenario: Scenario) =>
  ToggleGroup(h, {
    key: "scenario",
    props: { value: [scenario], items: scenarios.map((value) => ({ value })) },
    onEmit: ({ value }) => AppMessage.ToggledScenarioGroup({ value }),
    view: (group) =>
      group
        .root(h.div.class("seg", "scenario-switch").attr("aria-label", "Scenario"))
        .children(
          scenarios.map((lane) =>
            group
              .item({ element: h.button.key(lane).attr("data-scenario", lane), value: lane })
              .children(`Scenario ${lane.toUpperCase()}`)
          )
        ),
  })

const divergingChoice = (session: Session, split: Split, lane: Scenario) => {
  const path = pathTo(session, split[lane])
  const first = path.find((node) => node.parentId === split.forkId)

  return first !== undefined && first.askId !== null && first.choice !== null
    ? choiceInfo(first.askId, first.choice).label
    : undefined
}

const ScenarioColumn = (h: H, model: AppModel, session: Session, node: FlowNode, lane: Scenario) => {
  const { workflowId } = session
  const facts = factsOf(node)
  const info = Workflows[workflowId]
  const line = lineOf(workflowId, node)

  return h.section
    .class("scenario", `scenario-${lane}`)
    .attrs({ "data-lane": lane, "data-selected": model.scenario === lane ? "true" : "false" })
    .children(
      h.header
        .class("scenario-head")
        .children(
          h.h2.children(`Scenario ${lane.toUpperCase()}`),
          h.span.class("scenario-line").children(line === 0 ? "Returned" : `Line ${line}`)
        ),
      h.div
        .class("scenario-figures")
        .children(
          h.dl.children(
            h.dt.children(facts.frame ? info.primaryLabel : info.settledPrimaryLabel),
            h.dd.class("scenario-primary").children(primaryOf(workflowId, facts.metrics))
          ),
          h.dl.children(h.dt.children(info.secondaryLabel), h.dd.children(secondaryOf(workflowId, facts.metrics)))
        ),
      Trail(h, model, session, node, lane),
      facts.frame && Prompt(h, model, session, node, lane, facts.frame),
      facts.summary && Terminal(h, facts.summary, lane),
      h.details
        .class("branch-ledger")
        .children(
          h.summary.children("Clearing Ledger", h.span.children(String(facts.ledger.length).padStart(2, "0"))),
          LedgerTable(h, facts.ledger)
        )
    )
}

const DeltaSpine = (h: H, model: AppModel, session: Session, split: Split, a: FlowNode, b: FlowNode) => {
  const left = factsOf(a)
  const right = factsOf(b)
  const info = Workflows[session.workflowId]
  const primary = deltaOf(info.primaryFormat, info.better, left.metrics.primary, right.metrics.primary)
  const secondary = deltaOf(info.secondaryFormat, info.secondaryBetter, left.metrics.secondary, right.metrics.secondary)
  const canCompare = split.a === split.b && left.frame !== null
  const diverged = split.a !== split.b
  const fork = nodeOf(session, split.forkId)
  const step = fork && Predicate.isTagged(fork.view, "Paused") ? fork.view.frame.step : null

  return h.aside
    .class("delta-spine")
    .attr("aria-label", "Live Delta")
    .children(
      h.header.children(
        h.h3.children("Live Delta"),
        h.span.class("spine-step").children(step === null ? "" : `Forked at step ${step}`)
      ),
      ForkDiagram(h, left.intakeRuns, diverged),
      h.div
        .class("delta-pair")
        .attrs({ "aria-live": "polite", "aria-atomic": "true" })
        .children(
          h.p.class("eyebrow").children("B vs A"),
          h.strong.class("delta-primary", `delta-${primary.tone}`).children(primary.text),
          h.span.class("delta-secondary").children(`${info.secondaryLabel} ${secondary.text}`)
        ),
      h.button
        .class("btn", canCompare ? "auto-diverge" : "rewind-fork")
        .attrs({
          type: "button",
          disabled: model.session === null || model.stepping > 0 ? "" : undefined,
        })
        .on("click", canCompare ? AppMessage.ClickedAutoDiverge() : AppMessage.RewoundFork())
        .children(canCompare ? "Compare two choices" : "Rewind to fork"),
      diverged &&
        h.div.class("delta-status").children(
          scenarios.map((lane) => {
            const label = divergingChoice(session, split, lane)

            return h.div
              .key(lane)
              .class(`status-${lane}`)
              .children(
                h.span.class("branch-badge").children(lane.toUpperCase()),
                h.span.class("spine-choice").children(label ?? "Paused")
              )
          })
        )
    )
}

export const SplitFolio = (h: H, model: AppModel, session: Session) => {
  const split = model.split ?? { forkId: rootId, a: rootId, b: rootId }
  const a = nodeOf(session, split.a)
  const b = nodeOf(session, split.b)
  const { workflowId } = session

  if (a === undefined || b === undefined) {
    return h.p.class("notice").attr("role", "status").children("Opening both branches…")
  }

  return h.div
    .class("split-folio")
    .children(
      ScenarioSwitch(h, model.scenario),
      h.div
        .class("diptych")
        .children(
          ScenarioColumn(h, model, session, a, "a"),
          DeltaSpine(h, model, session, split, a, b),
          ScenarioColumn(h, model, session, b, "b")
        ),
      h.section
        .class("dual-inspector")
        .children(
          h.header
            .class("source-head")
            .children(
              h.h3.children("Dual-Cursor Source Inspector"),
              h.code.class("source-file").children(`${Workflows[workflowId].functionName}(flow)`),
              InspectCode(h)
            ),
          h.div
            .class("dual-body")
            .children(
              h.div
                .class("dual-listing")
                .children(
                  Contract(h),
                  SourceListing(h, workflowId, [cursorOf(workflowId, a, "a"), cursorOf(workflowId, b, "b")])
                ),
              h.div.class("branch-locals").children(Locals(h, workflowId, a, "a"), Locals(h, workflowId, b, "b"))
            )
        ),
      workflowId === "tax-return" && h.p.class("tax-footnote", "split-footnote").children(taxDisclaimer)
    )
}
