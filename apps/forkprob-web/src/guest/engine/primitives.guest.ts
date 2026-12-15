/**
 * Shared math, choice builders, posterior aggregation, and VM effect context for forkprob's guest engine.
 */
import type { FxGlobal } from "@forkscript-website/forkscript-runtime"
import type { CellProb, EngineRequest, Json, Marginal, PosteriorEntry } from "../../domain/engine.ts"
import type { Prob as ProbOperations } from "../forkprob.ts"
import type {
  AggregateSummary,
  Choice,
  EngineContext,
  EngineStats,
  ModelFactory,
  Outcome,
  RngState,
  Weighted,
} from "./types.ts"

declare const Fx: FxGlobal

const MULBERRY_INCREMENT = 0x6d2b79f5
const UINT32_RANGE = 4294967296
const MAX_UNIFORM_SPAN = 4096
const POSTERIOR_LIMIT = 256
const CELL_LIMIT = 256
const MAX_MARGINAL_FIELDS = 12

/**
 * Systematic resampling: how many copies of each particle the next generation keeps, for normalized `weights` and
 * one uniform draw `offset` in [0, 1). The N evenly spaced positions `(offset + drawIndex) / N` each land in exactly
 * one half-open interval `[cdf before index, cdf through index)`, so a parent with zero weight is never chosen, even
 * at `offset = 0`, and rounding at the top end falls back to the last parent with weight.
 */
function systematicResample(weights: ReadonlyArray<number>, offset: number): Array<number> {
  const particleCount = weights.length
  const counts = weights.map(() => 0)
  let lastPositive = -1
  for (let index = 0; index < particleCount; index++) {
    if ((weights[index] ?? 0) > 0) lastPositive = index
  }
  if (lastPositive < 0) return counts
  let parentIndex = 0
  let cumulative = weights[0] ?? 0
  for (let drawIndex = 0; drawIndex < particleCount; drawIndex++) {
    const target = (offset + drawIndex) / particleCount
    while (parentIndex < lastPositive && target >= cumulative) {
      parentIndex++
      cumulative += weights[parentIndex] ?? 0
    }
    counts[parentIndex] = (counts[parentIndex] ?? 0) + 1
  }
  return counts
}

/** log Σ exp(xᵢ), without overflow or underflow: −∞ when every term is −∞. */
function logSumExp(logValues: ReadonlyArray<number>): number {
  let maxLog = -Infinity
  for (const term of logValues) {
    if (term > maxLog) maxLog = term
  }
  if (maxLog === -Infinity) return -Infinity
  let total = 0
  for (const term of logValues) {
    total += Math.exp(term - maxLog)
  }
  return maxLog + Math.log(total)
}

/**
 * A value as JSON data, copied field by field, keeping what `JSON.stringify` keeps. The host decodes the whole
 * report with its Schema, so this is not the trust boundary.
 */
function toJson(value: unknown): Json {
  if (value === null || typeof value === "boolean" || typeof value === "string") return value
  if (typeof value === "number") return Number.isFinite(value) ? value : null
  if (Array.isArray(value)) {
    const items: ReadonlyArray<unknown> = value
    return items.map((item) => (item === undefined || typeof item === "function" ? null : toJson(item)))
  }
  if (typeof value === "object") {
    const out: { [key: string]: Json } = {}
    for (const [key, field] of Object.entries(value)) {
      if (field !== undefined && typeof field !== "function") out[key] = toJson(field)
    }
    return out
  }
  return null
}

function labelOf(value: unknown): string {
  return typeof value === "string" ? value : (JSON.stringify(value) ?? String(value))
}

function opName(name: string, label: string | undefined): string {
  return label === undefined ? `prob.${name}` : `prob.${name}("${label}")`
}

function flipChoice(probability: number, label: string | undefined): Choice {
  if (!(probability >= 0 && probability <= 1)) {
    throw new RangeError(`p.flip needs a probability from 0 to 1, not ${probability}`)
  }
  return {
    op: opName("flip", label),
    outcomes: [
      { value: true, prob: probability, logProb: Math.log(probability), label: "true" },
      { value: false, prob: 1 - probability, logProb: Math.log(1 - probability), label: "false" },
    ],
  }
}

