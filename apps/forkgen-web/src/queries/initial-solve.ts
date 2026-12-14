import { Query } from "@effect/ui"
import { Effect, Schema } from "effect"

import { ConstraintsSchema, SheetIdSchema } from "#domain/sheet"
import { SolveError, SolveReportSchema } from "#domain/solve"

import { SolverClient } from "../services/solver-client.ts"

export class InitialSolve extends Query.Service<InitialSolve>()("forkgen/InitialSolve", {
  args: { sheet: SheetIdSchema, seed: Schema.Int, constraints: ConstraintsSchema, code: Schema.NullOr(Schema.String) },
  success: SolveReportSchema,
  error: SolveError,
  staleTime: "Infinity",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* setup() {
      const solver = yield* SolverClient

      return ({ code, constraints, seed, sheet }) => solver.solve({ sheet, seed, constraints, code })
    })
  )
}
