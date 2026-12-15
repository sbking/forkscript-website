import { Route } from "@effect/ui"
import { Predicate, Schema } from "effect"

import { ScenarioIdSchema, VariantSchema } from "#domain/scenario-catalog"
import type { ScenarioId, Variant } from "#domain/scenario-catalog"

export const AppRoute = Route.union({
  Lab: Route.make("/", {
    search: {
      tape: Schema.optionalKey(ScenarioIdSchema),
      pr: Schema.optionalKey(VariantSchema),
    },
  }),
  NotFound: Route.make("/*"),
})

export type RaceRoute = typeof AppRoute.Type

export interface RaceSearch {
  readonly tape: ScenarioId
  readonly pr: Variant
}

export const searchOf = (route: RaceRoute): RaceSearch => {
  if (Predicate.isTagged(route, "Lab")) {
    return { tape: route.search.tape ?? "checkout", pr: route.search.pr ?? "buggy" }
  }

  return { tape: "checkout", pr: "buggy" }
}
