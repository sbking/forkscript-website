import { Route } from "@effect/ui"

export const AppRouteSchema = Route.union({
  Rack: Route.make("/"),
  NotFound: Route.make("/*"),
})

export type AppRoute = typeof AppRouteSchema.Type
