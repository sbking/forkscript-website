/**
 * Sequential Monte Carlo (particle filter) solver for forkprob's guest engine.
 */
import type { Continuation, FxGlobal } from "@forkscript-website/forkscript-runtime"
import type { Checkpoint, EngineReport, Json, SmcReport } from "../../domain/Engine.ts"
import type { PrimitivesModule } from "./primitives.guest.ts"
import type {
  CheckpointStop,
  Choice,
  EngineContext,
  Particle,
  ProbClauses,
  ProbEffect,
  Released,
  SmcRun,
  Stop,
  Weighted,
} from "./types.ts"

declare const Fx: FxGlobal
declare const systematicResample: PrimitivesModule["systematicResample"]
declare const logSumExp: PrimitivesModule["logSumExp"]
declare const toJson: PrimitivesModule["toJson"]
declare const flipChoice: PrimitivesModule["flipChoice"]
declare const categoricalChoice: PrimitivesModule["categoricalChoice"]
declare const uniformChoice: PrimitivesModule["uniformChoice"]
declare const checkLogWeight: PrimitivesModule["checkLogWeight"]
declare const aggregate: PrimitivesModule["aggregate"]

const MIN_PARTICLES = 2
const MAX_PARTICLES = 256
const MAX_CHECKPOINTS = 1024
const RECORDED_CHECKPOINTS = 64
const RESAMPLE_ESS_RATIO = 0.5

const UNSTARTED_PARTICLE: Particle = {
  stop: { kind: "done", value: null },
  logWeight: 0,
  softLogWeight: 0,
}

const isDeadParticle = (particle: Particle) => particle.stop.kind === "dead"
const isParkedParticle = (particle: Particle) => particle.stop.kind === "checkpoint"

function smcClauses(context: EngineContext): ProbClauses<Stop> {
  const { stats, draw, checked } = context
  function sample(k: Continuation<any, Stop>, make: () => Choice): Stop {
    const choice = checked(k, make)
    stats.value.ops++
    stats.value.resumes++
    return k.resume(draw(choice))
  }
  /** A particle that died: unwind it, running `finally`. */
  function die(reason: string, label: string, k: Continuation<void, Stop>): Stop {
    stats.value.aborts++
    k.abort(reason)
    return { kind: "dead", label }
  }
  return {
    return: (value) => ({ kind: "done", value }),
    flip: (probability, label, k) =>
      sample(k, () => flipChoice(probability, label)),
    categorical: (weights, values, label, k) =>
      sample(k, () => categoricalChoice(weights, values, label)),
    uniformInt: (low, high, label, k) =>
      sample(k, () => uniformChoice(low, high, label)),
    // A checkpoint returns instead of resuming so the driver
    // decides whether the particle lives, dies, or multiplies.
    observe: (condition, label, k) => {
      stats.value.ops++
      const at = label ?? "observe"
      if (!condition) return die("observe_failed", at, k)
      return { kind: "checkpoint", k, delta: 0, label: at }
    },
    factor: (logWeight, label, k) => {
      stats.value.ops++
      checked(k, () => checkLogWeight(logWeight))
      const at = label ?? "factor"
      if (logWeight === -Infinity) {
        return die("zero_weight", at, k)
      }
      return { kind: "checkpoint", k, delta: logWeight, label: at }
    },
  }
}

function advanceParticle(stop: Stop, logWeight: number, softLogWeight: number): Particle {
  if (stop.kind === "dead") {
    return { stop, logWeight: -Infinity, softLogWeight }
  }
  if (stop.kind === "done") return { stop, logWeight, softLogWeight }
  return { stop, logWeight: logWeight + stop.delta, softLogWeight: softLogWeight + stop.delta }
}

function resumeParked(context: EngineContext, particle: Particle): Particle {
  const { stop } = particle
  if (stop.kind !== "checkpoint") return particle
  context.stats.value.resumes++
  return advanceParticle(stop.k.resume(undefined), particle.logWeight, particle.softLogWeight)
}

