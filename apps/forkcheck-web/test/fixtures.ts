import { Router } from "@effect/ui"
import { Story, TestHost } from "@effect/ui/testing"
import { findScenario, scenarios } from "@forkscript-website/forkcheck-core"
import { Context, Effect, Layer, Option, Schema, type Scope } from "effect"
import { AsyncResult } from "effect/reactivity"

/**
 * What the studio's tests share: real checks of the bundled models as a service the tests' Layers build, a checker
 * that answers from those runs, the platform Layers an entry module would provide, and route values.
 *
 * Everything here is an Effect or a Layer: a test yields the runs it needs inside its own fiber, under the Layers
 * its `it.layer` provides, so nothing starts a runtime of its own.
 */
import { ForkcheckWebMcp } from "#components/forkcheck-webmcp"
import {
  bundledSource,
  type CheckFailed,
  defaultSearchOptions,
  fingerprintOf,
  type SearchOptions,
  type StudioRun,
  type Variant,
} from "#domain/StudioState"

import { AppModel, AppNoDeps, webMcpStateAt } from "../src/App.ts"
import { AppRoute } from "../src/routes.ts"
import { CheckerClient } from "../src/services/CheckerClient.ts"
import { Clipboard } from "../src/services/Clipboard.ts"
import { Preferences } from "../src/services/Preferences.ts"

export const firstScenario = scenarios[0]!
export const secondScenario = scenarios[1]!
/** The cache race: two actors, ten interleavings, two of them failing, and a reader holding `loaded` across a yield. */
export const cacheScenario = Option.getOrThrow(findScenario("cache-stampede"))

/** The default budget with Find All on. */
export const findAllOptions: SearchOptions = { ...defaultSearchOptions, findAll: true }

/** Checks a source with the default budget, or another. */
export const checkSource = (
  source: string,
  options: SearchOptions = defaultSearchOptions
): Effect.Effect<StudioRun, CheckFailed, CheckerClient> =>
  Effect.flatMap(CheckerClient, (checker) => checker.checkSource(source, options))

/** Checks a scenario's bundled source with the default budget, or another. */
export const checkBundled = (
  model: string,
  variant: Variant,
  options: SearchOptions = defaultSearchOptions
): Effect.Effect<StudioRun, CheckFailed, CheckerClient> => checkSource(bundledSource(model, variant), options)

/** The bundled checks the tests read, made once per Layer build with the in-process checker. */
export class BundledRuns extends Context.Service<
  BundledRuns,
  {
    readonly firstBuggy: StudioRun
    readonly firstFixed: StudioRun
    readonly secondBuggy: StudioRun
    readonly cacheBuggy: StudioRun
    /** The cache race checked with Find All: every failing path. */
    readonly cacheFindAll: StudioRun
  }
>()("@forkscript-website/forkcheck-web/test/BundledRuns") {
  static readonly layer: Layer.Layer<BundledRuns, CheckFailed> = Layer.effect(
    BundledRuns,
    Effect.all(
      {
        firstBuggy: checkBundled(firstScenario.meta.id, "buggy"),
        firstFixed: checkBundled(firstScenario.meta.id, "fixed"),
        secondBuggy: checkBundled(secondScenario.meta.id, "buggy"),
        cacheBuggy: checkBundled(cacheScenario.meta.id, "buggy"),
        cacheFindAll: checkBundled(cacheScenario.meta.id, "buggy", findAllOptions),
      },
      { concurrency: "unbounded" }
    )
  ).pipe(Layer.provide(CheckerClient.layerInline))
}

/**
 * A checker that answers from the bundled runs, by fingerprint, and checks anything else in-process.
 *
 * `ssr` and a `Play` settle once the tree is idle on the test scheduler, but the ForkScript VM yields between slices
 * on real `setImmediate` turns they don't wait for, so a live check can still be running when they settle. The real
 * server waits on its wall-clock budget instead; tests answer with the same runs, deterministically.
 */
