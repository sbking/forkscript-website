import { Route } from "@effect/ui"
import { Schema } from "effect"

import { defaultSeed, type InspectorTab, seedOfParam, type SheetId, sheetOfParam, tabOfParam } from "#domain/Sheet"

/**
 * Forkgen's one page. Its search holds what a link should reproduce: the sheet, the seed, and the inspector's tab.
 * Each field is optional and read leniently, so `/` is the dungeon at the default seed on the spec tab, and an
 * unknown value falls back to its default instead of a 404.
 */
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
export type AppRoute = typeof AppRoute.Type

/** What a route shows. */
export interface StudioView {
  readonly sheet: SheetId
  readonly seed: number
  readonly tab: InspectorTab
}

export const studioOf = (route: AppRoute): StudioView =>
  route._tag === "Studio"
    ? {
        sheet: sheetOfParam(route.search.sheet),
        seed: seedOfParam(route.search.seed),
        tab: tabOfParam(route.search.tab),
      }
    : { sheet: "dungeon", seed: defaultSeed, tab: "spec" }

/** The studio route for a view, leaving defaults out of the URL. */
export const studioRoute = (view: StudioView): AppRoute =>
  AppRoute.Studio({
    search: {
      ...(view.sheet === "dungeon" ? {} : { sheet: view.sheet }),
      ...(view.seed === defaultSeed ? {} : { seed: String(view.seed) }),
      ...(view.tab === "spec" ? {} : { tab: view.tab }),
    },
  })
