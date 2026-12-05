import { Query } from "@effect/ui"
import { Effect } from "effect"

import { SimFailed, SimRequest, SimRun } from "../domain/Sim.ts"
import { SimEngine } from "../services/SimEngine.ts"

/**
 * One simulation, keyed by everything that decides its result: the domain, the mode, the policy's source and
 * template, the parameter and the VM engine asked for. The server renders the first stress pass, so the first
 * response already holds the real 50-scenario matrix, and the client adopts it. A run never goes stale: the same
 * request computes the same report on either VM.
 */
export class Simulation extends Query.Service<Simulation>()("forksim/Simulation", {
  args: SimRequest.fields,
  success: SimRun,
  error: SimFailed,
  staleTime: "Infinity",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const engine = yield* SimEngine
      return (request) => engine.run(request)
    })
  )
}
