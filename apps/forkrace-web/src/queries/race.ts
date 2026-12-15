import { Query } from "@effect/ui"
import { Effect } from "effect"

import { RaceFailed, RaceRequestSchema, RaceRunSchema } from "#domain/race"

import { RaceEngine } from "../services/race-engine.ts"

export class Race extends Query.Service<Race>()("forkrace/race", {
  args: RaceRequestSchema.fields,
  success: RaceRunSchema,
  error: RaceFailed,
  staleTime: "Infinity",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const engine = yield* RaceEngine

      return (request) => engine.run(request)
    })
  )
}
