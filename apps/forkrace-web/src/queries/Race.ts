import { Query } from "@effect/ui"
import { Effect } from "effect"

import { RaceFailed, RaceRequest, RaceRun } from "#domain/Race"

import { RaceEngine } from "../services/RaceEngine.ts"

/**
 * One exploration of a PR, keyed by everything that decides its result: the tape, the variant and the PR's source.
 * The server renders the first one, so the first response already holds every interleaving, and the client adopts
 * it. A race never goes stale: the same PR explores the same schedules every time.
 */
export class Race extends Query.Service<Race>()("forkrace/Race", {
  args: RaceRequest.fields,
  success: RaceRun,
  error: RaceFailed,
  staleTime: "Infinity",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const engine = yield* RaceEngine
      return (request) => engine.run(request)
    })
  )
}
