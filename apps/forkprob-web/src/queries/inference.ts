import { Query } from "@effect/ui"
import { Effect } from "effect"

import { InferenceFailed, InferenceRunSchema } from "#domain/engine"
import { InferRequestSchema } from "#domain/inference"
import { ProbEngine } from "#services/prob-engine"

export class Inference extends Query.Service<Inference>()("forkprob/Inference", {
  args: InferRequestSchema.fields,
  success: InferenceRunSchema,
  error: InferenceFailed,
  staleTime: "Infinity",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* run() {
      const engine = yield* ProbEngine

      return (request) => engine.run(request)
    })
  )
}
