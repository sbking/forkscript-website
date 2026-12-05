import { Route } from "@effect/ui"
import { Effect, Schema } from "effect"

import { DomainId, VmEngine } from "./domain/Sim.ts"

/**
 * The console's one page. Its search holds what a link should reproduce: the domain and the VM engine. Both have
 * defaults, so `/` is the pricing domain on the Rust VM, and `print` leaves defaults out of the URL.
 */
export const AppRoute = Route.union({
  Console: Route.make("/", {
    search: {
      domain: DomainId.pipe(Schema.withDecodingDefaultKey(Effect.succeed("pricing" as const))),
      vm: VmEngine.pipe(Schema.withDecodingDefaultKey(Effect.succeed("rust" as const))),
    },
  }),
  NotFound: Route.make("/*"),
})
export type AppRoute = typeof AppRoute.Type
