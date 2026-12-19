import { UiStruct } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Cause, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"

import { CopyTarget, GuideSection } from "#domain/guide-content"
import { Cue } from "#domain/sound-patches"
import {
  bundledSource,
  defaultOptions,
  Exploration,
  openingSelection,
  SearchOptions,
  StudioRun,
  traceOf,
  Variant,
} from "#domain/studio-state"
import type { CheckFailed, Run } from "#domain/studio-state"
import { InitialCheck } from "#queries/initial-check"

import { Messages } from "./app-message.ts"
import { AppRoute, searchOf } from "./routes.ts"
import type { StudioRoute } from "./routes.ts"

const Model = Schema.Struct({
  route: AppRoute,
  opening: Schema.Struct({ model: Schema.String, variant: Variant, options: SearchOptions }),
  useInitial: Schema.Boolean,
  options: SearchOptions,
  source: Schema.String,
  live: Schema.Boolean,
  run: Schema.NullOr(StudioRun),
  failure: Schema.NullOr(Schema.Struct({ message: Schema.String, line: Schema.NullOr(Schema.Int) })),
  checking: Schema.Boolean,
  checkId: Schema.Int,
  selection: Exploration,
  sliceId: Schema.Int,
  pending: Schema.NullOr(Schema.String),
  playing: Schema.Boolean,
  tick: Schema.Int,
  copy: Schema.NullOr(Schema.Struct({ target: CopyTarget, success: Schema.Boolean })),
  notice: Schema.NullOr(Schema.String),
  reveal: Schema.Struct({ line: Schema.Int, request: Schema.Int }),
  guide: Schema.NullOr(GuideSection),
  sound: Schema.Boolean,
  audio: Schema.Struct({ cue: Cue, seq: Schema.Int }),
})

export type AppModel = typeof Model.Type

export const start = (route: StudioRoute): AppModel => {
  const { model, variant, findAll } = searchOf(route)
  const options = { ...defaultOptions, findAll }

  return {
    route,
    opening: { model, variant, options },
    useInitial: true,
    options,
    source: bundledSource(model, variant),
    live: true,
    run: null,
    failure: null,
    checking: false,
    checkId: 0,
    selection: openingSelection,
    sliceId: 0,
    pending: null,
    playing: false,
    tick: 0,
    copy: null,
    notice: null,
    reveal: { line: 0, request: 0 },
    guide: null,
    sound: true,
    audio: { cue: "step", seq: 0 },
  }
}

export const AppDef = Html.component({
  name: "App",
  props: Schema.Struct({ route: AppRoute }),
  model: Model,
  message: Messages,
  queries: {
    initial: {
      query: InitialCheck,
      args: ({ model }: { readonly model: AppModel }) => model.opening,
      dropPrevious: true,
    },
  },
  restore: (model) =>
    UiStruct.evolve(model, {
      playing: false,
      checking: false,
      pending: null,
      guide: null,
      copy: null,
      notice: null,
    }),
})

type Initial = AsyncResult.AsyncResult<Run, CheckFailed>

export const currentRun = (model: AppModel, initial: Initial) =>
  model.useInitial && AsyncResult.isSuccess(initial) ? initial.value : model.run

export const readStudio = (model: AppModel, initial: Initial) => {
  const search = searchOf(model.route)
  const run = currentRun(model, initial)
  const trace = traceOf(run, model.selection)

  const failure =
    model.useInitial && AsyncResult.isFailure(initial)
      ? Option.getOrNull(Cause.findErrorOption(initial.cause))
      : model.failure

  const edited = model.source !== bundledSource(search.model, search.variant)

  const stale =
    run !== null &&
    (model.source !== run.source ||
      run.options.strategy !== model.options.strategy ||
      run.options.findAll !== model.options.findAll)

  const busy = model.checking || (model.useInitial && (AsyncResult.isInitial(initial) || initial.waiting))

  return { model, search, run, trace, failure, edited, stale, busy }
}

export type Studio = ReturnType<typeof readStudio>