function releaseParticles(
  context: EngineContext,
  group: ReadonlyArray<Particle>,
  reason: string,
  tally: Released
): Released {
  for (const particle of group) {
    if (particle.stop.kind !== "checkpoint") continue
    context.stats.value.aborts++
    tally.aborted++
    try {
      particle.stop.k.abort(reason)
    } catch {
      tally.failed++
    }
  }
  return tally
}

function annotateCleanupError(error: unknown, released: Released, ran: number): unknown {
  const { aborted, failed } = released
  if (aborted === 0) return error
  const note =
    ` [SMC aborted ${aborted} parked sibling particle${aborted === 1 ? "" : "s"} with k.abort(); ` +
    `${ran} finally block${ran === 1 ? "" : "s"} ran` +
    (failed === 0
      ? ""
      : `; ${failed} of those abort${failed === 1 ? "" : "s"} threw from a finally block and ` +
        `${failed === 1 ? "was" : "were"} suppressed`) +
    "]"
  try {
    if (typeof error !== "object" || error === null) return error
    if (!("message" in error)) return error
    const message = error.message
    if (typeof message !== "string") return error
    error.message = `${message}${note}`
  } catch {
    // The error keeps its own message.
  }
  return error
}

function unwindParticles(
  context: EngineContext,
  error: unknown,
  groups: ReadonlyArray<ReadonlyArray<Particle>>,
  reason: string
): unknown {
  const before = context.stats.value.finallyRuns
  const released: Released = { aborted: 0, failed: 0 }
  for (const group of groups) releaseParticles(context, group, reason, released)
  return annotateCleanupError(error, released, context.stats.value.finallyRuns - before)
}

/**
 * Steps every particle of a generation in turn. When one throws,
 * every sibling still parked, stepped or not, is aborted first.
 */
function advanceAll(
  context: EngineContext,
  group: ReadonlyArray<Particle>,
  step: (particle: Particle) => Particle
): Array<Particle> {
  const out: Array<Particle> = []
  let index = 0
  try {
    for (const particle of group) {
      out.push(step(particle))
      index++
    }
    return out
  } catch (error) {
    // The thrower unwound itself; its siblings are parked.
    const rest = group.slice(index + 1)
    throw unwindParticles(context, error, [out, rest], "smc_sibling_error")
  }
}

function normalizedWeights(particles: ReadonlyArray<Particle>): Array<number> {
  let maxLogWeight = -Infinity
  for (const particle of particles) {
    if (particle.logWeight > maxLogWeight) maxLogWeight = particle.logWeight
  }
  if (maxLogWeight === -Infinity) return particles.map(() => 0)
  const raw = particles.map((particle) => Math.exp(particle.logWeight - maxLogWeight))
  let total = 0
  for (const weight of raw) total += weight
  return raw.map((weight) => weight / total)
}

function logMeanWeight(particles: ReadonlyArray<Particle>): number {
  let maxLogWeight = -Infinity
  for (const particle of particles) {
    if (particle.logWeight > maxLogWeight) maxLogWeight = particle.logWeight
  }
  if (maxLogWeight === -Infinity) return -Infinity
  let total = 0
  for (const particle of particles) total += Math.exp(particle.logWeight - maxLogWeight)
  return maxLogWeight + Math.log(total) - Math.log(particles.length)
}

function effectiveSampleSize(weights: ReadonlyArray<number>): number {
  let sumSq = 0
  for (const weight of weights) sumSq += weight * weight
  return sumSq > 0 ? 1 / sumSq : 0
}

function checkpointLabel(particles: ReadonlyArray<Particle>): string {
  for (const particle of particles) {
    if (particle.stop.kind !== "done") return particle.stop.label
  }
  return ""
}

function hardSurvival(particles: ReadonlyArray<Particle>, logZ: number): number | null {
  const unsoftened: Array<number> = []
  for (const particle of particles) {
    if (particle.stop.kind === "dead") continue
    if (!Number.isFinite(particle.logWeight) || !Number.isFinite(particle.softLogWeight)) continue
    unsoftened.push(particle.logWeight - particle.softLogWeight)
  }
  if (unsoftened.length === 0 || !Number.isFinite(logZ)) return null
  const estimate = Math.exp(logZ + logSumExp(unsoftened) - Math.log(particles.length))
  return Number.isNaN(estimate) ? null : Math.min(1, Math.max(0, estimate))
}

