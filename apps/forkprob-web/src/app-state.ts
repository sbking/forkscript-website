import { UiStruct } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Cause, Option, Predicate, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"

import { bayesInput, demoInputOf, DemoStatesSchema, initialDemoStates } from "#domain/demos"
import type { DemoId } from "#domain/demos"
import { DefaultSamples, particlesFor } from "#domain/engine"
import type { EngineMode, InferenceRun, InferenceFailed } from "#domain/engine"
import type { InferRequest } from "#domain/inference"
import { hiddenAnswer } from "#domain/wordle"
import { Inference } from "#queries/inference"

import { AppMessage, ExplainTopicSchema } from "./app-message.ts"
import { AppRoute } from "./routes.ts"
import type { LocationRoute, Plate } from "./routes.ts"

export const SEED = 20_261_130

export const AppPropsSchema = Schema.Struct({ route: AppRoute })

export type AppProps = typeof AppPropsSchema.Type

export const EditedSourcesSchema = Schema.Struct({
  wordle: Schema.NullOr(Schema.String),
  sonar: Schema.NullOr(Schema.String),
  bayes: Schema.NullOr(Schema.String),
  trueskill: Schema.NullOr(Schema.String),
})

export type EditedSources = typeof EditedSourcesSchema.Type

export const EditorRevisionsSchema = Schema.Struct({
  wordle: Schema.Int,
  sonar: Schema.Int,
  bayes: Schema.Int,
  trueskill: Schema.Int,
})

export type EditorRevisions = typeof EditorRevisionsSchema.Type

export const AppModelSchema = Schema.Struct({
  route: AppRoute,
  muted: Schema.Boolean,
  states: DemoStatesSchema,
  guess: Schema.String,
  wordleSecret: Schema.NullOr(Schema.String),
  wordleSecretHidden: Schema.Boolean,
  wordleSecretDraw: Schema.Int,
  wordleManualNote: Schema.Boolean,
  edits: EditedSourcesSchema,
  lastGood: EditedSourcesSchema,
  editorRevisions: EditorRevisionsSchema,
  reveal: Schema.Boolean,
  inspected: Schema.NullOr(Schema.Int),
  engineOpen: Schema.Boolean,
  explainGuide: Schema.Boolean,
  explainTopic: Schema.NullOr(ExplainTopicSchema),
})

export type AppModel = typeof AppModelSchema.Type

export interface AppQueries {
  readonly inference: AsyncResult.AsyncResult<InferenceRun, InferenceFailed>
  readonly fallback: AsyncResult.AsyncResult<InferenceRun, InferenceFailed>
}

const defaultSearch = { demo: "wordle", engine: "exact", plate: "tree" } as const satisfies {
  demo: DemoId
  engine: EngineMode
  plate: Plate
}

export const searchOf = (route: LocationRoute) => (Predicate.isTagged(route, "Lab") ? route.search : defaultSearch)

export const requestOf = (model: AppModel): InferRequest | undefined => {
  if (Predicate.isTagged(model.route, "NotFound")) {
    return undefined
  }

  const { demo, engine } = model.route.search

  return {
    input: demoInputOf(demo, model.states),
    mode: engine,
    source: model.edits[demo],
    samples: DefaultSamples,
    particles: particlesFor(demo),
    seed: SEED,
  }
}

export const fallbackOf = (model: AppModel): InferRequest | undefined => {
  const request = requestOf(model)

  if (request === undefined || Predicate.isTagged(model.route, "NotFound")) {
    return undefined
  }

  const { demo } = model.route.search

  return model.edits[demo] === model.lastGood[demo] ? undefined : { ...request, source: model.lastGood[demo] }
}

export interface Shown {
  readonly run: InferenceRun | null
  readonly failure: { readonly message: string; readonly line: number | null } | null
  readonly waiting: boolean
}

export const readerMessage = (message: string): string =>
  message
    .replace(/^ExecutionFailure:\s*/iu, "")
    .replaceAll(/\s*[[(?<aborted>]?SMC aborted [^\])]*?k\.abort\(\)[^\])]*[\])]?\.?/gu, "")
    .replaceAll(/\s*\(?k\.abort\(\)\)?/gu, "")
    .trim()

export const shownOf = (queries: AppQueries, demo: DemoId, expectedInputKey?: string): Shown => {
  const result = queries.inference

  const own = (run: InferenceRun | null) =>
    run !== null && run.demo === demo && (expectedInputKey === undefined || run.inputKey === expectedInputKey)
      ? run
      : null

  if (AsyncResult.isSuccess(result)) {
    const run = own(result.value)

    return { run, failure: null, waiting: result.waiting || run === null }
  }

  if (AsyncResult.isFailure(result)) {
    const failure = Option.match(Cause.findErrorOption(result.cause), {
      onNone: () => ({ message: "The engine stopped unexpectedly. Try again, or reset the model.", line: null }),
      onSome: (error) => ({ message: readerMessage(error.message), line: error.line }),
    })

    const previous = own(
      Option.match(result.previousSuccess, { onNone: () => null, onSome: (success) => success.value })
    )

    const fallback = AsyncResult.isSuccess(queries.fallback) ? own(queries.fallback.value) : null

    return { run: previous ?? fallback, failure, waiting: result.waiting }
  }

  return { run: null, failure: null, waiting: true }
}

export type RunStatus = "updating" | "failed" | "ready"

export const statusOf = (shown: Shown): RunStatus => {
  if (shown.waiting) {
    return "updating"
  }

  return shown.failure === null ? "ready" : "failed"
}

export const demosHref = "/"

export const AppDef = Html.component({
  name: "App",
  props: AppPropsSchema,
  model: AppModelSchema,
  message: AppMessage,
  queries: {
    inference: { query: Inference, args: ({ model }) => requestOf(model) },
    fallback: { query: Inference, args: ({ model }) => fallbackOf(model) },
  },
  restore: (model) =>
    UiStruct.evolve(model, {
      inspected: null,
      engineOpen: false,
      guess: "",
      explainGuide: false,
      explainTopic: null,
    }),
})

export const demoOf = (model: AppModel): DemoId => searchOf(model.route).demo

export const labShownOf = (model: AppModel, queries: AppQueries): Shown => {
  const demo = demoOf(model)

  return shownOf(queries, demo, demo === "bayes" ? JSON.stringify(bayesInput(model.states.bayes)) : undefined)
}

export const initialModel = (route: LocationRoute): AppModel => ({
  route,
  muted: false,
  states: initialDemoStates,
  guess: "",
  wordleSecret: hiddenAnswer,
  wordleSecretHidden: false,
  wordleSecretDraw: 0,
  wordleManualNote: false,
  edits: { wordle: null, sonar: null, bayes: null, trueskill: null },
  lastGood: { wordle: null, sonar: null, bayes: null, trueskill: null },
  editorRevisions: { wordle: 0, sonar: 0, bayes: 0, trueskill: 0 },
  reveal: false,
  inspected: null,
  engineOpen: false,
  explainGuide: false,
  explainTopic: null,
})
