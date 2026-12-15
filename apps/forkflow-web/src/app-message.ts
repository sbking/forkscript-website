import { UiSchema } from "@effect/ui"
import { Schema } from "effect"

import { ExplainTopicSchema } from "#components/guide"
import { AuditReportSchema, FlowNodeSchema, NodeIdSchema, OpenedSessionSchema, SessionIdSchema } from "#domain/flow"
import { SealCardSchema } from "#domain/seal-token"
import { LaneSchema } from "#domain/timeline"

import { AppRoute } from "./routes.ts"

export const WalkTargetSchema = Schema.Literals(["run", "compare"])

export type WalkTarget = typeof WalkTargetSchema.Type

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },

  ClickedDemosLink: {},

  ClickedStartFresh: {},
  SelectedWorkflowTab: { value: Schema.String },
  ToggledModeGroup: { value: Schema.Array(Schema.String) },
  PickedChoice: { lane: LaneSchema, choice: Schema.String },
  PickedCrumb: { lane: LaneSchema, id: NodeIdSchema },
  ClickedForkWhatIf: {},
  ClickedAutoDiverge: {},
  ToggledScenarioGroup: { value: Schema.Array(Schema.String) },
  ClickedSourceToggle: {},
  ToggledAuditFilter: { value: Schema.Array(Schema.String) },
  ClickedInspectPath: { index: Schema.Int },
  ClickedCompareExtremes: {},
  RequestedSeal: { lane: LaneSchema },
  ClickedWakeSave: {},
  RequestedCopySealDialog: { text: Schema.String, what: Schema.String },
  RequestedWakeSealDialog: { text: Schema.String },
  RequestedCloseSealDialog: {},
  SucceededOpenSession: { request: Schema.Int, session: OpenedSessionSchema },
  FailedOpenSession: { request: Schema.Int, message: Schema.String },
  SucceededStepChoice: { sessionId: SessionIdSchema, lane: LaneSchema, node: FlowNodeSchema },
  FailedStepChoice: { sessionId: SessionIdSchema, message: Schema.String },
  SucceededWalkPaths: {
    sessionId: SessionIdSchema,
    target: WalkTargetSchema,
    paths: Schema.Array(Schema.Array(FlowNodeSchema)),
  },
  FailedWalkPaths: { sessionId: SessionIdSchema, message: Schema.String },
  SucceededSealNode: { sessionId: SessionIdSchema, request: Schema.Int, seal: SealCardSchema },
  FailedSealNode: { sessionId: SessionIdSchema, request: Schema.Int, message: Schema.String },
  SucceededAuditSession: { sessionId: SessionIdSchema, report: AuditReportSchema },
  FailedAuditSession: { sessionId: SessionIdSchema, message: Schema.String },
  SucceededWakeSave: { request: Schema.Int, session: OpenedSessionSchema },
  FailedWakeSave: { request: Schema.Int, message: Schema.String },
  CompletedCopyText: { what: Schema.String, copied: Schema.Boolean },
  CompletedReadSaveLink: { hash: Schema.String },
  ChangedSaveHash: { hash: Schema.String },

  ToggledGuide: {},
  OpenedGuide: { topic: Schema.optional(ExplainTopicSchema) },
  ClosedGuide: {},
  ClosedSource: {},
  ToggledSound: {},
  RewoundFork: {},
})

export type DeskMessage = typeof AppMessage.Type
