import { Route } from "@effect/ui"
import { Predicate, Schema } from "effect"

import type { BranchMode } from "#domain/patchbay"
import { BranchModeSchema } from "#domain/patchbay"

const routes = Route.union({
  Rack: Route.make("/", { search: { branchMode: Schema.optional(BranchModeSchema) } }),
  Alchemy: Route.make("/alchemy/"),
  NotFound: Route.make("/*"),
})

export type AppRoute = typeof routes.Type

const { print, printPath, resolve } = routes

export const AppRouteSchema = Object.assign(routes, {
  print: (route: AppRoute) => (Predicate.isTagged(route, "Alchemy") ? `${print(route)}/` : print(route)),
  printPath: (route: AppRoute) => (Predicate.isTagged(route, "Alchemy") ? `${printPath(route)}/` : printPath(route)),
  resolve: (url: string) => resolve(url.replace(/^\/alchemy\/(?=[?#]|$)/u, "/alchemy")),
})

export const branchModeOf = (route: AppRoute): BranchMode =>
  Predicate.isTagged(route, "Rack") ? (route.search.branchMode ?? "all") : "all"
