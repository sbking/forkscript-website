import { Query } from "@effect/ui"
import { Effect, Schema } from "effect"

import { bundledSource, CheckFailed, SearchOptions, StudioRun, Variant } from "#domain/studio-state"
import { CheckerClient } from "#services/checker-client"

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
    Effect.gen(function* initialCheck() {
      const checker = yield* CheckerClient

      return ({ model, options, variant }) => checker.checkSource(bundledSource(model, variant), options)
    })
  )
}
