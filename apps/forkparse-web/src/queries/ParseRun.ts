import { Query } from "@effect/ui"
import { Effect } from "effect"

import { ParseFailed, ParseRequest, ParseRun } from "#domain/Parse"

import { ParseEngine } from "../services/ParseEngine.ts"

/**
 * One run of a specimen, keyed by everything that decides its result: the sentence and lexicon, the grammar and
 * input, or the pattern and subject, plus the branch cap. The server renders the first one, so the first response
 * already holds the real parses, and the client adopts it. A run never goes stale: the same request gives the same
 * report.
 */
export class Parses extends Query.Service<Parses>()("forkparse/Parses", {
  args: ParseRequest.fields,
  success: ParseRun,
  error: ParseFailed,
  staleTime: "Infinity",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const engine = yield* ParseEngine
      return (request) => engine.run(request)
    })
  )
}
