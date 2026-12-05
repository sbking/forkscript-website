import { Route } from "@effect/ui"
import { Effect, Schema } from "effect"

import { PuzzleId } from "#domain/Puzzles"
import { TableMode } from "#domain/Table"
import { Objective } from "#domain/Turn"

/**
 * ForkDeck's one table. Its search holds what a link should reproduce: the puzzle, the mode and the objective. Each
 * has a default, so `/` is Puzzle I's optimal line for exact lethal, and `print` leaves defaults out of the URL.
 */
export const AppRoute = Route.union({
  Table: Route.make("/", {
    search: {
      puzzle: PuzzleId.pipe(Schema.withDecodingDefaultKey(Effect.succeed("brass-warden" as const))),
      mode: TableMode.pipe(Schema.withDecodingDefaultKey(Effect.succeed("optimal" as const))),
      objective: Objective.pipe(Schema.withDecodingDefaultKey(Effect.succeed("exact-lethal" as const))),
    },
  }),
  NotFound: Route.make("/*"),
})
export type AppRoute = typeof AppRoute.Type

export const TableRoute = AppRoute.subset(["Table"])
export type TableRoute = typeof TableRoute.Type

export interface TableSearch {
  readonly puzzle: PuzzleId
  readonly mode: TableMode
  readonly objective: Objective
}

export const DefaultSearch: TableSearch = { puzzle: "brass-warden", mode: "optimal", objective: "exact-lethal" }

/** What a route puts on the table; the 404 keeps the default puzzle under its message. */
export const searchOfRoute = (route: AppRoute): TableSearch => (route._tag === "Table" ? route.search : DefaultSearch)
