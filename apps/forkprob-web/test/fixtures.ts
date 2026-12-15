import { Mount, Router } from "@effect/ui"
import { TestHost } from "@effect/ui/testing"
import { Predicate, Context, Effect, Layer, Option, Record, Schema } from "effect"

import { demoInputOf, initialDemoStates } from "#domain/demos"
import type { DemoId, DemoStates } from "#domain/demos"
import { DefaultSamples, particlesFor } from "#domain/engine"
import type { EngineMode, InferenceFailed, InferenceRun } from "#domain/engine"
import { InferRequestSchema } from "#domain/inference"
import type { InferRequest } from "#domain/inference"
import { ProbEngine } from "#services/prob-engine"

import { AppModelSchema, SEED } from "../src/app-state.ts"
import type { AppModel } from "../src/app-state.ts"
import { AppNoDeps } from "../src/app.ts"
import { AppRoute } from "../src/routes.ts"
import type { LocationRoute } from "../src/routes.ts"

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

const encodeRequest = Schema.encodeSync(InferRequestSchema)

export const requestKey = (request: InferRequest): string => JSON.stringify(encodeRequest(request))

export const infer = (request: InferRequest): Effect.Effect<InferenceRun, InferenceFailed, ProbEngine> =>
  ProbEngine.pipe(Effect.flatMap((engine) => engine.run(request)))

const bundledRequests = {
  wordleExact: requestFor("wordle", "exact"),
  wordleImportance: requestFor("wordle", "importance"),
  wordleSmc: requestFor("wordle", "smc"),
  sonarExact: requestFor("sonar", "exact"),
  sonarSmc: requestFor("sonar", "smc"),
  bayesExact: requestFor("bayes", "exact"),
  trueskillExact: requestFor("trueskill", "exact"),
} as const

export type BundledReports = { readonly [K in keyof typeof bundledRequests]: InferenceRun }

export class BundledRuns extends Context.Service<BundledRuns, BundledReports>()(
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

export const PrecomputedEngine: Layer.Layer<ProbEngine | BundledRuns, InferenceFailed> = Layer.effect(
  ProbEngine,
  Effect.gen(function* PrecomputedEngine() {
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

export const appAt = (url: string, options?: { readonly flush?: TestHost.Flush }) =>
  Layer.mergeAll(Router.memory({ routes: AppRoute, url }), PrecomputedEngine).pipe(
    Layer.provideMerge(TestHost.layer(options?.flush === undefined ? undefined : { flush: options.flush }))
  )

export const routeAt = (url: string): LocationRoute => Option.getOrThrow(AppRoute.parse(url))

export const labAt = (search: Record<string, string> = {}): LocationRoute =>
  routeAt(`/?${new URLSearchParams(search).toString()}`)

const encodeModel = Schema.encodeUnknownSync(AppModelSchema)

const decodeModel = Schema.decodeUnknownSync(AppModelSchema)

export const restoredModel = (model: AppModel, props: { readonly route: LocationRoute }): AppModel => {
  const { restore } = AppNoDeps.definition

  if (!Predicate.isFunction(restore)) {
    throw new TypeError("The page has no restore function")
  }

  return decodeModel(encodeModel(restore(model, props)))
}

const FinishedTransition = Schema.TaggedStruct("FinishedTransition", { value: Schema.String })

export const leftPanel = (value: string) => FinishedTransition.make({ value })

export const LeavePanel = Mount.make(
  "LeavePanel",
  { args: { value: Schema.String } },
  (_node: HTMLElement, { value }) => Effect.succeed(leftPanel(value))
)

export const required = <A>(value: A | null | undefined): A => Option.getOrThrow(Option.fromNullishOr(value))
