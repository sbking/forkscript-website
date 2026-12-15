import { Route } from "@effect/ui"
import { Effect, Schema } from "effect"

import { DemoIdSchema } from "#domain/demos"
import { EngineModeSchema } from "#domain/engine"

export const PlateSchema = Schema.Literals(["tree", "model", "peek"])

export type Plate = typeof PlateSchema.Type

export const AppRoute = Route.union({
  Lab: Route.make("/", {
    search: {
      demo: DemoIdSchema.pipe(Schema.withDecodingDefaultKey(Effect.succeed("wordle" as const))),
      engine: EngineModeSchema.pipe(Schema.withDecodingDefaultKey(Effect.succeed("exact" as const))),
      plate: PlateSchema.pipe(Schema.withDecodingDefaultKey(Effect.succeed("tree" as const))),
    },
  }),
  NotFound: Route.make("/*"),
})

export type LocationRoute = typeof AppRoute.Type
