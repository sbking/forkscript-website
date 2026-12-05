import { Mount, Router } from "@effect/ui"
import { TestHost } from "@effect/ui/testing"
import { Context, Effect, Layer, Option, Record, Schema } from "effect"

/**
 * What the atlas's tests share: real runs of the bundled specimens as a service the tests' Layers build, an engine
 * that answers from those runs, the Layers an entry module would provide, and route values.
 *
 * Everything here is an Effect or a Layer: a test yields the runs it needs inside its own fiber, under the Layers its
 * `it.layer` provides, so nothing starts a runtime of its own.
 */
import { DefaultMaxBranches, type ParseFailed, ParseRequest, type ParseRun, type SpecimenInput } from "#domain/Parse"
import {
  grammarVariants,
  initialStates,
  requestOf as specimenRequest,
  subjectOf,
  telescopeLexicon,
  telescopeSentence,
} from "#domain/Specimens"

import { AppModel, AppNoDeps } from "../src/App.ts"
import { AppRoute } from "../src/routes.ts"
import { ParseEngine } from "../src/services/ParseEngine.ts"

/** A request for `input` under the default branch cap. */
export const requestWith = (input: SpecimenInput, maxBranches = DefaultMaxBranches): ParseRequest => ({
  input,
  maxBranches,
})

/** The telescope sentence with `phrases` appended. */
export const telescopeWith = (...phrases: ReadonlyArray<string>): ParseRequest =>
  requestWith({
    _tag: "telescope",
    sentence: [telescopeSentence, ...phrases].join(" "),
    lexicon: telescopeLexicon,
  })

export const redosWith = (pattern: string, input: string): ParseRequest =>
  requestWith({ _tag: "redos", pattern, input })

export const grammarWith = (grammar: string, input: string): ParseRequest =>
  requestWith({ _tag: "precedence", grammar, input })

const encodeRequest = Schema.encodeSync(ParseRequest)
/** One request's identity: its JSON, in the Schema's field order, whichever object it came in. */
export const requestKey = (request: ParseRequest): string => JSON.stringify(encodeRequest(request))

/** Runs a request on the engine the test provides. */
export const parse = (request: ParseRequest): Effect.Effect<ParseRun, ParseFailed, ParseEngine> =>
  Effect.flatMap(ParseEngine, (engine) => engine.run(request))

const fixed = grammarVariants.find((variant) => variant.value === "fixed")!

/** The pages the tests open, each with its opening text, and the runs a Play reaches by clicking. */
const bundledRequests = {
  telescope: specimenRequest("telescope", initialStates),
  telescopePark: telescopeWith("in the park"),
  telescopeHat: telescopeWith("in the park", "with a hat"),
  timeflies: specimenRequest("timeflies", initialStates),
  precedence: specimenRequest("precedence", initialStates),
  precedenceFixed: grammarWith(fixed.grammar, fixed.input),
  /** Two readings, one production: they differ only in where `E + E` splits. */
  precedenceSplit: grammarWith(grammarVariants[0]!.grammar, "1 + 2 + 3"),
  redos: specimenRequest("redos", initialStates),
  redosLinear: redosWith("a+$", subjectOf(12)),
} as const

export type BundledRunsShape = { readonly [K in keyof typeof bundledRequests]: ParseRun }

/** The bundled specimens' runs the tests read, made once per Layer build on the in-process engine. */
export class BundledRuns extends Context.Service<BundledRuns, BundledRunsShape>()(
  "@forkscript-website/forkparse-web/test/BundledRuns"
) {
  static readonly layer: Layer.Layer<BundledRuns, ParseFailed> = Layer.effect(
    BundledRuns,
    Effect.all(Record.map(bundledRequests, parse), { concurrency: 4 })
  ).pipe(Layer.provide(ParseEngine.layerInline))
}

/**
 * An engine that answers the bundled pages from their runs, by request, and runs anything else in-process.
 *
 * `ssr` and a `Play` settle once the tree is idle on the test scheduler, but the ForkScript VM yields between slices
 * on real `setImmediate` turns they don't wait for, so a live run can still be going when they settle. The real
 * server waits on its wall-clock budget instead; tests answer with the same runs, deterministically.
 */
export const PrecomputedEngine: Layer.Layer<ParseEngine | BundledRuns, ParseFailed> = Layer.effect(
  ParseEngine,
  Effect.gen(function* () {
    const inline = yield* ParseEngine
    const runs = yield* BundledRuns
    const byRequest = new Map(
      Record.keys(bundledRequests).map((name) => [requestKey(bundledRequests[name]), runs[name]])
    )
    return ParseEngine.of({
      kind: "inline",
      run: (request) => {
        const run = byRequest.get(requestKey(request))
        return run === undefined ? inline.run(request) : Effect.succeed(run)
      },
    })
  })
).pipe(Layer.provideMerge(BundledRuns.layer), Layer.provide(ParseEngine.layerInline))

/** The whole app's environment at `url`, on `TestHost` with the given flush, as `entry.server.ts` and a test need. */
export const appAt = (url: string, options?: { readonly flush?: TestHost.Flush }) =>
  Layer.mergeAll(Router.memory({ routes: AppRoute, url }), PrecomputedEngine).pipe(
    Layer.provideMerge(TestHost.layer(options?.flush === undefined ? undefined : { flush: options.flush }))
  )

export const routeAt = (url: string): AppRoute => Option.getOrThrow(AppRoute.parse(url))

export const atlasAt = (search: Record<string, string> = {}): AppRoute =>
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

/** The n-th Catalan number. */
export const catalan = (n: number): number => {
  let c = 1
  for (let i = 0; i < n; i++) c = (c * 2 * (2 * i + 1)) / (i + 2)
  return Math.round(c)
}
