import { Router } from "@effect/ui"
import { TestHost } from "@effect/ui/testing"
import { Context, Effect, Layer, Option, Predicate, Record, pipe, Schema } from "effect"

import type { RaceFailed, RaceRequest, RaceRun } from "#domain/race"
import { RaceRequestSchema } from "#domain/race"
import type { ScenarioId, Variant } from "#domain/scenario-catalog"

import { AppModelSchema } from "../src/app-state.ts"
import type { AppModel } from "../src/app-state.ts"
import { AppNoDeps } from "../src/app.ts"
import type { RaceRoute } from "../src/routes.ts"
import { AppRoute } from "../src/routes.ts"
import { RaceEngine } from "../src/services/race-engine.ts"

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

const encodeRequest = Schema.encodeSync(RaceRequestSchema)

export const requestKey = (request: RaceRequest): string => JSON.stringify(encodeRequest(request))

export const race = (request: RaceRequest): Effect.Effect<RaceRun, RaceFailed, RaceEngine> =>
  RaceEngine.pipe(Effect.flatMap((engine) => engine.run(request)))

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

export type BundledReports = { readonly [K in keyof typeof bundledRequests]: RaceRun }

export class BundledRaces extends Context.Service<BundledRaces, BundledReports>()(
  "@forkscript-website/forkrace-web/test/BundledRaces"
) {
  static readonly layer: Layer.Layer<BundledRaces, RaceFailed> = Layer.effect(
    BundledRaces,
    Effect.all(pipe(bundledRequests, Record.map(race)), { concurrency: 4 })
  ).pipe(Layer.provide(RaceEngine.layerInline))
}

export const PrecomputedEngine: Layer.Layer<RaceEngine | BundledRaces, RaceFailed> = Layer.effect(
  RaceEngine,
  Effect.gen(function* precompute() {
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

export const routerAt = (url: string, options?: { readonly flush?: TestHost.Flush }) =>
  Router.memory({ routes: AppRoute, url }).pipe(
    Layer.provideMerge(TestHost.layer(options?.flush === undefined ? undefined : { flush: options.flush }))
  )

export const appAt = (url: string, options?: { readonly flush?: TestHost.Flush }) =>
  Layer.mergeAll(routerAt(url, options), PrecomputedEngine)

export const routeAt = (url: string): RaceRoute => Option.getOrThrow(AppRoute.parse(url))

export const labAt = (search: Record<string, string> = {}): RaceRoute =>
  routeAt(`/?${new URLSearchParams(search).toString()}`)

const encodeModel = Schema.encodeUnknownSync(AppModelSchema)

const decodeModel = Schema.decodeSync(AppModelSchema)

export const restoredModel = (model: AppModel, props: { readonly route: RaceRoute }): AppModel => {
  const { restore } = AppNoDeps.definition

  if (!Predicate.isFunction(restore)) {
    throw new TypeError("The page has no restore function")
  }

  return decodeModel(encodeModel(restore(model, props)))
}

export const required = <A>(value: A | null | undefined): A => Option.getOrThrow(Option.fromNullishOr(value))
