import { Schema } from "effect"

import { ConstraintsSchema, SheetIdSchema } from "./sheet.ts"

export const ChoiceValueSchema = Schema.Union([Schema.Finite, Schema.String])

export type ChoiceValue = typeof ChoiceValueSchema.Type

export const SnapshotSchema = Schema.Struct({
  cells: Schema.String,
  paths: Schema.Array(Schema.Array(Schema.Int)),
  marks: Schema.Record(Schema.String, Schema.Int),
})

export type Snapshot = typeof SnapshotSchema.Type

export const SolveEventSchema = Schema.Union([
  Schema.Struct({
    k: Schema.Literal("decide"),
    l: Schema.String,
    v: ChoiceValueSchema,
    c: Schema.Int,
    d: Schema.Int,
    i: Schema.Int,
    n: Schema.Int,
    s: Schema.Int,
  }),
  Schema.Struct({
    k: Schema.Literal("rewind"),
    l: Schema.String,
    v: ChoiceValueSchema,
    c: Schema.Int,
    d: Schema.Int,
    u: Schema.Int,
    s: Schema.Int,
  }),
  Schema.Struct({
    k: Schema.Literal("fail"),
    proof: Schema.optionalKey(Schema.Boolean),
    r: Schema.String,
    c: Schema.Int,
    d: Schema.Int,
    s: Schema.Int,
  }),
  Schema.Struct({ k: Schema.Literal("solved"), s: Schema.Int }),
  Schema.Struct({ k: Schema.Literal("exhausted"), s: Schema.Int }),
  Schema.Struct({ k: Schema.Literal("budget"), s: Schema.Int }),
])

export type SolveEvent = typeof SolveEventSchema.Type

export const SolveStatusSchema = Schema.Literals(["solved", "unsatisfiable", "budget_exhausted"])

export type SolveStatus = typeof SolveStatusSchema.Type

export const GuestSolveResultSchema = Schema.Struct({
  status: SolveStatusSchema,
  complete: Schema.Boolean,
  sampled: Schema.Boolean,
  nodes: Schema.Int,
  forks: Schema.Int,
  backtracks: Schema.Int,
  undone: Schema.Int,
  maxDepth: Schema.Int,
  heat: Schema.Record(Schema.String, Schema.Int),
  events: Schema.Array(SolveEventSchema),
  snaps: Schema.Array(SnapshotSchema),
  final: Schema.Int,
  caption: Schema.NullOr(Schema.String),
})

export type GuestSolveResult = typeof GuestSolveResultSchema.Type

export const VerificationSchema = Schema.Struct({
  ok: Schema.Boolean,
  checks: Schema.Array(Schema.Struct({ label: Schema.String, ok: Schema.Boolean })),
})

export type Verification = typeof VerificationSchema.Type

export const SolveRequestSchema = Schema.Struct({
  sheet: SheetIdSchema,
  seed: Schema.Int,
  constraints: ConstraintsSchema,
  pinnedWalls: Schema.optionalKey(Schema.Array(Schema.Int)),
  code: Schema.NullOr(Schema.String),
})

export type SolveRequest = typeof SolveRequestSchema.Type

export const SolveReportSchema = Schema.Struct({
  sheet: SheetIdSchema,
  seed: Schema.Int,
  constraints: ConstraintsSchema,
  pinnedWalls: Schema.optionalKey(Schema.Array(Schema.Int)),
  custom: Schema.Boolean,
  status: SolveStatusSchema,
  exhausted: Schema.Boolean,
  complete: Schema.Boolean,
  sampled: Schema.Boolean,
  nodes: Schema.Int,
  forks: Schema.Int,
  backtracks: Schema.Int,
  undone: Schema.Int,
  maxDepth: Schema.Int,
  heat: Schema.Record(Schema.String, Schema.Int),
  events: Schema.Array(SolveEventSchema),
  snaps: Schema.Array(SnapshotSchema),
  final: Schema.Int,
  caption: Schema.NullOr(Schema.String),
  elapsedMs: Schema.Finite,
  verification: VerificationSchema,
})

export type SolveReport = typeof SolveReportSchema.Type

export type ProofKind = "exhausted" | "contradiction" | "none"

export const proofKind = (report: SolveReport): ProofKind => {
  if (report.status !== "unsatisfiable" || !report.complete || report.custom) {
    return "none"
  }

  return report.sampled ? "contradiction" : "exhausted"
}

export const SolveErrorKindSchema = Schema.Literals(["compile", "syntax", "runtime", "timeout", "engine"])

export type SolveErrorKind = typeof SolveErrorKindSchema.Type

export class SolveError extends Schema.TaggedError<SolveError, { readonly brand: unique symbol }>()("SolveError", {
  kind: SolveErrorKindSchema,
  message: Schema.String,
  line: Schema.NullOr(Schema.Int),
}) {}

export const maxNodes = 500

export const requestKey = (request: SolveRequest): string =>
  JSON.stringify([
    request.sheet,
    request.seed,
    Object.keys(request.constraints)
      .toSorted()
      .map((key) => [key, request.constraints[key] === true]),
    request.code,
    request.pinnedWalls ?? [],
  ])

export const reportKey = (report: SolveReport, code: string | null): string =>
  requestKey({
    sheet: report.sheet,
    seed: report.seed,
    constraints: report.constraints,
    pinnedWalls: report.pinnedWalls ?? [],
    code,
  })