export const PrecheckedChecker: Layer.Layer<CheckerClient | BundledRuns, CheckFailed> = Layer.effect(
  CheckerClient,
  Effect.gen(function* () {
    const inline = yield* CheckerClient
    const runs = yield* BundledRuns
    const byFingerprint = new Map(
      [runs.firstBuggy, runs.firstFixed, runs.secondBuggy, runs.cacheBuggy, runs.cacheFindAll].map((run) => [
        run.fingerprint,
        run,
      ])
    )
    return CheckerClient.of({
      ...inline,
      checkSource: (source, options) => {
        const run = byFingerprint.get(fingerprintOf(source, options))
        return run === undefined ? inline.checkSource(source, options) : Effect.succeed(run)
      },
    })
  })
).pipe(Layer.provideMerge(BundledRuns.layer), Layer.provide(CheckerClient.layerInline))

/** What an entry module provides besides the Router: the checker, and in-memory clipboard and preferences. */
export const PlatformTest = Layer.mergeAll(PrecheckedChecker, Clipboard.layerMemory, Preferences.layerMemory())

/** The whole app's environment at `url`, on `TestHost` with the given flush, as `entry.server.ts` and a test need. */
export const appAt = (url: string, options?: { readonly flush?: TestHost.Flush }) =>
  Layer.mergeAll(Router.memory({ routes: AppRoute, url }), PlatformTest).pipe(
    Layer.provideMerge(TestHost.layer(options?.flush === undefined ? undefined : { flush: options.flush }))
  )

export const webMcpMountAt = (route: AppRoute, initial?: StudioRun) =>
  ForkcheckWebMcp({
    state: webMcpStateAt(Story.start(AppNoDeps, { route }).model, {
      initial: initial === undefined ? AsyncResult.initial() : AsyncResult.success(initial),
    }),
  })

export const routeAt = (url: string): AppRoute => Option.getOrThrow(AppRoute.parse(url))

export const studioAt = (search: Record<string, string> = {}): AppRoute =>
  routeAt(`/?${new URLSearchParams(search).toString()}`)

const encodeModel = Schema.encodeUnknownSync(AppModel)
const decodeModel = Schema.decodeUnknownSync(AppModel)

/**
 * The Model the studio saves into a history entry for `model`: its `restore`, round-tripped through the Model Schema
 * as a history entry stores it.
 */
export const restoredModel = (model: AppModel, props: { readonly route: AppRoute }): AppModel => {
  const restore = AppNoDeps.definition.restore
  if (typeof restore !== "function") throw new Error("The studio has no restore function")
  return decodeModel(encodeModel(restore(model, props)))
}

/**
 * Parses pages with spec `<select>` selectedness for as long as the scope is open. happy-dom 21.0.4 parses a select
 * whose third or later option carries `selected` as if its second option were selected, so a hydrating page that
 * shows any scenario after the second reads as a selection the user changed before hydration. Chromium follows the
 * spec; this puts each parsed select back on its last `selected` option, as the spec does, before the client adopts it.
 */
export const specSelectParsing: Effect.Effect<void, never, Scope.Scope> = Effect.acquireRelease(
  Effect.sync(() => {
    const original = globalThis.DOMParser
    class SpecSelectParser extends original {
      override parseFromString(source: string, type: DOMParserSupportedType): Document {
        const parsed = super.parseFromString(source, type)
        for (const select of parsed.querySelectorAll("select")) {
          if (select.multiple) continue
          const options = Array.from(select.options)
          const marked = options.map((option) => option.hasAttribute("selected")).lastIndexOf(true)
          if (marked !== -1) select.selectedIndex = marked
        }
        return parsed
      }
    }
    globalThis.DOMParser = SpecSelectParser
    return original
  }),
  (original) =>
    Effect.sync(() => {
      globalThis.DOMParser = original
    })
)
