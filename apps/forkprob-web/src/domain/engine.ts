import { Schema } from "effect"

import { DemoIdSchema } from "./demos.ts"
import type { DemoId } from "./demos.ts"

export const EngineModeSchema = Schema.Literals(["exact", "importance", "smc"])

export type EngineMode = typeof EngineModeSchema.Type

export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json }

export const JsonSchema = Schema.Union([
  Schema.Null,
  Schema.Boolean,
  Schema.Finite,
  Schema.String,
  Schema.Array(Schema.suspend((): Schema.Codec<Json> => JsonSchema)),
  Schema.Record(
    Schema.String,
    Schema.suspend((): Schema.Codec<Json> => JsonSchema)
  ),
])

export const PosteriorEntrySchema = Schema.Struct({
  key: Schema.String,
  value: JsonSchema,
  prob: Schema.Finite,
})

export type PosteriorEntry = typeof PosteriorEntrySchema.Type

export const MarginalSchema = Schema.Struct({
  field: Schema.String,
  values: Schema.Array(Schema.Struct({ value: JsonSchema, prob: Schema.Finite })),
})

export type Marginal = typeof MarginalSchema.Type

export const CellProbSchema = Schema.Struct({
  x: Schema.Int,
  y: Schema.Int,
  prob: Schema.Finite,
})

export type CellProb = typeof CellProbSchema.Type

export const TreeNodeKindSchema = Schema.Literals(["root", "branch", "world", "pruned"])

export type TreeNodeKind = typeof TreeNodeKindSchema.Type

export const TreeNodeSchema = Schema.Struct({
  id: Schema.Int,
  parent: Schema.Int,
  depth: Schema.Int,
  op: Schema.String,
  label: Schema.String,
  kind: TreeNodeKindSchema,
  priorMass: Schema.Finite,
  postMass: Schema.Finite,
  survivors: Schema.Int,
  pruned: Schema.Int,
  value: Schema.NullOr(Schema.String),
  hiddenCount: Schema.Int,
  hiddenPrior: Schema.Finite,
  hiddenPost: Schema.Finite,
})

export type TreeNode = typeof TreeNodeSchema.Type

export const TracePointSchema = Schema.Struct({
  n: Schema.Int,
  ess: Schema.Finite,
  estimates: Schema.Array(Schema.Struct({ key: Schema.String, prob: Schema.Finite })),
})

export type TracePoint = typeof TracePointSchema.Type

export const ImportanceReportSchema = Schema.Struct({
  samples: Schema.Int,
  ess: Schema.Finite,
  accepted: Schema.Int,
  trace: Schema.Array(TracePointSchema),
})

export type ImportanceReport = typeof ImportanceReportSchema.Type

export const CheckpointSchema = Schema.Struct({
  t: Schema.Int,
  label: Schema.String,
  ess: Schema.Finite,
  alive: Schema.Int,
  extinct: Schema.Boolean,
  resampled: Schema.Boolean,
  weights: Schema.Array(Schema.Finite),
  parents: Schema.Array(Schema.Int),
})

export type Checkpoint = typeof CheckpointSchema.Type

export const SmcReportSchema = Schema.Struct({
  particles: Schema.Int,
  resamples: Schema.Int,
  clones: Schema.Int,
  ess: Schema.Finite,
  checkpointCount: Schema.Int,
  checkpoints: Schema.Array(CheckpointSchema),
  finals: Schema.Array(Schema.Struct({ key: Schema.String, value: JsonSchema, weight: Schema.Finite })),
})

export type SmcReport = typeof SmcReportSchema.Type

export const EngineReportSchema = Schema.Struct({
  mode: EngineModeSchema,
  posterior: Schema.Array(PosteriorEntrySchema),
  support: Schema.Int,
  marginals: Schema.Array(MarginalSchema),
  cells: Schema.Array(CellProbSchema),
  survivingMass: Schema.Finite,
  prunedWorlds: Schema.Int,
  prunedMass: Schema.Finite,
  logEvidence: Schema.NullOr(Schema.Finite),
  entropyBits: Schema.Finite,
  worlds: Schema.Int,
  effectOps: Schema.Int,
  resumes: Schema.Int,
  aborts: Schema.Int,
  finallyRuns: Schema.Int,
  catchRuns: Schema.Int,
  tree: Schema.NullOr(Schema.Array(TreeNodeSchema)),
  importance: Schema.NullOr(ImportanceReportSchema),
  smc: Schema.NullOr(SmcReportSchema),
})

export type EngineReport = typeof EngineReportSchema.Type

export interface EngineRequest {
  readonly mode: EngineMode
  readonly input: Json
  readonly samples: number
  readonly particles: number
  readonly seed: number
}

export const InferenceRunSchema = Schema.Struct({
  demo: DemoIdSchema,
  inputKey: Schema.String,
  report: EngineReportSchema,
  elapsedMs: Schema.Finite,
  edited: Schema.Boolean,
  source: Schema.NullOr(Schema.String),
})

export type InferenceRun = typeof InferenceRunSchema.Type

export class InferenceFailed extends Schema.TaggedError<InferenceFailed, { readonly brand: unique symbol }>()(
  "InferenceFailed",
  {
    message: Schema.String,
    line: Schema.NullOr(Schema.Int),
  }
) {}

export const DefaultSamples = 600

export const DefaultParticles = 48

export const particlesFor = (demo: DemoId): number => (demo === "wordle" || demo === "bayes" ? 256 : DefaultParticles)