function categoricalChoice(
  weights: ReadonlyArray<number>,
  values: ReadonlyArray<unknown>,
  label: string | undefined
): Choice {
  if (!Array.isArray(weights) || weights.length === 0) {
    throw new RangeError("p.categorical needs a list of weights")
  }
  const items = values === undefined ? weights.map((_, index) => index) : values
  if (items.length !== weights.length) {
    throw new RangeError(`p.categorical has ${weights.length} weights for ${items.length} values`)
  }
  for (const weight of weights) {
    if (!(weight >= 0) || !Number.isFinite(weight)) {
      throw new RangeError(`p.categorical got the weight ${weight}`)
    }
  }
  // Normalized in log space, so neither weights near Number.MAX_VALUE nor extreme ratios drop positive weight.
  const logWeights = weights.map((weight) => Math.log(weight))
  const logNormalizer = logSumExp(logWeights)
  if (logNormalizer === -Infinity) {
    throw new RangeError("p.categorical's weights sum to zero")
  }
  const outcomes = items.map((value, index) => {
    const logProb = (logWeights[index] ?? -Infinity) - logNormalizer
    return { value, prob: Math.exp(logProb), logProb, label: labelOf(value) }
  })
  return { op: opName("categorical", label), outcomes }
}

function uniformChoice(low: number, high: number, label: string | undefined): Choice {
  if (!Number.isSafeInteger(low) || !Number.isSafeInteger(high) || high < low || high - low > MAX_UNIFORM_SPAN) {
    throw new RangeError(`p.uniformInt needs safe integers lo <= hi at most ${MAX_UNIFORM_SPAN} apart, not ${low}..${high}`)
  }
  const prob = 1 / (high - low + 1)
  const logProb = Math.log(prob)
  const outcomes: Array<Outcome> = []
  for (let value = low; value <= high; value++) {
    outcomes.push({ value, prob, logProb, label: String(value) })
  }
  return { op: opName("uniformInt", label), outcomes }
}

/** A log weight is a number below +∞: a stripped model can still pass `undefined`, `null`, a string or an object. */
function checkLogWeight(logWeight: number): void {
  if (typeof logWeight !== "number") {
    throw new TypeError(`p.factor needs a number, not ${logWeight === null ? "null" : typeof logWeight}`)
  }
  if (Number.isNaN(logWeight) || logWeight === Infinity) {
    throw new RangeError(`p.factor got ${logWeight}`)
  }
}

function isJsonList(value: Json): value is ReadonlyArray<Json> {
  return Array.isArray(value)
}

function fieldOf(value: Json, field: string): Json | undefined {
  if (value === null || typeof value !== "object") return undefined
  if (isJsonList(value)) return value[Number(field)]
  return Object.prototype.hasOwnProperty.call(value, field) ? value[field] : undefined
}

/** Per-field marginals of a model that returns an object or array of plain values. */
function marginalsOf(entries: ReadonlyArray<PosteriorEntry>): Array<Marginal> {
  const first = entries[0]?.value
  if (first === null || first === undefined || typeof first !== "object") return []
  const fields = Object.keys(first)
  if (fields.length === 0 || fields.length > MAX_MARGINAL_FIELDS) return []
  const out: Array<Marginal> = []
  for (const field of fields) {
    const byValue = new Map<string, { value: Json; prob: number }>()
    for (const entry of entries) {
      const value = fieldOf(entry.value, field)
      if (value === undefined || (value !== null && typeof value === "object")) return []
      const key = JSON.stringify(value)
      const seen = byValue.get(key)
      if (seen === undefined) byValue.set(key, { value, prob: entry.prob })
      else seen.prob += entry.prob
    }
    const values = Array.from(byValue.values())
    values.sort((left, right) =>
      typeof left.value === "number" && typeof right.value === "number" ? left.value - right.value : 0
    )
    out.push({ field, values })
  }
  return out
}

/**
 * Each cell's probability over the whole support, before the posterior list is cut: outcomes such as
 * `{ x: 0, y: 0, tag: 5 }` that share a cell but differ elsewhere add up there, however many of them there are.
 */
function cellsOf(entries: ReadonlyArray<PosteriorEntry>): Array<CellProb> {
  const byCell = new Map<string, { x: number; y: number; prob: number }>()
  for (const entry of entries) {
    const cellX = fieldOf(entry.value, "x")
    const cellY = fieldOf(entry.value, "y")
    if (isJsonList(entry.value) || typeof cellX !== "number" || typeof cellY !== "number") continue
    if (!Number.isSafeInteger(cellX) || !Number.isSafeInteger(cellY)) continue
    const key = `${cellX},${cellY}`
    const seen = byCell.get(key)
    if (seen === undefined) byCell.set(key, { x: cellX, y: cellY, prob: entry.prob })
    else seen.prob += entry.prob
  }
  const cells = Array.from(byCell.values())
  cells.sort((left, right) => right.prob - left.prob || left.y - right.y || left.x - right.x)
  return cells.slice(0, CELL_LIMIT)
}

