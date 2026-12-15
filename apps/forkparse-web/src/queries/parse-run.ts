import { Query } from "@effect/ui"
import { Effect } from "effect"

import { ParseFailed, ParseRequestSchema, ParseRunSchema } from "#domain/parse"

import { ParseEngine } from "../services/parse-engine.ts"

export class Parses extends Query.Service<Parses>()("forkparse/Parses", {
  args: ParseRequestSchema.fields,
  success: ParseRunSchema,
  error: ParseFailed,
  staleTime: "Infinity",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const engine = yield* ParseEngine

      return (request) => engine.run(request)
    })
  )
}
