import { Route } from "@effect/ui"
import { Option, Schema } from "effect"

import { type Bookmark, SealToken, type StoryId } from "#domain/SealToken"

/**
 * Forkstory's pages. `?story=` picks the story (`glass-ledger` or `room-4b`) and `?mode=prove` opens Verify mode,
 * so a link renders identically on the server and in the browser. `?save=` wakes a bookmark on the server too; a
 * bookmark's own shareable link keeps its token in the `#save=` hash, which never hits the server until the browser
 * reads it.
 */
export const AppRoute = Route.union({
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
export type AppRoute = typeof AppRoute.Type

/** Read the story interactively, or verify every reachable path and ending. */
export const Mode = Schema.Literals(["read", "prove"])
export type Mode = typeof Mode.Type

/** The story a route shows: The Glass Ledger by default, or Room 4B when `?story=room-4b`. */
export const storyOfRoute = (route: AppRoute): StoryId =>
  route._tag === "Home" && route.search.story === "room-4b" ? "room-4b" : "glass-ledger"

export const modeOfRoute = (route: AppRoute): Mode =>
  route._tag === "Home" && route.search.mode === "prove" ? "prove" : "read"

const decodeToken = Schema.decodeOption(SealToken)

/** The bookmark a route's `?save=` names, if it names a well-formed one. */
export const bookmarkOfRoute = (route: AppRoute): Bookmark | null => {
  if (route._tag !== "Home" || route.search.save === undefined) return null
  return Option.getOrNull(
    Option.map(decodeToken(route.search.save), (token): Bookmark => ({
      token,
      story: storyOfRoute(route),
      ...(route.search.edited === "1" ? { edited: true as const } : {}),
    }))
  )
}

/** The plain route for a story and mode. */
export const routeFor = (story: StoryId, mode: Mode): AppRoute =>
  AppRoute.Home({
    search: {
      ...(story === "glass-ledger" ? {} : { story }),
      ...(mode === "read" ? {} : { mode }),
    },
  })
