import { Route } from "@effect/ui"
import { Effect, Schema } from "effect"

import { ScenarioId, Variant } from "#domain/Scenarios"

/**
 * The console's one page. Its search holds what a link should reproduce: the incident tape and whether the fix is
 * applied. Each field has a default, so `/` is the checkout PR as submitted, and `print` leaves defaults out of the
 * URL.
 */
export const AppRoute = Route.union({
  Lab: Route.make("/", {
    search: {
      tape: ScenarioId.pipe(Schema.withDecodingDefaultKey(Effect.succeed("checkout" as const))),
      pr: Variant.pipe(Schema.withDecodingDefaultKey(Effect.succeed("buggy" as const))),
    },
  }),
  NotFound: Route.make("/*"),
})
export type AppRoute = typeof AppRoute.Type
