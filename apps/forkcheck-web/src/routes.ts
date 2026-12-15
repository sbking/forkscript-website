import { Route } from "@effect/ui"
import { Effect, Predicate, Schema, SchemaTransformation } from "effect"

import { defaultScenario, ScenarioId, Tab, TreeMode, Variant } from "#domain/studio-state"

const flag = Schema.Literals(["true", "false"]).pipe(
  Schema.decodeTo(
    Schema.Boolean,
    SchemaTransformation.transform({
      decode: (value) => value === "true",
      encode: (value) => (value ? ("true" as const) : ("false" as const)),
    })
  ),
  Schema.withDecodingDefaultKey(Effect.succeed("false" as const))
)

export const AppRoute = Route.union({
  Studio: Route.make("/", {
    search: {
      model: ScenarioId.pipe(Schema.withDecodingDefaultKey(Effect.succeed<string>(defaultScenario.meta.id))),
      variant: Variant.pipe(Schema.withDecodingDefaultKey(Effect.succeed("buggy" as const))),
      tab: Tab.pipe(Schema.withDecodingDefaultKey(Effect.succeed("swimlane" as const))),
      treeMode: TreeMode.pipe(Schema.withDecodingDefaultKey(Effect.succeed("tree" as const))),
      findAll: flag,
      code: flag,
    },
  }),
  NotFound: Route.make("/*"),
})

export type StudioRoute = typeof AppRoute.Type

const studio = AppRoute.subset(["Studio"])

export type StudioSearch = (typeof studio.Type)["search"]

const defaults: StudioSearch = {
  model: defaultScenario.meta.id,
  variant: "buggy",
  tab: "swimlane",
  treeMode: "tree",
  findAll: false,
  code: false,
}

export const searchOf = (route: StudioRoute): StudioSearch =>
  Predicate.isTagged(route, "Studio") ? route.search : defaults
