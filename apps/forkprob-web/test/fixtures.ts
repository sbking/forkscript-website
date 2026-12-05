import { Mount, Router } from "@effect/ui"
import { TestHost } from "@effect/ui/testing"
import { Context, Effect, Layer, Option, Record, Schema } from "effect"

/**
 * What the monograph's tests share: real runs of the bundled models as a service the tests' Layers build, an engine
 * that answers from those runs, the Layers an entry module would provide, and route values.
 *
 * Everything here is an Effect or a Layer: a test yields the runs it needs inside its own fiber, under the Layers its
 * `it.layer` provides, so nothing starts a runtime of its own.
 */
import { type DemoId, demoInputOf, type DemoStates, initialDemoStates } from "#domain/Demos"
import { DefaultSamples, type EngineMode, type InferenceFailed, type InferenceRun, particlesFor } from "#domain/Engine"
import { InferRequest } from "#domain/Inference"

import { AppModel, AppNoDeps, SEED } from "../src/App.ts"
import { AppRoute } from "../src/routes.ts"
import { ProbEngine } from "../src/services/ProbEngine.ts"

/** The request the page makes for `demo` under `mode`, from the opening controls or others. */
export const requestFor = (
  demo: DemoId,
  mode: EngineMode,
  options?: { readonly states?: DemoStates; readonly source?: string | null }
): InferRequest => ({
  input: demoInputOf(demo, options?.states ?? initialDemoStates),
  mode,
  source: options?.source ?? null,
  samples: DefaultSamples,
  particles: particlesFor(demo),
  seed: SEED,
})

const encodeRequest = Schema.encodeSync(InferRequest)
/** One request's identity: its JSON, in the Schema's field order, whichever object it came in. */
export const requestKey = (request: InferRequest): string => JSON.stringify(encodeRequest(request))

/** Runs a request on the engine the test provides. */
export const infer = (request: InferRequest): Effect.Effect<InferenceRun, InferenceFailed, ProbEngine> =>
  Effect.flatMap(ProbEngine, (engine) => engine.run(request))

/** The pages the tests open, each with its opening controls. */
const bundledRequests = {
  wordleExact: requestFor("wordle", "exact"),
  wordleImportance: requestFor("wordle", "importance"),
  wordleSmc: requestFor("wordle", "smc"),
  sonarExact: requestFor("sonar", "exact"),
  sonarSmc: requestFor("sonar", "smc"),
  bayesExact: requestFor("bayes", "exact"),
  trueskillExact: requestFor("trueskill", "exact"),
} as const

export type BundledRunsShape = { readonly [K in keyof typeof bundledRequests]: InferenceRun }

/** The bundled models' runs the tests read, made once per Layer build on the in-process engine. */
export class BundledRuns extends Context.Service<BundledRuns, BundledRunsShape>()(
  "@forkscript-website/forkprob-web/test/BundledRuns"
) {
  static readonly layer: Layer.Layer<BundledRuns, InferenceFailed> = Layer.effect(
    BundledRuns,
    Effect.all(
      {
        wordleExact: infer(bundledRequests.wordleExact),
        wordleImportance: infer(bundledRequests.wordleImportance),
        wordleSmc: infer(bundledRequests.wordleSmc),
        sonarExact: infer(bundledRequests.sonarExact),
        sonarSmc: infer(bundledRequests.sonarSmc),
        bayesExact: infer(bundledRequests.bayesExact),
        trueskillExact: infer(bundledRequests.trueskillExact),
      },
      { concurrency: 4 }
    )
  ).pipe(Layer.provide(ProbEngine.layerInline))
}

/**
 * An engine that answers the bundled pages from their runs, by request, and runs anything else in-process.
 *
 * `ssr` and a `Play` settle once the tree is idle on the test scheduler, but the ForkScript VM yields between slices
 * on real `setImmediate` turns they don't wait for, so a live run can still be going when they settle. The real
 * server waits on its wall-clock budget instead; tests answer with the same runs, deterministically.
 */
export const PrecomputedEngine: Layer.Layer<ProbEngine | BundledRuns, InferenceFailed> = Layer.effect(
  ProbEngine,
  Effect.gen(function* () {
    const inline = yield* ProbEngine
    const runs = yield* BundledRuns
    const byRequest = new Map(
      Record.keys(bundledRequests).map((name) => [requestKey(bundledRequests[name]), runs[name]])
    )
    return ProbEngine.of({
      kind: "inline",
      run: (request) => {
        const run = byRequest.get(requestKey(request))
        return run === undefined ? inline.run(request) : Effect.succeed(run)
      },
    })
  })
).pipe(Layer.provideMerge(BundledRuns.layer), Layer.provide(ProbEngine.layerInline))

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
