import { Route } from "@effect/ui"
import { Effect, Schema, SchemaTransformation } from "effect"

import { defaultScenario, ScenarioId, Tab, TreeMode, Variant } from "#domain/StudioState"

/** A yes/no search field, `true` or `false` in the URL. */
export const BooleanParam = Schema.Literals(["true", "false"]).pipe(
  Schema.decodeTo(
    Schema.Boolean,
    SchemaTransformation.transform({
      decode: (value) => value === "true",
      encode: (value) => (value ? ("true" as const) : ("false" as const)),
    })
  )
)

/**
 * The studio's one page. Its search holds what a link should reproduce: the scenario, the variant, the result tab,
 * the decision tree's mode and whether the search finds every counterexample. Each field has a default and decodes
 * leniently, so `/` is the first scenario's buggy variant on the decision tree, and an unknown value falls back to its
 * default. `print` leaves defaults out of the URL.
 */
export const AppRoute = Route.union({
  Studio: Route.make("/", {
    search: {
      model: ScenarioId.pipe(Schema.withDecodingDefaultKey(Effect.succeed<string>(defaultScenario.meta.id))),
      variant: Variant.pipe(Schema.withDecodingDefaultKey(Effect.succeed("buggy" as const))),
      tab: Tab.pipe(Schema.withDecodingDefaultKey(Effect.succeed("tree" as const))),
      treeMode: TreeMode.pipe(Schema.withDecodingDefaultKey(Effect.succeed("tree" as const))),
      findAll: BooleanParam.pipe(Schema.withDecodingDefaultKey(Effect.succeed("false" as const))),
    },
  }),
  NotFound: Route.make("/*"),
})
export type AppRoute = typeof AppRoute.Type

/** The studio route alone, for code that patches its search. */
export const StudioRoute = AppRoute.subset(["Studio"])
export type StudioRoute = typeof StudioRoute.Type
