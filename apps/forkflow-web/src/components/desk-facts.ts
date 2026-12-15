import type { Html } from "@effect/ui/html"
import { Predicate } from "effect"

import type { AskFrame, FlowMode, FlowNode, FlowSummary, LedgerRow, Metrics, WorkflowId } from "#domain/flow"
import { nodeOf, rootId } from "#domain/timeline"
import type { Session } from "#domain/timeline"

import type { DeskMessage } from "../app-message.ts"
import type { AppModel } from "../app-state.ts"
import { askLine } from "./workflow-source.ts"

export type H = Html.H<DeskMessage>

export interface NodeFacts {
  readonly metrics: Metrics
  readonly ledger: readonly LedgerRow[]
  readonly intakeRuns: number
  readonly frame: AskFrame | null
  readonly summary: FlowSummary | null
}

export const factsOf = (node: FlowNode): NodeFacts =>
  Predicate.isTagged(node.view, "Paused")
    ? {
        metrics: node.view.frame.metrics,
        ledger: node.view.frame.ledger,
        intakeRuns: node.view.frame.intakeRuns,
        frame: node.view.frame,
        summary: null,
      }
    : {
        metrics: node.view.summary.metrics,
        ledger: node.view.summary.ledger,
        intakeRuns: node.view.summary.intakeRuns,
        frame: null,
        summary: node.view.summary,
      }

export const lineOf = (workflowId: WorkflowId, node: FlowNode): number =>
  Predicate.isTagged(node.view, "Paused") ? askLine(workflowId, node.view.frame.askId) : 0

export const modeLabels: Readonly<Record<FlowMode, string>> = {
  run: "Run",
  split: "Fork & Compare",
  audit: "Verify Rules",
}

export const modes: readonly FlowMode[] = ["run", "split", "audit"]

export const activeNodeOf = (model: AppModel, session: Session | undefined): FlowNode | undefined => {
  if (session === undefined) {
    return undefined
  }

  if (model.mode === "split" && model.split !== null) {
    return nodeOf(session, model.split[model.scenario])
  }

  return nodeOf(session, model.mode === "audit" ? rootId : model.runId) ?? session.nodes[0]
}