function budgetError(): RangeError {
  return new RangeError(
    `SMC checkpoint budget exceeded: the model passed ${MAX_CHECKPOINTS} p.observe / p.factor checkpoints ` +
      "without finishing, so no posterior is published. Fewer checkpoints per run, or Exact or Importance, will finish."
  )
}

function makeSmcRun(context: EngineContext, count: number): SmcRun {
  const run: SmcRun = {
    count,
    reached: 0,
    resamples: 0,
    lastEss: count,
    logZ: 0,
    checkpoints: [],
    hardPruned: 0,
    lastHardSurvival: null,
    inspect(particles) {
      const deadCount = particles.filter(isDeadParticle).length
      const parkedCount = particles.filter(isParkedParticle).length
      if (parkedCount === 0 && deadCount === 0) return { done: true, extinct: false }
      if (run.reached === MAX_CHECKPOINTS) {
        throw unwindParticles(context, budgetError(), [particles], "smc_budget")
      }
      run.reached++
      const weights = normalizedWeights(particles)
      const ess = effectiveSampleSize(weights)
      const alive = particles.length - deadCount
      const label = checkpointLabel(particles)
      if (alive === 0) {
        run.logZ = -Infinity
        run.lastEss = 0
        run.checkpoints.push({
          t: run.reached,
          label,
          ess: 0,
          alive: 0,
          extinct: true,
          resampled: false,
          weights,
          parents: [],
        })
        return { done: true, extinct: true }
      }
      const resample = deadCount > 0 || ess < count * RESAMPLE_ESS_RATIO
      if (resample) {
        if (deadCount > 0) {
          run.hardPruned += deadCount
          run.lastHardSurvival = hardSurvival(particles, run.logZ)
        }
        run.resamples++
        run.logZ += logMeanWeight(particles)
      }
      return { done: false, label, ess, alive, resample, weights }
    },
    record(step, parents) {
      run.lastEss = step.ess
      if (run.checkpoints.length < RECORDED_CHECKPOINTS) {
        run.checkpoints.push({
          t: run.reached,
          label: step.label,
          ess: step.ess,
          alive: step.alive,
          extinct: false,
          resampled: step.resample,
          weights: step.weights,
          parents,
        })
      }
    },
  }
  return run
}

function clampParticles(asked: number): number {
  return Math.max(MIN_PARTICLES, Math.min(MAX_PARTICLES, Math.floor(asked)))
}

function resampleAll(
  context: EngineContext,
  particles: ReadonlyArray<Particle>,
  weights: ReadonlyArray<number>,
  onDrop: (stop: CheckpointStop) => void,
  onClone: (stop: CheckpointStop) => CheckpointStop
): { readonly next: Array<Particle>; readonly parents: Array<number> } {
  const copies = systematicResample(weights, context.uniform())
  const next: Array<Particle> = []
  const parents: Array<number> = []
  let current: Particle | null = null
  let particleIndex = 0
  try {
    for (const particle of particles) {
      const { stop, softLogWeight } = particle
      const copyCount = copies[particleIndex] ?? 0
      current = stop.kind === "checkpoint" ? particle : null
      if (stop.kind === "checkpoint" && copyCount === 0) {
        current = null
        onDrop(stop)
      }
      for (let copyIndex = 0; copyIndex < copyCount; copyIndex++) {
        parents.push(particleIndex)
        if (stop.kind !== "checkpoint" || copyIndex === copyCount - 1) {
          current = null
          next.push({ stop, logWeight: 0, softLogWeight })
          continue
        }
        next.push({ stop: onClone(stop), logWeight: 0, softLogWeight })
      }
      particleIndex++
    }
  } catch (error) {
    const owned = current ? [current] : []
    const rest = particles.slice(particleIndex + 1)
    throw unwindParticles(context, error, [next, owned, rest], "smc_resample")
  }
  return { next, parents }
}

