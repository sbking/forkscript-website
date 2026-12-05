import { Route } from "@effect/ui"
import { Effect, Option, Schema } from "effect"

import { FlowMode, WorkflowId } from "#domain/Flow"
import { SealToken } from "#domain/SealToken"

/**
 * ForkFlow's one page. Its search holds what a link should reproduce: the workflow, the mode, and optionally a
 * `?save=` sealed continuation the server wakes for its preview. `print` leaves the defaults out of the URL, so `/`
 * is the Tax Return's Ledger Run.
 */
export const AppRoute = Route.union({
  Flow: Route.make("/", {
    search: {
      wf: WorkflowId.pipe(Schema.withDecodingDefaultKey(Effect.succeed("tax-return" as const))),
      mode: FlowMode.pipe(Schema.withDecodingDefaultKey(Effect.succeed("run" as const))),
      save: Schema.optional(Schema.String),
    },
  }),
  NotFound: Route.make("/*"),
})
export type AppRoute = typeof AppRoute.Type

export interface FlowSearch {
  readonly wf: WorkflowId
  readonly mode: FlowMode
  readonly save?: string | undefined
}

export const DefaultSearch: FlowSearch = { wf: "tax-return", mode: "run" }

/** What a route shows; the 404 keeps the default workflow under its message. */
export const searchOfRoute = (route: AppRoute): FlowSearch => (route._tag === "Flow" ? route.search : DefaultSearch)

const decodeToken = Schema.decodeOption(SealToken)

/** The sealed continuation a route's `?save=` names, when it names a valid one. */
export const saveTokenOf = (route: AppRoute): SealToken | null => {
  const save = route._tag === "Flow" ? route.search.save : undefined
  return save === undefined ? null : Option.getOrNull(decodeToken(save))
}

/**
 * Whether a route carries a `?save=` that doesn't decode as a sealed continuation: the page says it couldn't restore it
 * and opens the workflow fresh. Nothing in it ever reaches a VM.
 */
export const hasMalformedSave = (route: AppRoute): boolean =>
  route._tag === "Flow" && route.search.save !== undefined && saveTokenOf(route) === null

/** What a route opens in the VM: two routes with the same key share a session. */
export const sessionKeyOf = (route: AppRoute): string =>
  route._tag === "Flow" ? `${route.search.wf}|${saveTokenOf(route) ?? ""}` : ""