function aggregate(items: ReadonlyArray<Weighted>): AggregateSummary {
  type Group = { value: Json; logs: Array<number> }
  const byKey = new Map<string, Group>()
  for (const item of items) {
    if (!Number.isFinite(item.logWeight)) continue
    const key = JSON.stringify(item.value) ?? "null"
    const entry = byKey.get(key)
    if (entry !== undefined) entry.logs.push(item.logWeight)
    else byKey.set(key, { value: toJson(item.value), logs: [item.logWeight] })
  }
  if (byKey.size === 0) {
    return {
      posterior: [],
      support: 0,
      marginals: [],
      cells: [],
      entropyBits: 0,
      logEvidence: null,
    }
  }
  const groups = Array.from(byKey, ([key, entry]) => ({
    key,
    value: entry.value,
    logWeight: logSumExp(entry.logs),
  }))
  const logNormalizer = logSumExp(groups.map((group) => group.logWeight))
  const ranked: Array<PosteriorEntry> = []
  let entropy = 0
  for (const group of groups) {
    const prob = Math.exp(group.logWeight - logNormalizer)
    if (prob > 0) entropy -= prob * Math.log2(prob)
    ranked.push({ key: group.key, value: group.value, prob })
  }
  ranked.sort((left, right) => right.prob - left.prob || (left.key < right.key ? -1 : left.key > right.key ? 1 : 0))
  return {
    posterior: ranked.slice(0, POSTERIOR_LIMIT),
    support: ranked.length,
    marginals: marginalsOf(ranked),
    cells: cellsOf(ranked),
    entropyBits: Math.max(0, entropy),
    logEvidence: logNormalizer,
  }
}

function createEngineContext(modelFactory: ModelFactory, request: EngineRequest): EngineContext {
  // `Fx.define` is type-only (no runtime arity): each handler clause's formal parameters determine where `k` lands.
  const Prob = Fx.define<{
    flip(prob: number, label?: string): boolean
    categorical<T>(weights: ReadonlyArray<number>, values: ReadonlyArray<T>, label?: string): T
    uniformInt(low: number, high: number, label?: string): number
    observe(condition: boolean, label?: string): void
    factor(logWeight: number, label?: string): void
  }>("Prob")
  // The model gets these five alone, so a misspelt `p.flpi()` is a TypeError at its own line.
  const operations: ProbOperations = {
    flip: Prob.flip,
    categorical: Prob.categorical,
    uniformInt: Prob.uniformInt,
    observe: Prob.observe,
    factor: Prob.factor,
  }

  // `Fx.shared` cells are excluded from copy-on-write cloning: counters and RNG stay shared.
  const stats = Fx.shared<EngineStats>({
    ops: 0,
    resumes: 0,
    aborts: 0,
    finallyRuns: 0,
    catchRuns: 0,
    clones: 0,
  })
  const rng = Fx.shared<RngState>({ state: (request.seed >>> 0) || 1 })

  /** mulberry32: a uniform draw in [0, 1). */
  function uniform(): number {
    rng.value.state = (rng.value.state + MULBERRY_INCREMENT) >>> 0
    let mixed = rng.value.state
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / UINT32_RANGE
  }

  /** The model, with the `finally` a pruned world still runs. */
  function body(): unknown {
    // Evaluate once per world so module `let`s stay isolated.
    const model = modelFactory()
    try {
      return model(operations, request.input)
    } catch (error) {
      stats.value.catchRuns++
      throw error
    } finally {
      stats.value.finallyRuns++
    }
  }

  function draw(choice: Choice): unknown {
    const sample = uniform()
    let cumulative = 0
    for (const outcome of choice.outcomes) {
      cumulative += outcome.prob
      if (sample < cumulative) return outcome.value
    }
    return choice.outcomes[choice.outcomes.length - 1]?.value
  }

  /**
   * Runs an operation's argument check. A clause gets `k` with the model's frames already captured,
   * so a throwing check aborts `k` before its error leaves.
   */
  function checked<T>(continuation: { abort(reason?: unknown): void }, check: () => T): T {
    try {
      return check()
    } catch (error) {
      stats.value.aborts++
      try {
        continuation.abort("invalid_argument")
      } catch {
        // The argument error is the one to report.
      }
      throw error
    }
  }

  return { prob: Prob, request, stats, rng, uniform, body, draw, checked }
}

export type PrimitivesModule = {
  readonly systematicResample: typeof systematicResample
  readonly logSumExp: typeof logSumExp
  readonly toJson: typeof toJson
  readonly opName: typeof opName
  readonly flipChoice: typeof flipChoice
  readonly categoricalChoice: typeof categoricalChoice
  readonly uniformChoice: typeof uniformChoice
  readonly checkLogWeight: typeof checkLogWeight
  readonly aggregate: typeof aggregate
  readonly createEngineContext: typeof createEngineContext
}
