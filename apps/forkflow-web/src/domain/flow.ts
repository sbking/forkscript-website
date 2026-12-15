import { Schema } from "effect"

import { FlowVmError } from "./flow-vm-error.ts"
import { InvalidSaveTokenError } from "./invalid-save-token-error.ts"
import { PreviewLimitError } from "./preview-limit-error.ts"

export const WorkflowIdSchema = Schema.Literals(["tax-return", "spend-approval", "dunning-recovery"])

export type WorkflowId = typeof WorkflowIdSchema.Type

export const WorkflowIds: readonly WorkflowId[] = ["tax-return", "spend-approval", "dunning-recovery"]

export const FlowModeSchema = Schema.Literals(["run", "split", "audit"])

export type FlowMode = typeof FlowModeSchema.Type

export const ScalarSchema = Schema.Union([Schema.Finite, Schema.String, Schema.Boolean])

export type Scalar = typeof ScalarSchema.Type

export const RowKindSchema = Schema.Literals([
  "income",
  "tax",
  "payment",
  "deduction",
  "credit",
  "memo",
  "hold",
  "release",
  "disbursement",
  "receivable",
  "contraction",
  "churn",
])

export type RowKind = typeof RowKindSchema.Type

export const LedgerRowSchema = Schema.Struct({ entry: Schema.String, amount: Schema.Finite, kind: RowKindSchema })

export type LedgerRow = typeof LedgerRowSchema.Type

export const MetricsSchema = Schema.Struct({ primary: Schema.Finite, secondary: Schema.Finite, status: Schema.String })

export type Metrics = typeof MetricsSchema.Type

export const AskFrameSchema = Schema.Struct({
  askId: Schema.String,
  step: Schema.Int,
  options: Schema.Array(Schema.String),
  locals: Schema.Record(Schema.String, ScalarSchema),
  ledger: Schema.Array(LedgerRowSchema),
  metrics: MetricsSchema,

  intakeRuns: Schema.Int,
})

export type AskFrame = typeof AskFrameSchema.Type

export const FlowSummarySchema = Schema.Struct({
  outcome: Schema.String,
  headline: Schema.String,
  steps: Schema.Int,
  ledger: Schema.Array(LedgerRowSchema),
  metrics: MetricsSchema,
  facts: Schema.Record(Schema.String, ScalarSchema),
  intakeRuns: Schema.Int,
})

export type FlowSummary = typeof FlowSummarySchema.Type

export const NodeViewSchema = Schema.Union([
  Schema.TaggedStruct("Paused", { frame: AskFrameSchema }),
  Schema.TaggedStruct("Finished", { summary: FlowSummarySchema }),
])

export type NodeView = typeof NodeViewSchema.Type

export const NodeIdSchema = Schema.Int.pipe(Schema.brand("NodeId"))

export type NodeId = typeof NodeIdSchema.Type

export const SessionIdSchema = Schema.String.pipe(Schema.brand("SessionId"))

export type SessionId = typeof SessionIdSchema.Type

export const FlowNodeSchema = Schema.Struct({
  id: NodeIdSchema,
  parentId: Schema.NullOr(NodeIdSchema),
  askId: Schema.NullOr(Schema.String),
  choice: Schema.NullOr(Schema.String),
  view: NodeViewSchema,
})

export type FlowNode = typeof FlowNodeSchema.Type

export const OpenedSessionSchema = Schema.Struct({
  sessionId: SessionIdSchema,
  workflowId: WorkflowIdSchema,
  root: FlowNodeSchema,

  woken: Schema.Boolean,
})

export type OpenedSession = typeof OpenedSessionSchema.Type

export const PathStepSchema = Schema.Struct({ askId: Schema.String, choice: Schema.String })

export type PathStep = typeof PathStepSchema.Type

export const AuditPathSchema = Schema.Struct({
  index: Schema.Int,
  choices: Schema.Array(PathStepSchema),
  outcome: Schema.String,
  headline: Schema.String,
  metrics: MetricsSchema,
  violations: Schema.Array(Schema.String),
})

export type AuditPath = typeof AuditPathSchema.Type

export const InvariantResultSchema = Schema.Struct({
  id: Schema.String,
  checked: Schema.Int,
  violations: Schema.Int,
})

export type InvariantResult = typeof InvariantResultSchema.Type

export const AuditStatsSchema = Schema.Struct({
  reachablePaths: Schema.Int,
  decisionsExplored: Schema.Int,
  resumes: Schema.Int,
  aborted: Schema.Int,
  interrupted: Schema.Boolean,
})

export type AuditStats = typeof AuditStatsSchema.Type

export const GuestAuditSchema = Schema.Struct({
  paths: Schema.Array(AuditPathSchema),
  invariants: Schema.Array(InvariantResultSchema),
  minIndex: Schema.Int,
  maxIndex: Schema.Int,
  intakeRuns: Schema.Int,
  stats: AuditStatsSchema,
})

export type GuestAudit = typeof GuestAuditSchema.Type

export const AuditReportSchema = Schema.Struct({
  workflowId: WorkflowIdSchema,
  paths: Schema.Array(AuditPathSchema),
  invariants: Schema.Array(InvariantResultSchema),
  minIndex: Schema.Int,
  maxIndex: Schema.Int,
  intakeRuns: Schema.Int,
  stats: AuditStatsSchema,
  durationMs: Schema.Finite,
})

export type AuditReport = typeof AuditReportSchema.Type

export { FlowVmError }

export { InvalidSaveTokenError }

export { PreviewLimitError }

export const InitialStateSchema = Schema.Struct({
  workflowId: WorkflowIdSchema,
  root: FlowNodeSchema,
  rootToken: Schema.NullOr(Schema.String),
  woken: Schema.Boolean,
  audit: Schema.NullOr(AuditReportSchema),
})

export type InitialState = typeof InitialStateSchema.Type

export const FlowFailureSchema = Schema.Union([FlowVmError, InvalidSaveTokenError, PreviewLimitError])

export type FlowFailure = typeof FlowFailureSchema.Type
