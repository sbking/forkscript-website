import { Route } from "@effect/ui"
import { Effect, Schema } from "effect"

import { SpecimenId } from "#domain/Parse"

/**
 * The companion plates beside each specimen: its readings (or rewind trace), ReDoS's matcher code, and its live
 * grammar. `engine` was a plate once; it still decodes, so an old link opens, and shows the readings (the engine lives
 * in the How it works dialog).
 */
export const Plate = Schema.Literals(["readings", "code", "grammar", "engine"])
export type Plate = typeof Plate.Type

/**
 * The atlas's one page. Its search holds what a link should reproduce: the specimen and the companion plate. Each
 * field has a default, so `/` is the telescope sentence with its readings, and `print` leaves defaults out of the URL.
 */
export const AppRoute = Route.union({
  Atlas: Route.make("/", {
    search: {
      specimen: SpecimenId.pipe(Schema.withDecodingDefaultKey(Effect.succeed("telescope" as const))),
      plate: Plate.pipe(Schema.withDecodingDefaultKey(Effect.succeed("readings" as const))),
    },
  }),
  NotFound: Route.make("/*"),
})
export type AppRoute = typeof AppRoute.Type
