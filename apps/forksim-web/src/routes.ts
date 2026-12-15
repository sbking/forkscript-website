import { Route } from "@effect/ui"
import { Effect, Schema } from "effect"

import { DomainIdSchema, VmEngineSchema } from "./domain/sim.ts"

export const AppRoute = Route.union({
  Console: Route.make("/", {
    search: {
      domain: DomainIdSchema.pipe(Schema.withDecodingDefaultKey(Effect.succeed("pricing" as const))),
      vm: VmEngineSchema.pipe(Schema.withDecodingDefaultKey(Effect.succeed("rust" as const))),
    },
  }),
  NotFound: Route.make("/*"),
})

export type LocationRoute = typeof AppRoute.Type
