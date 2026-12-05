/**
 * What one inference run asks for and what it reports, as Schemas: the wire format between the page, the worker and
 * the guest engine (`src/guest/prob.guest.ts`, which builds an `EngineReport` inside the ForkScript VM), and the data
 * the server renders and the client adopts.
 */
import { Schema } from "effect"

import { DemoId } from "./Demos.ts"

/** The three algebraic effect handlers the same model runs under. */
export const EngineMode = Schema.Literals(["exact", "importance", "smc"])
export type EngineMode = typeof EngineMode.Type

/** A JSON value, as a model returns it and the posterior keeps it. */
export type Json = null | boolean | number | string | ReadonlyArray<Json> | { readonly [key: string]: Json }
export const Json: Schema.Codec<Json> = Schema.Union([
  Schema.Null,
  Schema.Boolean,
  Schema.Finite,
  Schema.String,
  Schema.Array(Schema.suspend((): Schema.Codec<Json> => Json)),
  Schema.Record(
    Schema.String,
    Schema.suspend((): Schema.Codec<Json> => Json)
  ),
])

/** One posterior outcome: the model's return value, its JSON key and its probability. */
export const PosteriorEntry = Schema.Struct({
  key: Schema.String,
  value: Json,
  prob: Schema.Finite,
})
export type PosteriorEntry = typeof PosteriorEntry.Type

/** The marginal of one field of an object (or array) the model returns. */
export const Marginal = Schema.Struct({
  field: Schema.String,
  values: Schema.Array(Schema.Struct({ value: Json, prob: Schema.Finite })),
})
export type Marginal = typeof Marginal.Type

/**
 * The probability that a model's returned position is the cell `(x, y)`: the sum over every surviving outcome whose
 * value is an object with integer `x` and `y` fields, however many other fields set those outcomes apart.
 */
export const CellProb = Schema.Struct({
  x: Schema.Int,
  y: Schema.Int,
  prob: Schema.Finite,
})
export type CellProb = typeof CellProb.Type

/** How a node of the survival tree ended: it holds surviving worlds, only pruned ones, or both below it. */
export const TreeNodeKind = Schema.Literals(["root", "branch", "world", "pruned"])
export type TreeNodeKind = typeof TreeNodeKind.Type

/**
 * One node of the bounded Continuation Survival Tree. Each edge is one resumption of a captured continuation `k`
 * with the value `label`; a `pruned` leaf is a `k.abort()` at a failed `p.observe`.
 */
export const TreeNode = Schema.Struct({
  id: Schema.Int,
  parent: Schema.Int,
  depth: Schema.Int,
  /** The operation that forked here (`p.flip`, `p.categorical("answer")`), or the observation that pruned. */
  op: Schema.String,
  /** The value the continuation resumed with on the edge into this node, or the failed observation's label. */
  label: Schema.String,
  kind: TreeNodeKind,
  /** Prior probability mass through this node. */
  priorMass: Schema.Finite,
  /** Posterior probability mass through this node (0 for pruned mass). */
  postMass: Schema.Finite,
  survivors: Schema.Int,
  pruned: Schema.Int,
  /** The returned value of a surviving world leaf. */
  value: Schema.NullOr(Schema.String),
  /** Children too small to draw, summed. */
  hiddenCount: Schema.Int,
  hiddenPrior: Schema.Finite,
  hiddenPost: Schema.Finite,
})
export type TreeNode = typeof TreeNode.Type

/** One step of the importance sampler's running estimate. */
export const TracePoint = Schema.Struct({
  n: Schema.Int,
  ess: Schema.Finite,
  estimates: Schema.Array(Schema.Struct({ key: Schema.String, prob: Schema.Finite })),
})
export type TracePoint = typeof TracePoint.Type

export const ImportanceReport = Schema.Struct({
  samples: Schema.Int,
  ess: Schema.Finite,
  accepted: Schema.Int,
  trace: Schema.Array(TracePoint),
})
export type ImportanceReport = typeof ImportanceReport.Type

/** One SMC checkpoint (a `p.observe` or `p.factor` every live particle reached). */
export const Checkpoint = Schema.Struct({
  t: Schema.Int,
  label: Schema.String,
  ess: Schema.Finite,
  alive: Schema.Int,
  /** Every particle died at this checkpoint: no offspring, so `parents` is empty and nothing reaches the end. */
  extinct: Schema.Boolean,
  resampled: Schema.Boolean,
  /** Each particle's normalized weight at the checkpoint, before resampling. */
  weights: Schema.Array(Schema.Finite),
  /**
   * After the checkpoint, the index of the particle each particle was cloned from (itself when not resampled).
   * Empty when the checkpoint is `extinct`.
   */
  parents: Schema.Array(Schema.Int),
})
export type Checkpoint = typeof Checkpoint.Type

