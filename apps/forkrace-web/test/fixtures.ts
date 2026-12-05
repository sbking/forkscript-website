import { Mount, Router } from "@effect/ui"
import { TestHost } from "@effect/ui/testing"
import { Context, Effect, Layer, Option, Record, Schema } from "effect"

/**
 * What the console's tests share: real explorations of the eight bundled PRs as a service the tests' Layers build,
 * an engine that answers from those explorations, the Layers an entry module would provide, and route values.
 *
 * Everything here is an Effect or a Layer: a test yields the races it needs inside its own fiber, under the Layers
 * its `it.layer` provides, so nothing starts a runtime of its own.
 */
import type { RaceFailed, RaceRun } from "#domain/Race"
import { RaceRequest } from "#domain/Race"
import type { ScenarioId, Variant } from "#domain/Scenarios"

import { AppModel, AppNoDeps } from "../src/App.ts"
import { AppRoute } from "../src/routes.ts"
import { RaceEngine } from "../src/services/RaceEngine.ts"

/** The request the page makes for one tape's PR, as written or edited, on its `attempt`th run (0 as written). */
export const requestFor = (
  scenario: ScenarioId,
  variant: Variant,
  source: string | null = null,
  attempt = 0
): RaceRequest => ({
  scenario,
  variant,
  source,
  attempt,
})

const encodeRequest = Schema.encodeSync(RaceRequest)
/** One request's identity: its JSON, in the Schema's field order, whichever object it came in. */
export const requestKey = (request: RaceRequest): string => JSON.stringify(encodeRequest(request))

/** Explores a request on the engine the test provides. */
export const race = (request: RaceRequest): Effect.Effect<RaceRun, RaceFailed, RaceEngine> =>
  Effect.flatMap(RaceEngine, (engine) => engine.run(request))

const bundledRequests = {
  checkoutBuggy: requestFor("checkout", "buggy"),
  checkoutFixed: requestFor("checkout", "fixed"),
  searchBuggy: requestFor("search", "buggy"),
  searchFixed: requestFor("search", "fixed"),
  cartBuggy: requestFor("cart", "buggy"),
  cartFixed: requestFor("cart", "fixed"),
  authBuggy: requestFor("auth", "buggy"),
  authFixed: requestFor("auth", "fixed"),
} as const

export type BundledRacesShape = { readonly [K in keyof typeof bundledRequests]: RaceRun }

/** The eight bundled PRs' explorations, made once per Layer build on the in-process engine. */
export class BundledRaces extends Context.Service<BundledRaces, BundledRacesShape>()(
  "@forkscript-website/forkrace-web/test/BundledRaces"
) {
  static readonly layer: Layer.Layer<BundledRaces, RaceFailed> = Layer.effect(
    BundledRaces,
    Effect.all(
      Record.map(bundledRequests, (request) => race(request)),
      { concurrency: 4 }
    )
  ).pipe(Layer.provide(RaceEngine.layerInline))
}

/**
 * An engine that answers the bundled PRs from their explorations, by request, and explores anything else
 * in-process.
 *
 * `ssr` and a `Play` settle once the tree is idle on the test scheduler, but the ForkScript VM yields between slices
 * on real `setImmediate` turns they don't wait for, so a live race can still be going when they settle. The real
 * server waits on its wall-clock budget instead; tests answer with the same explorations, deterministically.
 */
export const PrecomputedEngine: Layer.Layer<RaceEngine | BundledRaces, RaceFailed> = Layer.effect(
  RaceEngine,
  Effect.gen(function* () {
    const inline = yield* RaceEngine
    const races = yield* BundledRaces
    const byRequest = new Map(
      Record.keys(bundledRequests).map((name) => [requestKey(bundledRequests[name]), races[name]])
    )
    return RaceEngine.of({
      kind: "inline",
      run: (request) => {
        const run = byRequest.get(requestKey(request))
        return run === undefined ? inline.run(request) : Effect.succeed(run)
      },
    })
  })
).pipe(Layer.provideMerge(BundledRaces.layer), Layer.provide(RaceEngine.layerInline))

/** The whole app's environment at `url`, on `TestHost` with the given flush, as `entry.server.ts` and a test need. */
export const appAt = (url: string, options?: { readonly flush?: TestHost.Flush }) =>
  Layer.mergeAll(Router.memory({ routes: AppRoute, url }), PrecomputedEngine).pipe(
    Layer.provideMerge(TestHost.layer(options?.flush === undefined ? undefined : { flush: options.flush }))
  )

export const routeAt = (url: string): AppRoute => Option.getOrThrow(AppRoute.parse(url))

export const labAt = (search: Record<string, string> = {}): AppRoute =>
  routeAt(`/?${new URLSearchParams(search).toString()}`)

const encodeModel = Schema.encodeUnknownSync(AppModel)
const decodeModel = Schema.decodeUnknownSync(AppModel)

/** The Model the page saves into a history entry for `model`: its `restore`, round-tripped as a history entry stores it. */
export const restoredModel = (model: AppModel, props: { readonly route: AppRoute }): AppModel => {
  const restore = AppNoDeps.definition.restore
  if (typeof restore !== "function") throw new Error("The page has no restore function")
  return decodeModel(encodeModel(restore(model, props)))
}

/**
 * Stands in for the kit Tabs' own `LeavePanel` mount, which a Play answers by name: in the browser it reports a
 * leaving panel's exit transitions finished, and the panel goes.
 */
export const LeavePanel = Mount.make("LeavePanel", { args: { value: Schema.String } }, (_node: unknown, { value }) =>
  Effect.succeed({ _tag: "FinishedTransition" as const, value })
)
