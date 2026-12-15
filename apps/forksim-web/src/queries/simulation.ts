import { Query } from "@effect/ui"
import { Effect } from "effect"

import { SimFailed, SimRequestSchema, SimRunSchema } from "../domain/sim.ts"
import { SimEngine } from "../services/sim-engine.ts"

export class Simulation extends Query.Service<Simulation>()("forksim/Simulation", {
  args: SimRequestSchema.fields,
  success: SimRunSchema,
  error: SimFailed,
  staleTime: "Infinity",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const engine = yield* SimEngine

      return (request) => engine.run(request)
    })
  )
}
