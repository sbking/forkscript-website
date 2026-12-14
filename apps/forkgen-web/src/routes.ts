import { Route } from "@effect/ui"
import { Predicate, Schema } from "effect"

import { defaultSeed, seedOfParam, sheetOfParam, tabOfParam } from "#domain/sheet"
import type { InspectorTab, SheetId } from "#domain/sheet"

export const AppRoute = Route.union({
  Studio: Route.make("/", {
    search: {
      sheet: Schema.optional(Schema.String),
      seed: Schema.optional(Schema.String),
      tab: Schema.optional(Schema.String),
    },
  }),
  NotFound: Route.make("/*"),
})

export type StudioRoute = typeof AppRoute.Type

export interface StudioView {
  readonly sheet: SheetId
  readonly seed: number
  readonly tab: InspectorTab
}

export const studioOf = (route: StudioRoute): StudioView =>
  Predicate.isTagged(route, "Studio")
    ? {
        sheet: sheetOfParam(route.search.sheet),
        seed: seedOfParam(route.search.seed),
        tab: tabOfParam(route.search.tab),
      }
    : { sheet: "dungeon", seed: defaultSeed, tab: "spec" }

interface StudioSearch {
  sheet?: string
  seed?: string
  tab?: string
}

export const studioRoute = (view: StudioView): StudioRoute => {
  const search: StudioSearch = {}

  if (view.sheet !== "dungeon") {
    search.sheet = view.sheet
  }

  if (view.seed !== defaultSeed) {
    search.seed = String(view.seed)
  }

  if (view.tab !== "spec") {
    search.tab = view.tab
  }

  return AppRoute.Studio({ search })
}
