import { Route } from "@effect/ui"
import { Option, Schema } from "effect"

import { BuiltinLevels, findBuiltin, isBuiltin, type Level } from "#domain/Level"
import { decodeCustomLevel, encodeCustomLevel, SealToken } from "#domain/SealToken"

/**
 * Forkgame's pages. `?level=` picks a built-in level and `?custom=` carries a custom one (base64url JSON), so a
 * link shows the same board on the server and in the browser. `?save=` wakes a sealed continuation on the server
 * too; seal links keep the token in the `#save=` hash, which never reaches a server.
 */
export const AppRoute = Route.union({
  Play: Route.make("/", {
    search: {
      level: Schema.optional(Schema.String),
      custom: Schema.optional(Schema.String),
      save: Schema.optional(Schema.String),
    },
  }),
  Editor: Route.make("/editor", {
    search: {
      level: Schema.optional(Schema.String),
      custom: Schema.optional(Schema.String),
    },
  }),
  NotFound: Route.make("/*"),
})
export type AppRoute = typeof AppRoute.Type

type LevelSearch = { readonly level?: string | undefined; readonly custom?: string | undefined }

/** The level a route shows: its custom level, else its built-in level, else the first level. */
export const levelOfSearch = (search: LevelSearch): Level =>
  Option.getOrElse(
    Option.orElse(Option.flatMap(Option.fromNullishOr(search.custom), decodeCustomLevel), () =>
      Option.fromNullishOr(search.level === undefined ? undefined : findBuiltin(search.level))
    ),
    () => BuiltinLevels[0]!
  )

export const levelOfRoute = (route: AppRoute): Level =>
  AppRoute.match(route, {
    Play: ({ search }) => levelOfSearch(search),
    Editor: ({ search }) => levelOfSearch(search),
    NotFound: () => BuiltinLevels[0]!,
  })

/** The search that names a level: its id for a built-in level, its encoding for a custom one. */
export const searchOfLevel = (level: Level): { readonly level?: string; readonly custom?: string } =>
  isBuiltin(level) ? { level: level.id } : { custom: encodeCustomLevel(level) }

/**
 * A key that changes exactly when the level changes, for re-opening sessions and re-keying children. A built-in
 * level is keyed by its id, and anything else by its content, so custom content never shares a built-in level's key.
 */
export const levelKeyOf = (level: Level): string => (isBuiltin(level) ? level.id : `custom:${encodeCustomLevel(level)}`)

const decodeSaveToken = Schema.decodeOption(SealToken)

/** The sealed turn a play route's `?save=` names, if it names a valid one. */
export const saveTokenOf = (route: AppRoute): SealToken | null =>
  route._tag === "Play" && route.search.save !== undefined ? Option.getOrNull(decodeSaveToken(route.search.save)) : null

/**
 * What a route opens in the VM: its level, and the sealed turn to wake. Two routes with the same key show the same
 * session; any other route change opens a new one.
 */
export const sessionKeyOf = (route: AppRoute): string =>
  `${levelKeyOf(levelOfRoute(route))}|${saveTokenOf(route) ?? ""}`
