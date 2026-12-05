/**
 * Importance sampling solver for forkprob's guest engine.
 */
import type { Continuation, FxGlobal } from "@forkscript-website/forkscript-runtime"
import type { EngineReport, ImportanceReport, TracePoint } from "../../domain/Engine.ts"
import type { PrimitivesModule } from "./primitives.guest.ts"
import type { Choice, EngineContext, ProbClauses, ProbEffect, Sample } from "./types.ts"

declare const Fx: FxGlobal
declare const flipChoice: PrimitivesModule["flipChoice"]
declare const categoricalChoice: PrimitivesModule["categoricalChoice"]
declare const uniformChoice: PrimitivesModule["uniformChoice"]
declare const checkLogWeight: PrimitivesModule["checkLogWeight"]
declare const aggregate: PrimitivesModule["aggregate"]

const MIN_IMPORTANCE_SAMPLES = 1
const MAX_IMPORTANCE_SAMPLES = 5000
const TRACKED_OUTCOME_COUNT = 4
const FIRST_TRACE_MARK = 4
const TRACE_GROWTH_FACTOR = 1.35

function importanceClauses(context: EngineContext): ProbClauses<Sample> {
  const { stats, draw, checked } = context
  let logWeight = 0
  function sample(k: Continuation<any, Sample>, make: () => Choice): Sample {
    const choice = checked(k, make)
    stats.value.ops++
    stats.value.resumes++
    return k.resume(draw(choice))
  }
  /** A pruned run: unwind it, running its `finally`. */
  function reject(reason: string, k: Continuation<void, Sample>): Sample {
    stats.value.aborts++
    k.abort(reason)
    return { value: null, logWeight: -Infinity }
  }
  return {
    return: (value) => ({ value, logWeight }),
    flip: (probability, label, k) =>
      sample(k, () => flipChoice(probability, label)),
    categorical: (weights, values, label, k) =>
      sample(k, () => categoricalChoice(weights, values, label)),
    uniformInt: (low, high, label, k) =>
      sample(k, () => uniformChoice(low, high, label)),
    observe: (condition, _label, k) => {
      stats.value.ops++
      if (!condition) return reject("observe_failed", k)
      stats.value.resumes++
      return k.resume(undefined)
    },
    factor: (factorWeight, _label, k) => {
      stats.value.ops++
      checked(k, () => checkLogWeight(factorWeight))
      if (factorWeight === -Infinity) {
        return reject("zero_weight", k)
      }
      logWeight += factorWeight
      stats.value.resumes++
      return k.resume(undefined)
    },
  }
}

function runImportance(context: EngineContext): EngineReport {
  const { prob, request, stats, body } = context
  const sampleCount = Math.max(MIN_IMPORTANCE_SAMPLES, Math.min(MAX_IMPORTANCE_SAMPLES, Math.floor(request.samples)))
  const layer = Fx.handler<ProbEffect, Sample>(prob, () => importanceClauses(context), { oneShot: true })
  const samples: Array<Sample> = []
  for (let sampleIndex = 0; sampleIndex < sampleCount; sampleIndex++) {
    samples.push(Fx.use(layer).run(body))
  }
  const summary = aggregate(samples)
  let maxLogWeight = -Infinity
  for (const sample of samples) {
    if (sample.logWeight > maxLogWeight) maxLogWeight = sample.logWeight
  }
  const weights = samples.map((sample) => (maxLogWeight === -Infinity ? 0 : Math.exp(sample.logWeight - maxLogWeight)))
  const keys = samples.map((sample) => JSON.stringify(sample.value) ?? "null")
  const trackedKeys = summary.posterior.slice(0, TRACKED_OUTCOME_COUNT).map((entry) => entry.key)
  const checkpoints: Array<number> = []
  for (let checkpoint = FIRST_TRACE_MARK; checkpoint < sampleCount; checkpoint = Math.ceil(checkpoint * TRACE_GROWTH_FACTOR)) {
    checkpoints.push(checkpoint)
  }
  checkpoints.push(sampleCount)

  const trace: Array<TracePoint> = []
  let weightSum = 0
  let weightSqSum = 0
  const weightByKey = new Map<string, number>()
  let markIndex = 0
  for (let sampleIndex = 0; sampleIndex < sampleCount; sampleIndex++) {
    const weight = weights[sampleIndex] ?? 0
    const key = keys[sampleIndex] ?? "null"
    weightSum += weight
    weightSqSum += weight * weight
    weightByKey.set(key, (weightByKey.get(key) ?? 0) + weight)
    if (sampleIndex + 1 === checkpoints[markIndex]) {
      markIndex++
      trace.push({
        n: sampleIndex + 1,
        ess: weightSqSum > 0 ? (weightSum * weightSum) / weightSqSum : 0,
        estimates: trackedKeys.map((trackedKey) => ({
          key: trackedKey,
          prob: weightSum > 0 ? (weightByKey.get(trackedKey) ?? 0) / weightSum : 0,
        })),
      })
    }
  }

  const accepted = samples.filter((sample) => sample.logWeight > -Infinity).length
  const importance: ImportanceReport = {
    samples: sampleCount,
    ess: weightSqSum > 0 ? (weightSum * weightSum) / weightSqSum : 0,
    accepted,
    trace,
  }
  const logEvidence = summary.logEvidence === null ? null : summary.logEvidence - Math.log(sampleCount)
  return {
    mode: "importance",
    ...summary,
    logEvidence,
    survivingMass: accepted / sampleCount,
    prunedWorlds: sampleCount - accepted,
    prunedMass: (sampleCount - accepted) / sampleCount,
    worlds: accepted,
    effectOps: stats.value.ops,
    resumes: stats.value.resumes,
    aborts: stats.value.aborts,
    finallyRuns: stats.value.finallyRuns,
    catchRuns: stats.value.catchRuns,
    tree: null,
    importance,
    smc: null,
  }
}

export type ImportanceModule = {
  readonly runImportance: typeof runImportance
}
