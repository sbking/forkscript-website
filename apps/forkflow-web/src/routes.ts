import { Route } from "@effect/ui"
import { Effect, Option, Schema, Predicate, SchemaTransformation } from "effect"

import { FlowModeSchema, WorkflowIdSchema } from "#domain/flow"
import type { FlowMode, WorkflowId } from "#domain/flow"
import { SealTokenSchema } from "#domain/seal-token"
import type { SealToken } from "#domain/seal-token"

const ModeParam = Schema.Literals(["run", "split", "audit", "verify"]).pipe(
  Schema.decodeTo(
    FlowModeSchema,
    SchemaTransformation.transform({
      decode: (value) => (value === "verify" ? ("audit" as const) : value),
      encode: (mode) => mode,
    })
  ),
  Schema.withDecodingDefaultKey(Effect.succeed("run" as const))
)

export const AppRoute = Route.union({
  Flow: Route.make("/", {
    search: {
      wf: WorkflowIdSchema.pipe(Schema.withDecodingDefaultKey(Effect.succeed("tax-return" as const))),
      mode: ModeParam,
      save: Schema.optional(Schema.String),
    },
  }),
  NotFound: Route.make("/*"),
})

export type LocationRoute = typeof AppRoute.Type

export interface FlowSearch {
  readonly wf: WorkflowId
  readonly mode: FlowMode
  readonly save?: string | undefined
}

export const DefaultSearch: FlowSearch = { wf: "tax-return", mode: "run" }

export const searchOfRoute = (route: LocationRoute): FlowSearch =>
  Predicate.isTagged(route, "Flow") ? route.search : DefaultSearch

const decodeToken = Schema.decodeOption(SealTokenSchema)

export const saveTokenOf = (route: LocationRoute): SealToken | null => {
  const save = Predicate.isTagged(route, "Flow") ? route.search.save : undefined

  return save === undefined ? null : Option.getOrNull(decodeToken(save))
}

export const hasMalformedSave = (route: LocationRoute): boolean =>
  Predicate.isTagged(route, "Flow") && route.search.save !== undefined && saveTokenOf(route) === null

export const sessionKeyOf = (route: LocationRoute): string =>
  Predicate.isTagged(route, "Flow") ? `${route.search.wf}|${saveTokenOf(route) ?? ""}` : ""