export const SmcReport = Schema.Struct({
  particles: Schema.Int,
  resamples: Schema.Int,
  clones: Schema.Int,
  ess: Schema.Finite,
  /**
   * Every checkpoint the run passed; `checkpoints` records the first 64 of them, plus the extinction checkpoint when
   * every particle died later than that, so a late extinction is never lost.
   */
  checkpointCount: Schema.Int,
  checkpoints: Schema.Array(Checkpoint),
  /** Each finished particle's return value and normalized weight. */
  finals: Schema.Array(Schema.Struct({ key: Schema.String, value: Json, weight: Schema.Finite })),
})
export type SmcReport = typeof SmcReport.Type

/** Everything one run of the guest engine reports. */
export const EngineReport = Schema.Struct({
  mode: EngineMode,
  posterior: Schema.Array(PosteriorEntry),
  /** How many distinct outcomes have posterior mass (the posterior list is cut to the largest). */
  support: Schema.Int,
  marginals: Schema.Array(Marginal),
  /**
   * Each cell's probability, summed over the whole support before the posterior list is cut, so a cell shared by
   * more outcomes than the list keeps still holds all of its mass. Most likely first, at most 256 cells; empty when
   * no outcome is a position.
   */
  cells: Schema.Array(CellProb),
  /**
   * The prior probability that a path passes every hard observation (`p.observe`, or a `p.factor` of zero weight):
   * exact under `exact`; under `importance` the share of draws that passed; under `smc` the filter's estimate of it,
   * the product over its steps of the weight share that passed (with hard evidence alone, exactly Ẑ), never the share
   * of particles left once resampling refilled the population. It can underflow to 0 while a world survives, so
   * whether any did is `worlds`, never this.
   */
  survivingMass: Schema.Finite,
  prunedWorlds: Schema.Int,
  prunedMass: Schema.Finite,
  /**
   * log p(evidence): exact under `exact`; under the samplers it is log(Ẑ), the log of the unbiased Monte Carlo
   * estimate Ẑ: under `importance` the mean weight over all draws, under `smc` the product of mean weights at each
   * resampling and at the end. Kept in log space, so evidence far below the smallest double stays finite here even
   * when `survivingMass` underflows to 0. `null` is zero evidence (−∞).
   */
  logEvidence: Schema.NullOr(Schema.Finite),
  entropyBits: Schema.Finite,
  worlds: Schema.Int,
  effectOps: Schema.Int,
  resumes: Schema.Int,
  aborts: Schema.Int,
  /** `finally` blocks run around the model: one per finished or aborted world. */
  finallyRuns: Schema.Int,
  /** `catch` blocks entered around the model: zero, since `k.abort()` skips them. */
  catchRuns: Schema.Int,
  tree: Schema.NullOr(Schema.Array(TreeNode)),
  importance: Schema.NullOr(ImportanceReport),
  smc: Schema.NullOr(SmcReport),
})
export type EngineReport = typeof EngineReport.Type

/** What the guest engine runs with. */
export interface EngineRequest {
  readonly mode: EngineMode
  readonly input: Json
  readonly samples: number
  readonly particles: number
  readonly seed: number
}

/** A report with how long the run took on the host's clock. */
export const InferenceRun = Schema.Struct({
  /** The demo the run was for, so a page never draws one demo's posterior under another. */
  demo: DemoId,
  /** Canonical serialized model input that produced this report, so a plate never pairs stale results with new controls. */
  inputKey: Schema.String,
  report: EngineReport,
  elapsedMs: Schema.Finite,
  /** Whether the run used the bundled model or the user's edited TypeScript. */
  edited: Schema.Boolean,
  /** The edited TypeScript the run used, or `null` for the bundled model: the code that produced this report. */
  source: Schema.NullOr(Schema.String),
})
export type InferenceRun = typeof InferenceRun.Type

/** An inference run that couldn't finish: a model that doesn't compile, throws, or runs past its budget. */
export class InferenceFailed extends Schema.TaggedError<InferenceFailed, { readonly brand: unique symbol }>()(
  "InferenceFailed",
  {
    message: Schema.String,
    /** The 1-based line of the model the failure points at, when it points at one. */
    line: Schema.NullOr(Schema.Int),
  }
) {}

/** The default sampling budgets. */
export const DefaultSamples = 600
export const DefaultParticles = 48

/**
 * The particle filter's population for each demo. Wordle draws its answer once, before any clue, and clones never
 * add a new answer, so only the draws that already fit every clue survive: it needs enough of them that the few
 * percent that do still cover most surviving answers.
 */
export const particlesFor = (demo: DemoId): number => (demo === "wordle" || demo === "bayes" ? 256 : DefaultParticles)
