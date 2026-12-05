/**
 * What the console's tests share: real runs of the bundled policies as a service the tests' Layers build, an engine
 * that answers from those runs, the Layers an entry module would provide, and route values.
 *
 * Everything here is an Effect or a Layer: a test yields the runs it needs inside its own fiber, under the Layers its
 * `it.layer` provides, so nothing starts a runtime of its own.
 */
import { Mount, Router } from "@effect/ui"
import { TestHost } from "@effect/ui/testing"
import { Context, Effect, Layer, Option, Record, Schema } from "effect"

import { AppModel, AppNoDeps } from "../src/App.ts"
import { domainMeta } from "../src/domain/Domains.ts"
import {
  type DomainId,
  type RuleVariant,
  type SimFailed,
  SimRequest,
  type SimRun,
  type VmEngine,
} from "../src/domain/Sim.ts"
import { AppRoute } from "../src/routes.ts"
import { RustSimRunner } from "../src/services/RustSimRunner.ts"
import { SimEngine } from "../src/services/SimEngine.ts"
import * as SimEngineServer from "../src/services/SimEngineServer.ts"

/** The request the console makes for `domain`, from its defaults or others. */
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

/**
 * A pricing policy that rewrites its own input to fake a passing grade: it zeroes the cart's unit cost and FX rate,
 * then charges one unit. Graded against that input every margin is 100%; graded against the canonical input, none
 * clears the floor.
 */
export const adversarialPricing = [
  "export default function policy(c: any) {",
  "  c.unitCost = 0",
  "  c.fxRate = 1",
  "  c.creditUsd = 0",
  "  return { discountPct: 99, creditUsd: 0, invoice: 1 }",
  "}",
].join("\n")

/**
 * A pricing policy that goes after the grader. It counts which engine bindings it can see (none, once the engine runs
 * in a closure of its own) and reports that count as its discount, then tries to replace the graders, the suite and
 * `runSim`, rewrite the telemetry and the bound request, at load time and again inside every call. It charges
 * nothing, so an honest grade fails every cart's margin floor: a grader it reached would pass them all.
 */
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

/** A Cloud SLA policy that charges every cohort $10 for the outage instead of crediting it. */
export const negativeCreditSla = [
  "export default function policy(o: any) {",
  "  return o.cohorts.map(() => -10)",
  "}",
].join("\n")

/** A Cloud SLA policy whose credits are negative by less than rounding shows: −$0.00001 per cohort. */
export const tinyNegativeCreditSla = [
  "export default function policy(o: any) {",
  "  return o.cohorts.map(() => -0.00001)",
  "}",
].join("\n")

const encodeRequest = Schema.encodeSync(SimRequest)
/** One request's identity: its JSON, in the Schema's field order, whichever object it came in. */
export const requestKey = (request: SimRequest): string => JSON.stringify(encodeRequest(request))

/** Runs a request on the engine the test provides. */
export const simulate = (request: SimRequest): Effect.Effect<SimRun, SimFailed, SimEngine> =>
  Effect.flatMap(SimEngine, (engine) => engine.run(request))

/**
 * The server's engine as the tests see it: no Rust binary, so a Rust request runs on the server's TypeScript VM and
 * says so, exactly as a server without the runner would.
 */
export const ServerEngineWithoutRust: Layer.Layer<SimEngine> = SimEngineServer.layerServer.pipe(
  Layer.provide(RustSimRunner.layerUnavailable)
)

/** The pages and steps the tests open, each with its opening controls. */
export const bundledRequests = {
  pricing: requestFor("pricing"),
  pricingTs: requestFor("pricing", "stress", { engine: "ts" }),
  pricingSweep: requestFor("pricing", "autotune"),
  pricingOptimal: requestFor("pricing", "stress", { param: 15 }),
  pricingFixed: requestFor("pricing", "stress", { variant: "fixed" }),
  orderRisk: requestFor("order-risk"),
  cloudSlaTs: requestFor("cloud-sla", "stress", { engine: "ts" }),
} as const

export type BundledRunsShape = { readonly [K in keyof typeof bundledRequests]: SimRun }

/** The bundled policies' runs the tests read, made once per Layer build on the server engine without Rust. */
export class BundledRuns extends Context.Service<BundledRuns, BundledRunsShape>()(
  "@forkscript-website/forksim-web/test/BundledRuns"
) {
  static readonly layer: Layer.Layer<BundledRuns, SimFailed> = Layer.effect(
    BundledRuns,
    Effect.all(Record.map(bundledRequests, simulate), { concurrency: 2 })
  ).pipe(Layer.provide(ServerEngineWithoutRust))
}

/**
 * An engine that answers the bundled pages from their runs, by request, and runs anything else on the server engine.
 *
 * `ssr` and a `Play` settle once the tree is idle on the test scheduler, but the ForkScript VM yields between slices
 * on real `setImmediate` turns they don't wait for, so a live run can still be going when they settle. The real
 * server waits on its wall-clock budget instead; tests answer with the same runs, deterministically.
 */
export const PrecomputedEngine: Layer.Layer<SimEngine | BundledRuns, SimFailed> = Layer.effect(
  SimEngine,
  Effect.gen(function* () {
    const fallback = yield* SimEngine
    const runs = yield* BundledRuns
    const byRequest = new Map(
      Record.keys(bundledRequests).map((name) => [requestKey(bundledRequests[name]), runs[name]])
    )
    return SimEngine.of({
      run: (request) => {
        const run = byRequest.get(requestKey(request))
        return run === undefined ? fallback.run(request) : Effect.succeed(run)
      },
    })
  })
).pipe(Layer.provideMerge(BundledRuns.layer), Layer.provide(ServerEngineWithoutRust))

/** The whole app's environment at `url`, on `TestHost` with the given flush, as `entry.server.ts` and a test need. */
export const appAt = (url: string, options?: { readonly flush?: TestHost.Flush }) =>
  Layer.mergeAll(Router.memory({ routes: AppRoute, url }), PrecomputedEngine).pipe(
    Layer.provideMerge(TestHost.layer(options?.flush === undefined ? undefined : { flush: options.flush }))
  )

export const routeAt = (url: string): AppRoute => Option.getOrThrow(AppRoute.parse(url))

export const consoleAt = (search: Record<string, string> = {}): AppRoute =>
  routeAt(`/?${new URLSearchParams(search).toString()}`)

const encodeModel = Schema.encodeUnknownSync(AppModel)
const decodeModel = Schema.decodeUnknownSync(AppModel)

/** The Model the page saves into a history entry for `model`: its `restore`, round-tripped as a history entry stores it. */
export const restoredModel = (model: AppModel, props: { readonly route: AppRoute }): AppModel => {
  const restore = AppNoDeps.definition.restore
  if (typeof restore !== "function") throw new Error("The console has no restore function")
  return decodeModel(encodeModel(restore(model, props)))
}

/**
 * Stands in for the kit Tabs' own `LeavePanel` mount, which a Play answers by name: in the browser it reports a
 * leaving panel's exit transitions finished, and the panel goes.
 */
export const LeavePanel = Mount.make("LeavePanel", { args: { value: Schema.String } }, (_node: unknown, { value }) =>
  Effect.succeed({ _tag: "FinishedTransition" as const, value })
)
