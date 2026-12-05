import { Query } from "@effect/ui"
import { Effect, Schema } from "effect"

import { bundledSource, CheckFailed, SearchOptions, StudioRun, Variant } from "#domain/StudioState"

import { CheckerClient } from "../services/CheckerClient.ts"

/**
 * The check of a scenario's bundled source, keyed by the scenario, variant and search budget. The studio shows it
 * until the user edits the model, and the server renders it, so the first response already holds the verdict,
 * metrics, swimlane and decision tree. One entry per key, never stale: a bundled model's verdict doesn't change.
 *
 * It checks `bundledSource`, the text the editor shows, so the trace's lines are the editor's lines.
 */
export class InitialCheck extends Query.Service<InitialCheck>()("forkcheck/InitialCheck", {
  args: {
    model: Schema.String,
    variant: Variant,
    options: SearchOptions,
  },
  success: StudioRun,
  error: CheckFailed,
  staleTime: "Infinity",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const checker = yield* CheckerClient
      return ({ model, options, variant }) => checker.checkSource(bundledSource(model, variant), options)
    })
  )
}
