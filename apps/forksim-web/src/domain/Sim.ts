/**
 * What crosses every boundary of a simulation: the request the page makes (to the worker, the server's API or the
 * server's own render), the report the guest engine returns, and the run or failure the page shows. Everything is a
 * Schema, so the worker protocol, the API body, the Rust runner's output and the hydration state are all decoded.
 */
import { makeWorkerProtocol } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Schema } from "effect"

export const DomainId = Schema.Literals(["pricing", "order-risk", "rate-limiter", "cloud-sla"])
export type DomainId = typeof DomainId.Type

export const domainIds: ReadonlyArray<DomainId> = ["pricing", "order-risk", "rate-limiter", "cloud-sla"]

/** Which template the policy started from. */
export const RuleVariant = Schema.Literals(["buggy", "fixed"])
export type RuleVariant = typeof RuleVariant.Type

/** One stress pass over the 50 scenarios, or the 7-candidate auto-tune sweep. */
export const SimMode = Schema.Literals(["stress", "autotune"])
export type SimMode = typeof SimMode.Type

/** The VM the user asked for: the Rust VM behind the server's API, or the TypeScript VM in a browser worker. */
export const VmEngine = Schema.Literals(["rust", "ts"])
export type VmEngine = typeof VmEngine.Type

/** Where a run actually happened. */
export const VmKind = Schema.Literals(["rust-native", "server-ts", "browser-ts-worker", "browser-ts-inline"])
export type VmKind = typeof VmKind.Type

export const SimRequest = Schema.Struct({
  domain: DomainId,
  mode: SimMode,
  variant: RuleVariant,
  /** The edited policy's TypeScript, or `null` for the variant's template. */
  source: Schema.NullOr(Schema.String),
  /** The tunable parameter's value (the stress pass's; the sweep marks it among its candidates). */
  param: Schema.Finite,
  engine: VmEngine,
})
export type SimRequest = typeof SimRequest.Type

// ---------------------------------------------------------------------------------------------------------------
// The guest engine's report
// ---------------------------------------------------------------------------------------------------------------

export const Row = Schema.Struct({
  key: Schema.String,
  value: Schema.Union([Schema.String, Schema.Number, Schema.Boolean]),
})
export type Row = typeof Row.Type

export const Check = Schema.Struct({
  name: Schema.String,
  op: Schema.Literals([">=", "<="]),
  unit: Schema.Literals(["%", "$", "x"]),
  actual: Schema.Number,
  limit: Schema.Number,
  /** Headroom past the limit (positive), or the deficit (negative). */
  margin: Schema.Number,
  /** Headroom under this reads as a near miss. */
  tolerance: Schema.Number,
  pass: Schema.Boolean,
})
export type Check = typeof Check.Type

export const ScenarioResult = Schema.Struct({
  index: Schema.Int,
  id: Schema.String,
  label: Schema.String,
  kind: Schema.Literals(["nominal", "edge"]),
  input: Schema.Array(Row),
  output: Schema.Array(Row),
  checks: Schema.Array(Check),
  pass: Schema.Boolean,
  /** Passes, but within a few points of a limit. */
  near: Schema.Boolean,
  objective: Schema.Number,
  error: Schema.NullOr(Schema.String),
  /** The pre-fork ledger's write count this world saw before its own write: 0 when copy-on-write isolated it. */
  ledgerSeen: Schema.Int,
  trace: Schema.Array(Schema.String),
})
export type ScenarioResult = typeof ScenarioResult.Type

/**
 * The `Fx.shared` telemetry every world added to. `ops` counts the `Sim` handler's operations (choose, guard and
 * trace clauses), not VM instructions; `catchRuns` counts the `catch` around `Sim.guard`, which `k.abort()` skips.
 */
export const SimStats = Schema.Struct({
  setupRuns: Schema.Int,
  worldsForked: Schema.Int,
  aborts: Schema.Int,
  finallyRuns: Schema.Int,
  catchRuns: Schema.Int,
  ops: Schema.Int,
  cowLeaks: Schema.Int,
})
export type SimStats = typeof SimStats.Type

