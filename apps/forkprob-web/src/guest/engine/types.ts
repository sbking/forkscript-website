/**
 * Shared internal types for forkprob's guest inference engine modules.
 *
 * Imports canonical VM types from `@forkscript-website/forkscript-runtime` so no hand-copied
 * `SharedCell`, `HandlerLayer`, or `FxGlobal` declarations are needed.
 */
import type { Continuation, FxNamespace, HandlerImpl, SharedCell } from "@forkscript-website/forkscript-runtime"
import type {
  CellProb,
  Checkpoint,
  EngineReport,
  EngineRequest,
  Json,
  Marginal,
  PosteriorEntry,
} from "../../domain/Engine.ts"
import type { Prob } from "../forkprob.ts"

export type ProbSpec = {
  readonly flip: (probability: number, label?: string) => boolean
  readonly categorical: <T>(
    weights: ReadonlyArray<number>,
    values: ReadonlyArray<T>,
    label?: string
  ) => T
  readonly uniformInt: (low: number, high: number, label?: string) => number
  readonly observe: (condition: boolean, label?: string) => void
  readonly factor: (logWeight: number, label?: string) => void
}

export type ProbEffect = FxNamespace<string, ProbSpec>

export type ProbClauses<Out> = HandlerImpl<ProbSpec, unknown, Out>

/** The model module's factory: each call evaluates the module afresh and returns its `model` function. */
export type ModelFactory = () => (prob: Prob, input: Json) => unknown

export interface EngineStats {
  ops: number
  resumes: number
  aborts: number
  finallyRuns: number
  catchRuns: number
  clones: number
}

export interface RngState {
  state: number
}

/**
 * One outcome of a choice. `logProb` is exact enumeration's log weight (`-Infinity` only for zero weight, so no
 * positive-weight outcome is ever skipped); `prob` is the samplers' linear form of the same number.
 */
export interface Outcome {
  readonly value: unknown
  readonly prob: number
  readonly logProb: number
  readonly label: string
}

export interface Choice {
  readonly op: string
  readonly outcomes: ReadonlyArray<Outcome>
}

export interface Weighted {
  readonly value: unknown
  readonly logWeight: number
}

export interface AggregateSummary {
  readonly posterior: Array<PosteriorEntry>
  readonly support: number
  readonly marginals: Array<Marginal>
  readonly cells: Array<CellProb>
  readonly entropyBits: number
  readonly logEvidence: number | null
}

export interface EngineContext {
  readonly prob: ProbEffect
  readonly request: EngineRequest
  readonly stats: SharedCell<EngineStats>
  readonly rng: SharedCell<RngState>
  readonly uniform: () => number
  readonly body: () => unknown
  readonly draw: (choice: Choice) => unknown
  readonly checked: <T>(continuation: { abort(reason?: unknown): void }, check: () => T) => T
}

export interface Step {
  readonly op: string
  readonly choice: string
}

export interface World {
  readonly value: unknown
  readonly logPrior: number
  readonly logLik: number
  readonly path: ReadonlyArray<Step>
}

export interface PrunedWorld {
  readonly logPrior: number
  readonly path: ReadonlyArray<Step>
}

export interface Enumeration {
  readonly worlds: ReadonlyArray<World>
  readonly pruned: ReadonlyArray<PrunedWorld>
}

export interface Sample {
  readonly value: unknown
  readonly logWeight: number
}

/** Where a particle stopped: finished, suspended at a checkpoint holding its live continuation, or pruned. */
export type Stop =
  | { readonly kind: "done"; readonly value: unknown }
  | {
      readonly kind: "checkpoint"
      readonly k: Continuation<void, Stop>
      readonly delta: number
      readonly label: string
    }
  | { readonly kind: "dead"; readonly label: string }

export type CheckpointStop = Extract<Stop, { readonly kind: "checkpoint" }>

export interface Particle {
  readonly stop: Stop
  /** Its log weight since the last resampling. */
  readonly logWeight: number
  /**
   * The sum of every finite `p.factor` log weight on its path from the start: never reset by resampling, and
   * carried to every clone, so the final estimate can divide the soft evidence back out.
   */
  readonly softLogWeight: number
}

/** What a cleanup pass did: continuations it aborted, and how many of those aborts threw (a `finally` that threw). */
export interface Released {
  aborted: number
  failed: number
}

/** One checkpoint inspection result: either finished/extinct, or ready to resample and advance. */
export type SmcStep =
  | { readonly done: true; readonly extinct: boolean }
  | {
      readonly done: false
      readonly label: string
      readonly ess: number
      readonly alive: number
      readonly resample: boolean
      readonly weights: ReadonlyArray<number>
    }

/** Per-run SMC bookkeeping, kept out of `runSmc` so the effectful resampling loop reads at a glance. */
export interface SmcRun {
  readonly count: number
  reached: number
  resamples: number
  lastEss: number
  logZ: number
  readonly checkpoints: Array<Checkpoint>
  hardPruned: number
  lastHardSurvival: number | null
  inspect(particles: ReadonlyArray<Particle>): SmcStep
  record(step: Extract<SmcStep, { readonly done: false }>, parents: ReadonlyArray<number>): void
}

export type SolverFn = (context: EngineContext) => EngineReport
