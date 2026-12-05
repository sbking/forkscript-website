import { Query } from "@effect/ui"
import { Effect } from "effect"

import { InferenceFailed, InferenceRun } from "#domain/Engine"
import { InferRequest } from "#domain/Inference"

import { ProbEngine } from "../services/ProbEngine.ts"

/**
 * One run of a demo's model under one handler, keyed by everything that decides its result: the demo's controls,
 * the handler, the model's source and the sampling budget. The server renders the first one, so the first response
 * already holds the real posterior, and the client adopts it. A run never goes stale: the same request gives the
 * same report (the samplers are seeded).
 */
export class Inference extends Query.Service<Inference>()("forkprob/Inference", {
  args: InferRequest.fields,
  success: InferenceRun,
  error: InferenceFailed,
  staleTime: "Infinity",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const engine = yield* ProbEngine
      return (request) => engine.run(request)
    })
  )
}
