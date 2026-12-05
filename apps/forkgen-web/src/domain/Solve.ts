import { Schema } from "effect"

import { Constraints, SheetId } from "./Sheet.ts"

/** A value a generator offered `g.choose`: a cell index, a style name, or an encoded crew. */
export const ChoiceValue = Schema.Union([Schema.Finite, Schema.String])
export type ChoiceValue = typeof ChoiceValue.Type

/**
 * A generator's tracked board at one moment: one character per plate cell, polylines of cell indices (the
 * dungeon's path, the copper traces), and the cells it named (`entry`, `inlet`, `A1`).
 */
export const Snapshot = Schema.Struct({
  cells: Schema.String,
  paths: Schema.Array(Schema.Array(Schema.Int)),
  marks: Schema.Record(Schema.String, Schema.Int),
})
export type Snapshot = typeof Snapshot.Type

/**
 * One recorded step of the search, as the solver handler logs it (compact keys: it crosses the VM boundary and the
 * page state). `s` indexes the snapshot table, `d` is the choice depth.
 *
 * - `decide`: option `i` of `n` (`v`) for choice `l` at cell `c` forks a new copy-on-write world.
 * - `fail`: the generator called `g.fail(r, c)`; the world is about to be aborted.
 * - `rewind`: option `v` came back failed; its world is gone, and `u` tracked cells differ from it (cell diffs).
 * - `solved`, `exhausted`, `budget`: how the search ended, on the board the live world held.
 */
export const SolveEvent = Schema.Union([
  Schema.Struct({
    k: Schema.Literal("decide"),
    l: Schema.String,
    v: ChoiceValue,
    c: Schema.Int,
    d: Schema.Int,
    i: Schema.Int,
    n: Schema.Int,
    s: Schema.Int,
  }),
  Schema.Struct({
    k: Schema.Literal("rewind"),
    l: Schema.String,
    v: ChoiceValue,
    c: Schema.Int,
    d: Schema.Int,
    u: Schema.Int,
    s: Schema.Int,
  }),
  Schema.Struct({ k: Schema.Literal("fail"), r: Schema.String, c: Schema.Int, d: Schema.Int, s: Schema.Int }),
  Schema.Struct({ k: Schema.Literal("solved"), s: Schema.Int }),
  Schema.Struct({ k: Schema.Literal("exhausted"), s: Schema.Int }),
  Schema.Struct({ k: Schema.Literal("budget"), s: Schema.Int }),
])
export type SolveEvent = typeof SolveEvent.Type

export const SolveStatus = Schema.Literals(["solved", "unsatisfiable", "budget_exhausted"])
export type SolveStatus = typeof SolveStatus.Type

/** What the solver handler returns from the VM, checked before anything reads it. */
export const GuestSolveResult = Schema.Struct({
  status: SolveStatus,
  complete: Schema.Boolean,
  sampled: Schema.Boolean,
  nodes: Schema.Int,
  forks: Schema.Int,
  backtracks: Schema.Int,
  undone: Schema.Int,
  maxDepth: Schema.Int,
  heat: Schema.Record(Schema.String, Schema.Int),
  events: Schema.Array(SolveEvent),
  snaps: Schema.Array(Snapshot),
  final: Schema.Int,
  caption: Schema.NullOr(Schema.String),
})
export type GuestSolveResult = typeof GuestSolveResult.Type

/** The host's independent check of a solved plate against the constraints it was asked for. */
export const Verification = Schema.Struct({
  ok: Schema.Boolean,
  checks: Schema.Array(Schema.Struct({ label: Schema.String, ok: Schema.Boolean })),
})
export type Verification = typeof Verification.Type

/** One solve: a sheet, a seed, its constraints, and the edited generator, if any. */
export const SolveRequest = Schema.Struct({
  sheet: SheetId,
  seed: Schema.Int,
  constraints: Constraints,
  /** The Imperative Code tab's generator, when the user ran an edit; `null` runs the sheet's own. */
  code: Schema.NullOr(Schema.String),
})
export type SolveRequest = typeof SolveRequest.Type

/** A finished search: its outcome, its counters, its whole trace, and the host's verification. */
export const SolveReport = Schema.Struct({
  sheet: SheetId,
  seed: Schema.Int,
  constraints: Constraints,
  custom: Schema.Boolean,
  status: SolveStatus,
  /** Every world the search offered was explored and failed, inside the budget. */
  exhausted: Schema.Boolean,
  /**
   * The search was complete: every choice offered all its options, or the generator vouched for its contradiction.
   * Only a complete exhausted search proves the plate unsatisfiable; an incomplete one found no solution in its sample.
   */
  complete: Schema.Boolean,
  /**
   * Some choice was a `g.sample`, a heuristic subset of its options. A complete search that sampled proved its plate
   * impossible through a contradiction the generator vouched for (`g.unsat`), not by testing every branch.
   */
  sampled: Schema.Boolean,
  nodes: Schema.Int,
  forks: Schema.Int,
  backtracks: Schema.Int,
  undone: Schema.Int,
  maxDepth: Schema.Int,
  heat: Schema.Record(Schema.String, Schema.Int),
  events: Schema.Array(SolveEvent),
  snaps: Schema.Array(Snapshot),
  final: Schema.Int,
  caption: Schema.NullOr(Schema.String),
  elapsedMs: Schema.Finite,
  verification: Verification,
})
export type SolveReport = typeof SolveReport.Type

/**
 * How a report proves its plate impossible, if it does. Only a complete exhausted search of a sheet's own generator
 * is a proof: `exhausted` when it tested every branch, `contradiction` when a sampled search ended on a contradiction
 * the generator vouched for (`g.unsat`). Anything else, `none`.
 */
export type ProofKind = "exhausted" | "contradiction" | "none"

export const proofKind = (report: SolveReport): ProofKind =>
  report.status !== "unsatisfiable" || !report.complete || report.custom
    ? "none"
    : report.sampled
      ? "contradiction"
      : "exhausted"

/**
 * Why a solve has no report: the edited code has no `generate`, doesn't parse, threw, ran out of time, or the engine
 * broke.
 */
export const SolveErrorKind = Schema.Literals(["compile", "syntax", "runtime", "timeout", "engine"])
export type SolveErrorKind = typeof SolveErrorKind.Type

export class SolveError extends Schema.TaggedError<SolveError, { readonly brand: unique symbol }>()("SolveError", {
  kind: SolveErrorKind,
  message: Schema.String,
  /** The line of the Imperative Code tab's source it points at, when it points at one. */
  line: Schema.NullOr(Schema.Int),
}) {}

/** The search budget: enough for every default sheet, small enough to answer in milliseconds. */
export const maxNodes = 500

/** A key that changes exactly when a solve would change. */
export const requestKey = (request: SolveRequest): string =>
  JSON.stringify([
    request.sheet,
    request.seed,
    Object.keys(request.constraints)
      .sort()
      .map((key) => [key, request.constraints[key] === true]),
    request.code,
  ])

export const reportKey = (report: SolveReport, code: string | null): string =>
  requestKey({ sheet: report.sheet, seed: report.seed, constraints: report.constraints, code })