export const StressReport = Schema.Struct({
  mode: Schema.Literal("stress"),
  domain: DomainId,
  paramName: Schema.String,
  paramValue: Schema.Number,
  scenarios: Schema.Array(ScenarioResult),
  violations: Schema.Int,
  objective: Schema.Number,
  stats: SimStats,
})
export type StressReport = typeof StressReport.Type

export const Candidate = Schema.Struct({
  value: Schema.Number,
  violations: Schema.Int,
  /** Scenario worlds `Sim.guard` aborted under this candidate. */
  aborted: Schema.Int,
  objective: Schema.Number,
  pass: Schema.Boolean,
  worstIndex: Schema.Int,
})
export type Candidate = typeof Candidate.Type

export const AutotuneReport = Schema.Struct({
  mode: Schema.Literal("autotune"),
  domain: DomainId,
  paramName: Schema.String,
  paramValue: Schema.Number,
  candidates: Schema.Array(Candidate),
  /** The highest-objective candidate with 50/50 passing, or `null` when none passes. */
  optimal: Schema.NullOr(Schema.Number),
  stats: SimStats,
})
export type AutotuneReport = typeof AutotuneReport.Type

export const SimReport = Schema.Union([StressReport, AutotuneReport])
export type SimReport = typeof SimReport.Type

// ---------------------------------------------------------------------------------------------------------------
// Runs and failures
// ---------------------------------------------------------------------------------------------------------------

export const SimRun = Schema.Struct({
  request: SimRequest,
  report: SimReport,
  vmKind: VmKind,
  /** Wall time of the VM run, as measured where it ran (the Rust runner measures its own). */
  elapsedMs: Schema.Number,
  timeoutMs: Schema.Int,
  /** UTF-8 bytes of the report as JSON. */
  outputBytes: Schema.Int,
  maxOutputBytes: Schema.Int,
  /**
   * The heap ceiling the VM enforced: the Rust VM's `Limits.max_heap_bytes` on a `rust-native` run, and `null` on a
   * TypeScript VM run, which enforces only the time budget and `maxOutputBytes`.
   */
  maxHeapBytes: Schema.NullOr(Schema.Number),
  /** Whether the server could reach the Rust runner when it last answered. */
  rustAvailable: Schema.Boolean,
  /** Why the run happened somewhere other than the engine asked for, or `null`. */
  fallback: Schema.NullOr(Schema.String),
})
export type SimRun = typeof SimRun.Type

export const SimFailureReason = Schema.Literals(["compile", "timeout", "heap", "runtime", "output", "engine"])
export type SimFailureReason = typeof SimFailureReason.Type

/** A run that produced no report: the policy didn't compile, threw at the top level, or the VM confined it. */
export class SimFailed extends Schema.TaggedError<SimFailed, { readonly brand: unique symbol }>()("SimFailed", {
  reason: SimFailureReason,
  message: Schema.String,
  /** The policy line the failure points at, or `null` when it points into the engine or nowhere. */
  line: Schema.NullOr(Schema.Int),
  vmKind: VmKind,
  elapsedMs: Schema.Number,
  timeoutMs: Schema.Int,
  rustAvailable: Schema.Boolean,
  /**
   * Why the failed run happened somewhere other than the engine asked for (the same note a `SimRun` carries), or
   * absent / `null` when it ran where it was asked to.
   */
  fallback: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /**
   * `true` when the run may have executed before it failed: the Rust runner's process started, then exited
   * abnormally, hung or printed something that isn't a report; or the browser sent the run to the server's API and no
   * readable reply came back. No report came back, and nothing can say how far the policy got. Absent on a failure where execution never started (a refusal, a runner that wouldn't spawn) and on
   * every failure that carries its own account (a compile error, a confinement, a crashed browser sandbox).
   */
  mayHaveExecuted: Schema.optionalKey(Schema.Boolean),
}) {}

