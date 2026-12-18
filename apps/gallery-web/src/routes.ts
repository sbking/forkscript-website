import { Route } from "@effect/ui"
import { Predicate, Schema } from "effect"

import type { BranchMode } from "#domain/patchbay"
import { BranchModeSchema } from "#domain/patchbay"

export const AppRouteSchema = Route.union({
  Rack: Route.make("/", { search: { branchMode: Schema.optional(BranchModeSchema) } }),
  NotFound: Route.make("/*"),
})

export type AppRoute = typeof AppRouteSchema.Type

export const branchModeOf = (route: AppRoute): BranchMode =>
  Predicate.isTagged(route, "Rack") ? (route.search.branchMode ?? "all") : "all"