function smcResult(
  context: EngineContext,
  particles: ReadonlyArray<Particle>,
  run: {
    readonly count: number
    readonly reached: number
    readonly resamples: number
    readonly lastEss: number
    readonly logZ: number
    readonly checkpoints: ReadonlyArray<Checkpoint>
    readonly hardPruned: number
    readonly lastHardSurvival: number | null
  }
): EngineReport {
  const { stats } = context
  const weights = normalizedWeights(particles)
  const logNorm = logSumExp(particles.map((particle) => particle.logWeight))
  const finals: Array<{ key: string; value: Json; weight: number }> = []
  const weighted: Array<Weighted> = []
  const unsoftened: Array<number> = []
  for (let particleIndex = 0; particleIndex < particles.length; particleIndex++) {
    const particle = particles[particleIndex]
    if (particle === undefined) continue
    const { stop } = particle
    if (stop.kind !== "done") continue
    const value = toJson(stop.value)
    const weight = weights[particleIndex] ?? 0
    finals.push({ key: JSON.stringify(value), value, weight })
    weighted.push({ value, logWeight: weight > 0 ? Math.log(weight) : -Infinity })
    if (Number.isFinite(particle.logWeight) && Number.isFinite(particle.softLogWeight) && Number.isFinite(logNorm)) {
      unsoftened.push(particle.logWeight - logNorm - particle.softLogWeight)
    }
  }
  const summary = aggregate(weighted)
  const finished = weighted.filter((item) => item.logWeight > -Infinity).length
  const surviving =
    finished === 0
      ? 0
      : run.hardPruned === 0
        ? 1
        : (run.lastHardSurvival ?? Math.min(1, Math.max(0, Math.exp(run.logZ + logSumExp(unsoftened)))))
  const smc: SmcReport = {
    particles: run.count,
    resamples: run.resamples,
    clones: stats.value.clones,
    ess: run.lastEss,
    checkpointCount: run.reached,
    checkpoints: [...run.checkpoints],
    finals,
  }
  return {
    mode: "smc",
    ...summary,
    logEvidence: Number.isFinite(run.logZ) ? run.logZ : null,
    survivingMass: surviving,
    prunedWorlds: stats.value.aborts,
    prunedMass: 1 - surviving,
    worlds: finished,
    effectOps: stats.value.ops,
    resumes: stats.value.resumes,
    aborts: stats.value.aborts,
    finallyRuns: stats.value.finallyRuns,
    catchRuns: stats.value.catchRuns,
    tree: null,
    importance: null,
    smc,
  }
}

function runSmc(context: EngineContext): EngineReport {
  const { prob, request, stats, body } = context
  const count = clampParticles(request.particles)
  const layer = Fx.handler<ProbEffect, Stop>(prob, () => smcClauses(context))
  const start = (): Particle =>
    advanceParticle(Fx.use(layer).run(body), 0, 0)
  const fresh = new Array<Particle>(count).fill(UNSTARTED_PARTICLE)
  let particles = advanceAll(context, fresh, start)
  const run = makeSmcRun(context, count)
  for (;;) {
    const step = run.inspect(particles)
    if (step.done) {
      if (step.extinct) particles = []
      break
    }
    if (!step.resample) {
      run.record(step, particles.map((_, index) => index))
      particles = advanceAll(context, particles, (particle) =>
        resumeParked(context, particle)
      )
      continue
    }
    const drop = (stop: CheckpointStop) => {
      stats.value.aborts++
      stop.k.abort("resampled_out")
    }
    const clone = (stop: CheckpointStop) => {
      stats.value.clones++
      return { ...stop, k: stop.k.clone() }
    }
    const { next, parents } = resampleAll(
      context, particles, step.weights, drop, clone
    )
    run.record(step, parents)
    particles = advanceAll(context, next, (particle) =>
      resumeParked(context, particle)
    )
  }
  run.logZ += logMeanWeight(particles)
  return smcResult(context, particles, run)
}

export type SmcModule = {
  readonly runSmc: typeof runSmc
}
