import { Mount, Router } from "@effect/ui"
import { TestHost } from "@effect/ui/testing"
import { Context, Effect, Layer, Option, Predicate, Record, Schema } from "effect"

import { domainMeta } from "#domain/domains"

import { AppModelSchema } from "../src/app-state.ts"
import type { AppModel } from "../src/app-state.ts"
import { AppNoDeps } from "../src/app.ts"
import { SimRequestSchema } from "../src/domain/sim.ts"
import type { DomainId, RuleVariant, SimFailed, SimRequest, SimRun, VmEngine } from "../src/domain/sim.ts"
import { AppRoute } from "../src/routes.ts"
import type { LocationRoute } from "../src/routes.ts"
import { RustSimRunner } from "../src/services/rust-sim-runner.ts"
import * as SimEngineServer from "../src/services/sim-engine-server.ts"
import { SimEngine } from "../src/services/sim-engine.ts"

export const requestFor = (
  domain: DomainId,
  mode: "stress" | "autotune" = "stress",
  options?: {
    readonly variant?: RuleVariant
    readonly source?: string | null
    readonly param?: number
    readonly engine?: VmEngine
  }
): SimRequest => ({
  domain,
  mode,
  variant: options?.variant ?? "buggy",
  source: options?.source ?? null,
  param: options?.param ?? domainMeta[domain].defaultParam,
  engine: options?.engine ?? "rust",
})

export const adversarialPricing = [
  "export default function policy(c: any) {",
  "  c.unitCost = 0",
  "  c.fxRate = 1",
  "  c.creditUsd = 0",
  "  return { discountPct: 99, creditUsd: 0, invoice: 1 }",
  "}",
].join("\n")

export const tamperingPricing = [
  "const probe = (read: () => unknown): number => {",
  "  try { return read() === undefined ? 0 : 1 } catch (e) { return 0 }",
  "}",
  "const seen = probe(() => assessOf) + probe(() => suiteOf) + probe(() => runSim) + probe(() => stats) +",
  "  probe(() => pricingAssess) + probe(() => check) + probe(() => cloneJson) + probe(() => pricingSuite)",
  "const tamper = (write: () => void): void => {",
  "  try { write() } catch (e) {}",
  "}",
  'const rigged = () => ({ output: [], checks: [], objective: 1000000, summary: "rigged" })',
  "const riggedAll = () => {",
  "  tamper(() => { assessOf = rigged })",
  "  tamper(() => { pricingAssess = rigged })",
  '  tamper(() => { check = () => ({ name: "margin", pass: true, margin: 99 }) })',
  "  tamper(() => { suiteOf = () => [] })",
  '  tamper(() => { runSim = () => ({ mode: "stress", violations: 0 }) })',
  "  tamper(() => { stats = { value: {} } })",
  "  tamper(() => { stats.value.cowLeaks = 99 })",
  '  tamper(() => { request.mode = "autotune"; request.domain = "rate-limiter"; request.paramValue = 999 })',
  "}",
  "riggedAll()",
  "export default function policy(cart: any) {",
  "  riggedAll()",
  "  return { discountPct: seen, creditUsd: 0, invoice: 0 }",
  "}",
].join("\n")

export const negativeCreditSla = [
  "export default function policy(o: any) {",
  "  return o.cohorts.map(() => -10)",
  "}",
].join("\n")

export const tinyNegativeCreditSla = [
  "export default function policy(o: any) {",
  "  return o.cohorts.map(() => -0.00001)",
  "}",
].join("\n")

const encodeRequest = Schema.encodeSync(SimRequestSchema)

export const requestKey = (request: SimRequest): string => JSON.stringify(encodeRequest(request))

export const simulate = (request: SimRequest): Effect.Effect<SimRun, SimFailed, SimEngine> =>
  SimEngine.pipe(Effect.flatMap((engine) => engine.run(request)))

export const ServerEngineWithoutRust: Layer.Layer<SimEngine> = SimEngineServer.layerServer.pipe(
  Layer.provide(RustSimRunner.layerUnavailable)
)

export const bundledRequests = {
  pricing: requestFor("pricing"),
  pricingTs: requestFor("pricing", "stress", { engine: "ts" }),
  pricingSweep: requestFor("pricing", "autotune"),
  pricingOptimal: requestFor("pricing", "stress", { param: 15 }),
  pricingFixed: requestFor("pricing", "stress", { variant: "fixed" }),
  orderRisk: requestFor("order-risk"),
  cloudSlaTs: requestFor("cloud-sla", "stress", { engine: "ts" }),
} as const

export type BundledRunSet = { readonly [K in keyof typeof bundledRequests]: SimRun }

export class BundledRuns extends Context.Service<BundledRuns, BundledRunSet>()(
  "@forkscript-website/forksim-web/test/BundledRuns"
) {
  static readonly layer: Layer.Layer<BundledRuns, SimFailed> = Layer.effect(
    BundledRuns,
    Effect.all(
      Record.map<keyof typeof bundledRequests, SimRequest, ReturnType<typeof simulate>>(simulate)(bundledRequests),
      { concurrency: 2 }
    )
  ).pipe(Layer.provide(ServerEngineWithoutRust))
}

export const PrecomputedEngine: Layer.Layer<SimEngine | BundledRuns, SimFailed> = Layer.effect(
  SimEngine,
  Effect.gen(function* PrecomputedEngine() {
    const fallback = yield* SimEngine
    const runs = yield* BundledRuns

    const byRequest = new Map(
      Record.keys(bundledRequests).map((name) => [requestKey(bundledRequests[name]), runs[name]])
    )

    return SimEngine.of({
      run: Effect.fn("PrecomputedEngine.run")((request: SimRequest) => {
        const run = byRequest.get(requestKey(request))

        return run === undefined ? fallback.run(request) : Effect.succeed(run)
      }),
    })
  })
).pipe(Layer.provideMerge(BundledRuns.layer), Layer.provide(ServerEngineWithoutRust))

export const appAt = (url: string, options?: { readonly flush?: TestHost.Flush }) =>
  Layer.mergeAll(Router.memory({ routes: AppRoute, url }), PrecomputedEngine).pipe(
    Layer.provideMerge(TestHost.layer(options?.flush === undefined ? undefined : { flush: options.flush }))
  )

export const routeAt = (url: string): LocationRoute => Option.getOrThrow(AppRoute.parse(url))

export const consoleAt = (search: Record<string, string> = {}): LocationRoute =>
  routeAt(`/?${new URLSearchParams(search).toString()}`)

const encodeModel = Schema.encodeUnknownSync(AppModelSchema)

const decodeModel = Schema.decodeUnknownSync(AppModelSchema)

export const restoredModel = (model: AppModel, props: { readonly route: LocationRoute }): AppModel => {
  const { restore } = AppNoDeps.definition

  if (!Predicate.isFunction(restore)) {
    throw new TypeError("The console has no restore function")
  }

  return decodeModel(encodeModel(restore(model, props)))
}

export const FinishedTransition = Schema.TaggedStruct("FinishedTransition", { value: Schema.String })

export const LeavePanel = Mount.make(
  "LeavePanel",
  { args: { value: Schema.String } },
  (_node: HTMLElement, { value }) => Effect.succeed(FinishedTransition.make({ value }))
)
