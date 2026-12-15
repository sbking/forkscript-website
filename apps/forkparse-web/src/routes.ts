import { Route } from "@effect/ui"
import { Effect, Schema } from "effect"

import { SpecimenIdSchema } from "#domain/parse"

export const PlateSchema = Schema.Literals(["readings", "code", "grammar", "engine"])

export type Plate = typeof PlateSchema.Type

export const AppRoute = Route.union({
  Atlas: Route.make("/", {
    search: {
      specimen: SpecimenIdSchema.pipe(Schema.withDecodingDefaultKey(Effect.succeed("telescope" as const))),
      plate: PlateSchema.pipe(Schema.withDecodingDefaultKey(Effect.succeed("readings" as const))),
    },
  }),
  NotFound: Route.make("/*"),
})

export type LocationRoute = typeof AppRoute.Type
