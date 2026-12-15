import { makeWorkerProtocol } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Schema } from "effect"

export const DomainIdSchema = Schema.Literals(["pricing", "order-risk", "rate-limiter", "cloud-sla"])

export type DomainId = typeof DomainIdSchema.Type

export const domainIds: readonly DomainId[] = ["pricing", "order-risk", "rate-limiter", "cloud-sla"]

export const RuleVariantSchema = Schema.Literals(["buggy", "fixed"])

export type RuleVariant = typeof RuleVariantSchema.Type

export const SimModeSchema = Schema.Literals(["stress", "autotune"])

export type SimMode = typeof SimModeSchema.Type

export const VmEngineSchema = Schema.Literals(["rust", "ts"])

export type VmEngine = typeof VmEngineSchema.Type

export const VmKindSchema = Schema.Literals(["rust-native", "server-ts", "browser-ts-worker", "browser-ts-inline"])

export type VmKind = typeof VmKindSchema.Type

export const SimRequestSchema = Schema.Struct({
  domain: DomainIdSchema,
  mode: SimModeSchema,
  variant: RuleVariantSchema,
  source: Schema.NullOr(Schema.String),
  param: Schema.Finite,
  engine: VmEngineSchema,
})

export type SimRequest = typeof SimRequestSchema.Type

export const RowSchema = Schema.Struct({
  key: Schema.String,
  value: Schema.Union([Schema.String, Schema.Finite, Schema.Boolean]),
})

export type Row = typeof RowSchema.Type

export const CheckSchema = Schema.Struct({
  name: Schema.String,
  op: Schema.Literals([">=", "<="]),
  unit: Schema.Literals(["%", "$", "x"]),
  actual: Schema.Finite,
  limit: Schema.Finite,
  margin: Schema.Finite,
  tolerance: Schema.Finite,
  pass: Schema.Boolean,
})

export type Check = typeof CheckSchema.Type

export const ScenarioResultSchema = Schema.Struct({
  index: Schema.Int,
  id: Schema.String,
  label: Schema.String,
  kind: Schema.Literals(["nominal", "edge"]),
  input: Schema.Array(RowSchema),
  output: Schema.Array(RowSchema),
  checks: Schema.Array(CheckSchema),
  pass: Schema.Boolean,
  near: Schema.Boolean,
  objective: Schema.Finite,
  error: Schema.NullOr(Schema.String),
  ledgerSeen: Schema.Int,
  trace: Schema.Array(Schema.String),
})

export type ScenarioResult = typeof ScenarioResultSchema.Type

export const SimStatsSchema = Schema.Struct({
  setupRuns: Schema.Int,
  worldsForked: Schema.Int,
  aborts: Schema.Int,
  finallyRuns: Schema.Int,
  catchRuns: Schema.Int,
  ops: Schema.Int,
  cowLeaks: Schema.Int,
})

export type SimStats = typeof SimStatsSchema.Type

export const StressReportSchema = Schema.Struct({
  mode: Schema.Literal("stress"),
  domain: DomainIdSchema,
  paramName: Schema.String,
  paramValue: Schema.Finite,
  scenarios: Schema.Array(ScenarioResultSchema),
  violations: Schema.Int,
  objective: Schema.Finite,
  stats: SimStatsSchema,
})

export type StressReport = typeof StressReportSchema.Type

export const CandidateSchema = Schema.Struct({
  value: Schema.Finite,
  violations: Schema.Int,
  aborted: Schema.Int,
  objective: Schema.Finite,
  pass: Schema.Boolean,
  worstIndex: Schema.Int,
})

export type Candidate = typeof CandidateSchema.Type

export const AutotuneReportSchema = Schema.Struct({
  mode: Schema.Literal("autotune"),
  domain: DomainIdSchema,
  paramName: Schema.String,
  paramValue: Schema.Finite,
  candidates: Schema.Array(CandidateSchema),
  optimal: Schema.NullOr(Schema.Finite),
  stats: SimStatsSchema,
})

