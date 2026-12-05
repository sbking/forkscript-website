/**
 * Deterministic math, formatting, JSON cloning, and invariant-check helpers shared across
 * forksim's TypeScript VM and Rust VM runs.
 */
import type { Check, Json, JsonObject, ReadonlyJsonObject, Scenario } from "./types.ts"

const MULBERRY_INCREMENT = 0x6d2b79f5
const UINT32_RANGE = 4294967296
const CENTS_SCALE = 100
const FOUR_DECIMAL_SCALE = 10000
const MICRO_SCALE = 1000000
const SMALL_CHECK_THRESHOLD = 0.005

/** mulberry32 over a seed: a uniform draw in [0, 1) per call. */
function makeRng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + MULBERRY_INCREMENT) >>> 0
    let mixed = state
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / UINT32_RANGE
  }
}

// Rounding a tiny negative gives −0, which JSON writes as 0: normalize to +0 for cross-VM parity.
function round2(value: number): number {
  const rounded = Math.round(value * CENTS_SCALE) / CENTS_SCALE
  return rounded === 0 ? 0 : rounded
}

function round4(value: number): number {
  const rounded = Math.round(value * FOUR_DECIMAL_SCALE) / FOUR_DECIMAL_SCALE
  return rounded === 0 ? 0 : rounded
}

/** A number with two decimals, built from integers so both VMs print it the same. */
function fmt2(value: number): string {
  const cents = Math.round(Math.abs(value) * CENTS_SCALE)
  const whole = Math.floor(cents / CENTS_SCALE)
  const frac = cents - whole * CENTS_SCALE
  return (value < 0 && cents > 0 ? "-" : "") + whole + "." + (frac < 10 ? "0" : "") + frac
}

/** Formats a check value in the trace: keeps up to 6 decimals when rounding to 2 would hide a tiny non-zero deficit. */
function fmtCheck(value: number): string {
  if (value === 0 || Math.abs(value) >= SMALL_CHECK_THRESHOLD || value !== value) return fmt2(value)
  const micros = Math.round(Math.abs(value) * MICRO_SCALE)
  if (micros === 0) return value < 0 ? "-<0.000001" : "<0.000001"
  let frac = "" + micros
  while (frac.length < 6) frac = "0" + frac
  while (frac.length > 2 && frac[frac.length - 1] === "0") frac = frac.slice(0, frac.length - 1)
  return (value < 0 ? "-" : "") + "0." + frac
}

/** Formats a dollar amount using `fmtCheck`, placing any minus sign before `$` (`-$0.00001`). */
function fmtDollar(value: number): string {
  const text = fmtCheck(value)
  return text[0] === "-" ? "-$" + text.slice(1) : "$" + text
}

function pad2(count: number): string {
  return count < 10 ? "0" + count : "" + count
}

function num(value: unknown): number {
  return typeof value === "number" && value === value && value !== Infinity && value !== -Infinity ? value : NaN
}

/** A deep copy of a JSON value: what a policy gets, so nothing it writes reaches the canonical suite or the grader. */
function cloneJson(value: Json): Json {
  if (value === null || typeof value !== "object") return value
  if (Array.isArray(value)) {
    const items: Array<Json> = []
    for (const item of value as ReadonlyArray<Json>) items.push(cloneJson(item))
    return items
  }
  const record = value as ReadonlyJsonObject
  const copy: JsonObject = {}
  for (const key of Object.keys(record)) {
    const entry = record[key]
    if (entry !== undefined) copy[key] = cloneJson(entry)
  }
  return copy
}

/** One invariant: `actual op limit`, passing within float noise, and "near" when its headroom is under `tolerance`. */
function check(
  name: string,
  op: ">=" | "<=",
  unit: "%" | "$" | "x",
  actual: number,
  limit: number,
  tolerance: number
): Check {
  const roundedActual = round4(actual)
  const margin = actual === actual ? round4(op === ">=" ? roundedActual - limit : limit - roundedActual) : -1
  // Keep raw non-zero values that round to 0 at 4 decimals so readouts and traces agree with totals.
  const shown = actual === actual ? (roundedActual === 0 && actual !== 0 ? actual : roundedActual) : -1
  return { name, op, unit, actual: shown, limit, margin, tolerance, pass: actual === actual && margin >= 0 }
}

/**
 * A hard floor, `actual >= limit`, judged on the unrounded value: no float-noise allowance, so a credit of
 * −$0.00001 fails. Rounding stays for display, but when it would erase a deficit the readout keeps the raw amount.
 */
function floorCheck(name: string, unit: "%" | "$" | "x", actual: number, limit: number): Check {
  if (actual !== actual) return check(name, ">=", unit, actual, limit, 0)
  const pass = actual >= limit
  const roundedActual = round4(actual)
  const margin = round4(roundedActual - limit)
  return {
    name,
    op: ">=",
    unit,
    actual: pass || roundedActual < limit ? roundedActual : actual,
    limit,
    margin: pass ? (margin < 0 ? 0 : margin) : margin < 0 ? margin : actual - limit,
    tolerance: 0,
    pass,
  }
}

function range(count: number): Array<number> {
  const indices: Array<number> = []
  for (let index = 0; index < count; index++) indices.push(index)
  return indices
}

function scenarioAt(suite: ReadonlyArray<Scenario>, index: number): Scenario {
  const scenario = suite[index]
  if (scenario === undefined) throw new Error("Scenario index out of bounds: " + index)
  return scenario
}

export type HelpersModule = {
  readonly makeRng: typeof makeRng
  readonly round2: typeof round2
  readonly round4: typeof round4
  readonly fmt2: typeof fmt2
  readonly fmtCheck: typeof fmtCheck
  readonly fmtDollar: typeof fmtDollar
  readonly pad2: typeof pad2
  readonly num: typeof num
  readonly cloneJson: typeof cloneJson
  readonly check: typeof check
  readonly floorCheck: typeof floorCheck
  readonly range: typeof range
  readonly scenarioAt: typeof scenarioAt
}
