import { Route } from "@effect/ui"
import { Option, Predicate, Schema } from "effect"

import { SealTokenSchema, bookmarkOf } from "#domain/seal-token"
import type { Bookmark, StoryId } from "#domain/seal-token"

export const AppRouteSchema = Route.union({
  Home: Route.make("/", {
    search: {
      story: Schema.optional(Schema.String),
      mode: Schema.optional(Schema.String),
      save: Schema.optional(Schema.String),
      edited: Schema.optional(Schema.String),
    },
  }),
  NotFound: Route.make("/*"),
})

export type AppRoute = typeof AppRouteSchema.Type

export const ModeSchema = Schema.Literals(["read", "prove"])

export type Mode = typeof ModeSchema.Type

export const storyOfRoute = (route: AppRoute): StoryId =>
  Predicate.isTagged(route, "Home") && route.search.story === "room-4b" ? "room-4b" : "glass-ledger"

export const modeOfRoute = (route: AppRoute): Mode =>
  Predicate.isTagged(route, "Home") && route.search.mode === "prove" ? "prove" : "read"

const decodeToken = Schema.decodeOption(SealTokenSchema)

export const bookmarkOfRoute = (route: AppRoute): Bookmark | null => {
  if (!Predicate.isTagged(route, "Home") || route.search.save === undefined) {
    return null
  }

  return Option.getOrNull(
    Option.map(decodeToken(route.search.save), (token) => bookmarkOf(token, storyOfRoute(route), route.search.edited))
  )
}

export const routeFor = (story: StoryId, mode: Mode): AppRoute =>
  AppRouteSchema.Home({
    search: {
      story: story === "glass-ledger" ? undefined : story,
      mode: mode === "read" ? undefined : mode,
    },
  })
