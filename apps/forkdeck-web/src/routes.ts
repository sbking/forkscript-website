import { Route } from "@effect/ui"
import { Effect, Predicate, Schema } from "effect"

import { PuzzleIdSchema } from "#domain/puzzles"
import type { PuzzleId } from "#domain/puzzles"
import { TableModeSchema } from "#domain/table"
import type { TableMode } from "#domain/table"
import { ObjectiveSchema } from "#domain/turn"
import type { Objective } from "#domain/turn"

export const AppRoutes = Route.union({
  Table: Route.make("/", {
    search: {
      puzzle: PuzzleIdSchema.pipe(Schema.withDecodingDefaultKey(Effect.succeed("brass-warden" as const))),
      mode: TableModeSchema.pipe(Schema.withDecodingDefaultKey(Effect.succeed("expectimax" as const))),
      objective: ObjectiveSchema.pipe(Schema.withDecodingDefaultKey(Effect.succeed("exact-lethal" as const))),
    },
  }),
  NotFound: Route.make("/*"),
})

export type AppRoute = typeof AppRoutes.Type

export const TableRoutes = AppRoutes.subset(["Table"])

export type TableRoute = typeof TableRoutes.Type

export interface TableSearch {
  readonly puzzle: PuzzleId
  readonly mode: TableMode
  readonly objective: Objective
}

export const DefaultSearch: TableSearch = { puzzle: "brass-warden", mode: "expectimax", objective: "exact-lethal" }

export const searchOfRoute = (route: AppRoute): TableSearch =>
  Predicate.isTagged(route, "Table") ? route.search : DefaultSearch
