import { Query } from "@effect/ui"
import { Effect, Schema } from "effect"

import { Constraints, SheetId } from "#domain/Sheet"
import { SolveError, SolveReport } from "#domain/Solve"

import { SolverClient } from "../services/SolverClient.ts"

/**
 * The plate a sheet workspace opens with: its sheet's generator (or the edit the user ran), at its seed, under the
 * constraints the user set, solved in the ForkScript VM. The server renders it, so the first response already holds
 * the finished blueprint, the metrics, the backtrack log and the replay; the page adopts that result without solving
 * again, and Back restores it with the workspace. One entry per request, never stale: a request's plate never changes.
 */
export class InitialSolve extends Query.Service<InitialSolve>()("forkgen/InitialSolve", {
  args: { sheet: SheetId, seed: Schema.Int, constraints: Constraints, code: Schema.NullOr(Schema.String) },
  success: SolveReport,
  error: SolveError,
  staleTime: "Infinity",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const solver = yield* SolverClient
      return ({ code, constraints, seed, sheet }) => solver.solve({ sheet, seed, constraints, code })
    })
  )
}