/** The same failure, noting the fallback path it took. */
export const failedVia = (failure: SimFailed, fallback: string): SimFailed =>
  new SimFailed({
    reason: failure.reason,
    message: failure.message,
    line: failure.line,
    vmKind: failure.vmKind,
    elapsedMs: failure.elapsedMs,
    timeoutMs: failure.timeoutMs,
    rustAvailable: failure.rustAvailable,
    fallback,
    ...(failure.mayHaveExecuted === undefined ? {} : { mayHaveExecuted: failure.mayHaveExecuted }),
  })

/** Whether the run may have executed before it failed without a report (see `SimFailed.mayHaveExecuted`). */
export const mayHaveExecuted = (failure: SimFailed): boolean => failure.mayHaveExecuted === true

/**
 * The fallback note's reason when the browser couldn't reach the server's API at all: the run fell back to the
 * browser sandbox, and whether the host has a Rust runner is unknown.
 */
export const RUST_API_UNREACHABLE = "Rust API unreachable"

/** Why an edited policy was refused when no isolated browser sandbox could start: it never ran anywhere. */
export const NO_WORKER_FOR_EDIT =
  "Edited policies run only in an isolated browser sandbox, and this browser couldn't start one, so the edit was " +
  "not run. Restore the template to run it here."

/**
 * Why an edited policy came back with no report when the server's Rust runner started it and then failed, and no
 * isolated browser sandbox could start to run it again: it may have run, so it is never told as an edit that "was not
 * run".
 */
export const RUNNER_FAILED_NO_WORKER =
  "The server's Rust runner started this edit, then failed without returning a report, and this browser couldn't " +
  "start an isolated sandbox to run it again. Restore the template to run it here."

/**
 * Why an edited policy came back with no report when the browser had sent it to the server's API and got no readable
 * reply back (the connection dropped, or the body was cut short or wasn't a reply), and no isolated browser sandbox
 * could start to run it again. The server may have received and run it, so it is never told as an edit that "was not
 * run".
 */
export const API_REPLY_LOST_NO_WORKER =
  "The browser sent this edit to the server but got no readable reply, so it may have run there, and this browser " +
  "couldn't start an isolated sandbox to run it again. Restore the template to run it here."

/** Whether `failure` is an edit sent to the server whose reply never arrived readable (see `API_REPLY_LOST_NO_WORKER`). */
export const isReplyLost = (failure: SimFailed): boolean => failure.message === API_REPLY_LOST_NO_WORKER

/**
 * How an `engine` failure begins when the browser sandbox had already answered a run and then crashed: a sandbox
 * that started and died, never one that couldn't start.
 */
export const WORKER_FAILED = "The simulation worker failed: "

/** Whether `failure` is a browser sandbox that crashed after it started, rather than one that never started. */
export const isWorkerCrash = (failure: SimFailed): boolean =>
  failure.reason === "engine" && failure.message.startsWith(WORKER_FAILED)

/** A crash's own words, without the layers of "worker failed" prefixes the page and the channel put before them. */
export const crashDetail = (failure: SimFailed): string =>
  failure.message.replace(/^(?:The [\w-]+ worker failed: )+/, "").trim() || "no detail"

/** The page and the simulation worker share one operation. */
export const SimProtocol = makeWorkerProtocol({
  Run: { payload: SimRequest, success: SimRun, error: SimFailed },
})

/** What `POST api/run` answers with: the run, or the failure it ended in. Both are a 200: the VM did its job. */
export const SimRan = Schema.TaggedStruct("SimRan", { run: SimRun })
export const ApiReply = Schema.Union([SimRan, SimFailed])
export type ApiReply = typeof ApiReply.Type

/** What `GET api/health` answers with. */
export const ApiHealth = Schema.Struct({ ok: Schema.Boolean, rustAvailable: Schema.Boolean })
export type ApiHealth = typeof ApiHealth.Type
