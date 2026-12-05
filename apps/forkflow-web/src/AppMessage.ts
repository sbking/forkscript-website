import { UiSchema } from "@effect/ui"
import { Schema } from "effect"

import { ExplainTopic } from "#components/Explain"
import { AuditReport, FlowNode, NodeId, OpenedSession, SessionId } from "#domain/Flow"
import { SealCard } from "#domain/SealToken"
import { Lane } from "#domain/Timeline"

import { AppRoute } from "./routes.ts"

/** Where a walk along audit paths lands: the Ledger Run, or the two What-If scenarios. */
export const WalkTarget = Schema.Literals(["run", "compare"])
export type WalkTarget = typeof WalkTarget.Type

/**
 * ForkFlow's messages, one fact each.
 *
 * A request with several causes is named for the request they share: `RequestedSeal` comes from the strip's Save Link
 * button and each scenario's Save. A kit or child event is named for the event and the child: `SelectedWorkflowTab`,
 * `ToggledModeGroup`, `RequestedWakeSealDialog`.
 *
 * A VM result carries what it answers (the session, or the open, wake or seal `request`), so a result that arrives
 * after the page moved on is recognised as stale: it changes nothing, and a session it opened is closed.
 */
export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  /** A plain click on `← All 10 Demos`: the gallery's document loads in place of this page. */
  ClickedDemosLink: {},
  /**
   * A plain click on a failure panel's `Start fresh`: a brand-new session of this workflow at its first pause, never the
   * session (restored or not) whose open or audit just failed.
   */
  ClickedStartFresh: {},
  SelectedWorkflowTab: { value: Schema.String },
  ToggledModeGroup: { value: Schema.Array(Schema.String) },
  PickedChoice: { lane: Lane, choice: Schema.String },
  PickedCrumb: { lane: Lane, id: NodeId },
  ClickedForkWhatIf: {},
  ClickedAutoDiverge: {},
  ToggledScenarioGroup: { value: Schema.Array(Schema.String) },
  ClickedSourceToggle: {},
  ToggledAuditFilter: { value: Schema.Array(Schema.String) },
  ClickedInspectPath: { index: Schema.Int },
  ClickedCompareExtremes: {},
  RequestedSeal: { lane: Lane },
  ClickedWakeSave: {},
  RequestedCopySealDialog: { text: Schema.String, what: Schema.String },
  RequestedWakeSealDialog: { text: Schema.String },
  RequestedCloseSealDialog: {},
  SucceededOpenSession: { request: Schema.Int, session: OpenedSession },
  FailedOpenSession: { request: Schema.Int, message: Schema.String },
  SucceededStepChoice: { sessionId: SessionId, lane: Lane, node: FlowNode },
  FailedStepChoice: { sessionId: SessionId, message: Schema.String },
  SucceededWalkPaths: { sessionId: SessionId, target: WalkTarget, paths: Schema.Array(Schema.Array(FlowNode)) },
  FailedWalkPaths: { sessionId: SessionId, message: Schema.String },
  SucceededSealNode: { sessionId: SessionId, request: Schema.Int, seal: SealCard },
  FailedSealNode: { sessionId: SessionId, request: Schema.Int, message: Schema.String },
  SucceededAuditSession: { sessionId: SessionId, report: AuditReport },
  FailedAuditSession: { sessionId: SessionId, message: Schema.String },
  SucceededWakeSave: { request: Schema.Int, session: OpenedSession },
  FailedWakeSave: { request: Schema.Int, message: Schema.String },
  CompletedCopyText: { what: Schema.String, copied: Schema.Boolean },
  CompletedReadSaveLink: { hash: Schema.String },
  ChangedSaveHash: { hash: Schema.String },
  /** Toggles the top-bar `? Explain` guided overlay mode on or off. */
  ToggledExplainAll: {},
  /** Opens a specific inline `?` contextual explanation popover. */
  OpenedExplain: { topic: ExplainTopic, slot: Schema.optional(Schema.String) },
  /** Closes whichever inline `?` popover is currently open. */
  ClosedExplain: {},
  /** Document Escape key: closes an open explain popover or exits global `? Explain` mode. */
  PressedEscape: {},
})
export type AppMessage = typeof AppMessage.Type
