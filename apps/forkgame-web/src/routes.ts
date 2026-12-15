import { Route } from "@effect/ui"
import { Option, Predicate, Schema } from "effect"

import { BuiltinLevels, findBuiltin, isBuiltin } from "#domain/level"
import type { Level } from "#domain/level"
import { decodeCustomLevel, encodeCustomLevel, SealTokenSchema } from "#domain/seal-token"
import type { SealToken } from "#domain/seal-token"

export const AppRoutes = Route.union({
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

export type AppRoute = typeof AppRoutes.Type

interface LevelSearch {
  readonly level?: string | undefined
  readonly custom?: string | undefined
}

export const levelOfSearch = (search: LevelSearch): Level =>
  Option.getOrElse(
    Option.orElse(Option.flatMap(Option.fromNullishOr(search.custom), decodeCustomLevel), () =>
      Option.fromNullishOr(search.level === undefined ? undefined : findBuiltin(search.level))
    ),
    () => BuiltinLevels[0]
  )

export const levelOfRoute = (route: AppRoute): Level =>
  AppRoutes.match(route, {
    Play: ({ search }) => levelOfSearch(search),
    Editor: ({ search }) => levelOfSearch(search),
    NotFound: () => BuiltinLevels[0],
  })

export const searchOfLevel = (level: Level): { readonly level?: string; readonly custom?: string } =>
  isBuiltin(level) ? { level: level.id } : { custom: encodeCustomLevel(level) }

export const levelKeyOf = (level: Level): string => (isBuiltin(level) ? level.id : `custom:${encodeCustomLevel(level)}`)

const decodeSaveToken = Schema.decodeOption(SealTokenSchema)

export const saveTokenOf = (route: AppRoute): SealToken | null =>
  Predicate.isTagged(route, "Play") && route.search.save !== undefined
    ? Option.getOrNull(decodeSaveToken(route.search.save))
    : null

export const sessionKeyOf = (route: AppRoute): string =>
  `${levelKeyOf(levelOfRoute(route))}|${saveTokenOf(route) ?? ""}`
