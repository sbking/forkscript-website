import { Mount, Router } from "@effect/ui"
import { TestHost } from "@effect/ui/testing"
import { Context, Effect, Layer, Option, pipe, Predicate, Record, Schema } from "effect"

import { DefaultMaxBranches, ParseRequestSchema, specimenInputs } from "#domain/parse"
import type { ParseFailed, ParseRequest, ParseRun, SpecimenInput } from "#domain/parse"
import {
  grammarVariants,
  initialStates,
  requestOf as specimenRequest,
  subjectOf,
  telescopeLexicon,
  telescopeSentence,
} from "#domain/specimens"

import { AppModelSchema } from "../src/app-state.ts"
import type { AppModel } from "../src/app-state.ts"
import { AppNoDeps } from "../src/app.ts"
import { AppRoute } from "../src/routes.ts"
import type { LocationRoute } from "../src/routes.ts"
import { ParseEngine } from "../src/services/parse-engine.ts"

export const present = <A>(value: A | null | undefined): A => Option.getOrThrow(Option.fromNullishOr(value))

export const requestWith = (input: SpecimenInput, maxBranches = DefaultMaxBranches): ParseRequest => ({
  input,
  maxBranches,
})

export const telescopeWith = (...phrases: readonly string[]): ParseRequest =>
  requestWith(
    specimenInputs.telescope.make({
      sentence: [telescopeSentence, ...phrases].join(" "),
      lexicon: telescopeLexicon,
    })
  )

export const redosWith = (pattern: string, input: string): ParseRequest =>
  requestWith(specimenInputs.redos.make({ pattern, input }))

export const grammarWith = (grammar: string, input: string): ParseRequest =>
  requestWith(specimenInputs.precedence.make({ grammar, input }))

const encodeRequest = Schema.encodeSync(ParseRequestSchema)

export const requestKey = (request: ParseRequest): string => JSON.stringify(encodeRequest(request))

export const parse = (request: ParseRequest): Effect.Effect<ParseRun, ParseFailed, ParseEngine> =>
  ParseEngine.pipe(Effect.flatMap((engine) => engine.run(request)))

const fixed = present(grammarVariants.find((variant) => variant.value === "fixed"))

const bundledRequests = {
  telescope: specimenRequest("telescope", initialStates),
  telescopePark: telescopeWith("in the park"),
  telescopeHat: telescopeWith("in the park", "with a hat"),
  timeflies: specimenRequest("timeflies", initialStates),
  precedence: specimenRequest("precedence", initialStates),
  precedenceFixed: grammarWith(fixed.grammar, fixed.input),
  precedenceSplit: grammarWith(present(grammarVariants[0]).grammar, "1 + 2 + 3"),
  redos: specimenRequest("redos", initialStates),
  redosLinear: redosWith("a+$", subjectOf(12)),
} as const

export type BundledReports = { readonly [K in keyof typeof bundledRequests]: ParseRun }

export class BundledRuns extends Context.Service<BundledRuns, BundledReports>()(
  "@forkscript-website/forkparse-web/test/BundledRuns"
) {
  static readonly layer: Layer.Layer<BundledRuns, ParseFailed> = Layer.effect(
    BundledRuns,
    Effect.all(pipe(bundledRequests, Record.map(parse)), { concurrency: 4 })
  ).pipe(Layer.provide(ParseEngine.layerInline))
}

export const PrecomputedEngine: Layer.Layer<ParseEngine | BundledRuns, ParseFailed> = Layer.effect(
  ParseEngine,
  Effect.gen(function* PrecomputedEngine() {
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

export const appAt = (url: string, options?: { readonly flush?: TestHost.Flush }) =>
  Layer.mergeAll(Router.memory({ routes: AppRoute, url }), PrecomputedEngine).pipe(
    Layer.provideMerge(TestHost.layer(options?.flush === undefined ? undefined : { flush: options.flush }))
  )

export const routeAt = (url: string): LocationRoute => Option.getOrThrow(AppRoute.parse(url))

export const atlasAt = (search: Record<string, string> = {}): LocationRoute =>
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

export const catalan = (n: number): number => {
  let c = 1

  for (let i = 0; i < n; i += 1) {
    c = (c * 2 * (2 * i + 1)) / (i + 2)
  }

  return Math.round(c)
}
