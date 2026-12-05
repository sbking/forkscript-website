/**
 * What crosses between the page and the ForkScript VM: the frame a workflow reports at every `wf.ask(...)` pause, the
 * summary it reports when it finishes, and what an exhaustive policy audit reports. The guest
 * (`src/guest/workflow.guest.ts`) imports these as types; the host decodes every guest reply with these Schemas.
 */
import { Schema } from "effect"

export const WorkflowId = Schema.Literals(["tax-return", "spend-approval", "dunning-recovery"])
export type WorkflowId = typeof WorkflowId.Type

export const WorkflowIds: ReadonlyArray<WorkflowId> = ["tax-return", "spend-approval", "dunning-recovery"]

/** The three ways the page shows one workflow. */
export const FlowMode = Schema.Literals(["run", "split", "audit"])
export type FlowMode = typeof FlowMode.Type

/** A captured local's value, as the workflow reports it at a pause. */
export const Scalar = Schema.Union([Schema.Finite, Schema.String, Schema.Boolean])
export type Scalar = typeof Scalar.Type

export const RowKind = Schema.Literals([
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
export type RowKind = typeof RowKind.Type

/** One line of the workflow's mutable audit ledger. */
export const LedgerRow = Schema.Struct({ entry: Schema.String, amount: Schema.Finite, kind: RowKind })
export type LedgerRow = typeof LedgerRow.Type

/** The running figures a workflow tracks: its headline number, a second number, and a status line. */
export const Metrics = Schema.Struct({ primary: Schema.Finite, secondary: Schema.Finite, status: Schema.String })
export type Metrics = typeof Metrics.Type

/** A paused `wf.ask(...)`: which question, its options, the live locals in its frame, and the ledger so far. */
export const AskFrame = Schema.Struct({
  askId: Schema.String,
  step: Schema.Int,
  options: Schema.Array(Schema.String),
  locals: Schema.Record(Schema.String, Scalar),
  ledger: Schema.Array(LedgerRow),
  metrics: Metrics,
  /** How many times the workflow's pre-fork intake ran in this VM: a cross-branch `Fx.shared` cell. */
  intakeRuns: Schema.Int,
})
export type AskFrame = typeof AskFrame.Type

/** A finished workflow, after its `finally` ran. `facts` feed the policy invariants. */
export const FlowSummary = Schema.Struct({
  outcome: Schema.String,
  headline: Schema.String,
  steps: Schema.Int,
  ledger: Schema.Array(LedgerRow),
  metrics: Metrics,
  facts: Schema.Record(Schema.String, Scalar),
  intakeRuns: Schema.Int,
})
export type FlowSummary = typeof FlowSummary.Type

/** What a node shows: a pause waiting for a decision, or the finished workflow. */
export const NodeView = Schema.Union([
  Schema.TaggedStruct("Paused", { frame: AskFrame }),
  Schema.TaggedStruct("Finished", { summary: FlowSummary }),
])
export type NodeView = typeof NodeView.Type

export const NodeId = Schema.Int.pipe(Schema.brand("NodeId"))
export type NodeId = typeof NodeId.Type

export const SessionId = Schema.String.pipe(Schema.brand("SessionId"))
export type SessionId = typeof SessionId.Type

/** A node of a session's timeline: the decision that made it, and what it shows. */
export const FlowNode = Schema.Struct({
  id: NodeId,
  parentId: Schema.NullOr(NodeId),
  askId: Schema.NullOr(Schema.String),
  choice: Schema.NullOr(Schema.String),
  view: NodeView,
})
export type FlowNode = typeof FlowNode.Type

/** A live session in the VM: one guest run holding every paused continuation by node id. */
export const OpenedSession = Schema.Struct({
  sessionId: SessionId,
  workflowId: WorkflowId,
  root: FlowNode,
  /** Whether the root was woken from a sealed `FRKSEAL1` continuation rather than the workflow's start. */
  woken: Schema.Boolean,
})
export type OpenedSession = typeof OpenedSession.Type

// ---------------------------------------------------------------------------------------------------------------
// Policy audit
// ---------------------------------------------------------------------------------------------------------------

export const PathStep = Schema.Struct({ askId: Schema.String, choice: Schema.String })
export type PathStep = typeof PathStep.Type

/** One reachable terminal path: the decisions that reach it, and where it ends. */
export const AuditPath = Schema.Struct({
  index: Schema.Int,
  choices: Schema.Array(PathStep),
  outcome: Schema.String,
  headline: Schema.String,
  metrics: Metrics,
  violations: Schema.Array(Schema.String),
})
export type AuditPath = typeof AuditPath.Type

export const InvariantResult = Schema.Struct({
  id: Schema.String,
  checked: Schema.Int,
  violations: Schema.Int,
})
export type InvariantResult = typeof InvariantResult.Type

export const AuditStats = Schema.Struct({
  reachablePaths: Schema.Int,
  decisionsExplored: Schema.Int,
  resumes: Schema.Int,
  aborted: Schema.Int,
  interrupted: Schema.Boolean,
})
export type AuditStats = typeof AuditStats.Type

/** What the guest's exhaustive search reports. */
export const GuestAudit = Schema.Struct({
  paths: Schema.Array(AuditPath),
  invariants: Schema.Array(InvariantResult),
  minIndex: Schema.Int,
  maxIndex: Schema.Int,
  intakeRuns: Schema.Int,
  stats: AuditStats,
})
export type GuestAudit = typeof GuestAudit.Type

/** A guest audit with the host's wall-clock time. */
export const AuditReport = Schema.Struct({
  workflowId: WorkflowId,
  paths: Schema.Array(AuditPath),
  invariants: Schema.Array(InvariantResult),
  minIndex: Schema.Int,
  maxIndex: Schema.Int,
  intakeRuns: Schema.Int,
  stats: AuditStats,
  durationMs: Schema.Finite,
})
export type AuditReport = typeof AuditReport.Type

// ---------------------------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------------------------

/** The ForkScript VM failed, or answered outside the workflow protocol. */
export class FlowVmError extends Schema.TaggedError<FlowVmError, { readonly brand: unique symbol }>()("FlowVmError", {
  message: Schema.String,
}) {}

/** A pasted token isn't a `FRKSEAL1` envelope, or its continuation doesn't wake for any workflow. */
export class InvalidSaveTokenError extends Schema.TaggedError<
  InvalidSaveTokenError,
  { readonly brand: unique symbol }
>()("InvalidSaveTokenError", {
  message: Schema.String,
}) {}

/**
 * A server-rendered `?save=` preview went past one of its bounds: its time, the size of its answer, or the memory
 * of the child process it ran in (which is then killed), or that process crashed. The page renders as for any
 * failed preview.
 */
export class PreviewLimitError extends Schema.TaggedError<PreviewLimitError, { readonly brand: unique symbol }>()(
  "PreviewLimitError",
  {
    limit: Schema.Literals(["timeout", "reply-bytes", "memory", "crashed"]),
    message: Schema.String,
  }
) {}

/**
 * What the page renders before any session opens: the workflow's first pause (or the pause a `?save=` token wakes
 * to), and, in Audit Policy mode, the exhaustive audit from the workflow's start.
 */
export const InitialState = Schema.Struct({
  workflowId: WorkflowId,
  root: FlowNode,
  woken: Schema.Boolean,
  audit: Schema.NullOr(AuditReport),
})
export type InitialState = typeof InitialState.Type

/** Every failure the VM reports to the page. */
export const FlowFailure = Schema.Union([FlowVmError, InvalidSaveTokenError, PreviewLimitError])
export type FlowFailure = typeof FlowFailure.Type