export type AutotuneReport = typeof AutotuneReportSchema.Type

export const SimReportSchema = Schema.Union([StressReportSchema, AutotuneReportSchema])

export type SimReport = typeof SimReportSchema.Type

export const SimRunSchema = Schema.Struct({
  request: SimRequestSchema,
  report: SimReportSchema,
  vmKind: VmKindSchema,
  elapsedMs: Schema.Finite,
  timeoutMs: Schema.Int,
  outputBytes: Schema.Int,
  maxOutputBytes: Schema.Int,
  maxHeapBytes: Schema.NullOr(Schema.Finite),
  rustAvailable: Schema.Boolean,
  fallback: Schema.NullOr(Schema.String),
})

export type SimRun = typeof SimRunSchema.Type

export const SimFailureReasonSchema = Schema.Literals(["compile", "timeout", "heap", "runtime", "output", "engine"])

export type SimFailureReason = typeof SimFailureReasonSchema.Type

export class SimFailed extends Schema.TaggedError<SimFailed, { readonly brand: unique symbol }>()("SimFailed", {
  reason: SimFailureReasonSchema,
  message: Schema.String,
  line: Schema.NullOr(Schema.Int),
  vmKind: VmKindSchema,
  elapsedMs: Schema.Finite,
  timeoutMs: Schema.Int,
  rustAvailable: Schema.Boolean,
  fallback: Schema.optionalKey(Schema.NullOr(Schema.String)),
  mayHaveExecuted: Schema.optionalKey(Schema.Boolean),
}) {}

export const failedVia = (failure: SimFailed, fallback: string): SimFailed => {
  const fields = {
    reason: failure.reason,
    vmKind: failure.vmKind,
    line: failure.line,
    message: failure.message,
    elapsedMs: failure.elapsedMs,
    timeoutMs: failure.timeoutMs,
    rustAvailable: failure.rustAvailable,
    fallback,
  }

  return new SimFailed(
    failure.mayHaveExecuted === undefined ? fields : { ...fields, mayHaveExecuted: failure.mayHaveExecuted }
  )
}

export const mayHaveExecuted = (failure: SimFailed): boolean => failure.mayHaveExecuted === true

export const RUST_API_UNREACHABLE = "Rust API unreachable"

export const NO_WORKER_FOR_EDIT =
  "Edited policies run only in an isolated browser sandbox, and this browser couldn't start one, so the edit was " +
  "not run. Restore the template to run it here."

export const RUNNER_FAILED_NO_WORKER =
  "The server's Rust runner started this edit, then failed without returning a report, and this browser couldn't " +
  "start an isolated sandbox to run it again. Restore the template to run it here."

export const API_REPLY_LOST_NO_WORKER =
  "The browser sent this edit to the server but got no readable reply, so it may have run there, and this browser " +
  "couldn't start an isolated sandbox to run it again. Restore the template to run it here."

export const isReplyLost = (failure: SimFailed): boolean => failure.message === API_REPLY_LOST_NO_WORKER

export const WORKER_FAILED = "The simulation worker failed: "

export const isWorkerCrash = (failure: SimFailed): boolean =>
  failure.reason === "engine" && failure.message.startsWith(WORKER_FAILED)

export const crashDetail = (failure: SimFailed): string =>
  failure.message.replace(/^(?:The [\w-]+ worker failed: )+/u, "").trim() || "no detail"

export const SimProtocol = makeWorkerProtocol({
  Run: { payload: SimRequestSchema, success: SimRunSchema, error: SimFailed },
})

export const SimRan = Schema.TaggedStruct("SimRan", { run: SimRunSchema })

export const ApiReplySchema = Schema.Union([SimRan, SimFailed])

export type ApiReply = typeof ApiReplySchema.Type

export const ApiHealthSchema = Schema.Struct({ ok: Schema.Boolean, rustAvailable: Schema.Boolean })

export type ApiHealth = typeof ApiHealthSchema.Type
