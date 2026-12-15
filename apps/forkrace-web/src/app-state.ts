import { UiStruct } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Cause, Option, Predicate, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"

import { bundledSource } from "#domain/bundled-source"
import { initialSelection, playbackOf } from "#domain/playback"
import type { RaceFailed, RaceReport, RaceRequest, RaceRun } from "#domain/race"
import { scenarioMeta } from "#domain/scenario-catalog"
import type { ScenarioId, Variant } from "#domain/scenario-catalog"
import { Race } from "#queries/race"

import { AppMessage, ExplainTopicSchema } from "./app-message.ts"
import { AppRoute, searchOf } from "./routes.ts"
import type { RaceRoute } from "./routes.ts"

const EditPair = Schema.Struct({ buggy: Schema.NullOr(Schema.String), fixed: Schema.NullOr(Schema.String) })

export const AppModelSchema = Schema.Struct({
  route: AppRoute,
  edits: Schema.Struct({ checkout: EditPair, search: EditPair, cart: EditPair, auth: EditPair }),
  editing: Schema.Boolean,
  comparing: Schema.Boolean,
  runNonce: Schema.Int,
  bundledRetry: Schema.Boolean,
  cameraId: Schema.NullOr(Schema.String),
  scheduleKey: Schema.NullOr(Schema.String),
  tick: Schema.NullOr(Schema.Int),
  playing: Schema.Boolean,
  muted: Schema.Boolean,
  engineOpen: Schema.Boolean,
  hintOpen: Schema.Boolean,
  guideOpen: Schema.Boolean,
  guideTopic: Schema.NullOr(ExplainTopicSchema),
})

export type AppModel = typeof AppModelSchema.Type

const original = { buggy: null, fixed: null }

export const initialModel = (route: RaceRoute): AppModel => ({
  route,
  edits: { checkout: original, search: original, cart: original, auth: original },
  editing: false,
  comparing: false,
  runNonce: 0,
  bundledRetry: false,
  ...initialSelection,
  playing: false,
  muted: false,
  engineOpen: false,
  hintOpen: false,
  guideOpen: false,
  guideTopic: null,
})

type Exploration = AsyncResult.AsyncResult<RaceRun, RaceFailed>

export interface AppQueries {
  readonly race: Exploration
  readonly fixed: Exploration
}

export const activeSourceOf = (model: AppModel, tape: ScenarioId, pr: Variant): string =>
  model.edits[tape][pr] ?? bundledSource[tape][pr]

export const requestOf = (model: AppModel): RaceRequest | undefined => {
  if (Predicate.isTagged(model.route, "NotFound")) {
    return undefined
  }

  const { pr, tape } = searchOf(model.route)

  if (model.comparing) {
    return { scenario: tape, variant: "buggy", source: null, attempt: 0 }
  }

  const source = model.edits[tape][pr]

  return { scenario: tape, variant: pr, source, attempt: source === null && !model.bundledRetry ? 0 : model.runNonce }
}

export const fixedRequestOf = (model: AppModel): RaceRequest | undefined => {
  if (!model.comparing || Predicate.isTagged(model.route, "NotFound")) {
    return undefined
  }

  return { scenario: searchOf(model.route).tape, variant: "fixed", source: null, attempt: 0 }
}

export interface Shown {
  readonly run: RaceRun | null
  readonly failure: { readonly message: string; readonly line: number | null } | null
  readonly waiting: boolean
}

export const shownOf = (result: Exploration, request: RaceRequest | undefined): Shown => {
  if (request === undefined) {
    return { run: null, failure: null, waiting: false }
  }

  const { scenario, variant } = request
  const source = request.source ?? bundledSource[scenario][variant]

  if (AsyncResult.isSuccess(result)) {
    const { value } = result
    const run = value.scenario === scenario && value.variant === variant && value.source === source ? value : null

    return { run, failure: null, waiting: result.waiting || run === null }
  }

  if (AsyncResult.isFailure(result) && !result.waiting) {
    const failure = Option.match(Cause.findErrorOption(result.cause), {
      onNone: () => ({ message: "The engine stopped unexpectedly. Try again, or reset the PR.", line: null }),
      onSome: (error) => ({ message: error.message, line: error.line }),
    })

    return { run: null, failure, waiting: false }
  }

  return { run: null, failure: null, waiting: true }
}

export const playbackFor = (model: AppModel, queries: AppQueries) => {
  const { run } = shownOf(queries.race, requestOf(model))

  return run === null ? null : playbackOf(run.report, model)
}

export const premiseText = (tape: ScenarioId, pr: Variant, edited: boolean) => {
  const meta = scenarioMeta[tape]

  if (edited) {
    return meta.editedPremise
  }

  return pr === "fixed" ? meta.fixedPremise : meta.premise
}

export const timingCount = ({ explored, truncated, capped }: RaceReport) => {
  const noun = capped ? "recorded run" : "timing"

  return `${explored} ${noun}${explored === 1 ? "" : "s"}${truncated ? " · bounded" : ""}`
}

export const tallyText = ({ run, waiting }: Shown) => {
  if (run === null) {
    return waiting ? "Exploring…" : "No timings"
  }

  return timingCount(run.report)
}

export const AppDef = Html.component({
  name: "App",
  props: Schema.Struct({ route: AppRoute }),
  model: AppModelSchema,
  message: AppMessage,
  queries: {
    race: { query: Race, args: ({ model }) => requestOf(model) },
    fixed: { query: Race, args: ({ model }) => fixedRequestOf(model) },
  },
  restore: (model) => UiStruct.evolve(model, { playing: false, engineOpen: false, guideOpen: false, guideTopic: null }),
})
