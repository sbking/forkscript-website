import { UiStruct } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Cause, Option, Predicate, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"

import type { ParseRequest, ParseRun, ParseFailed, SpecimenId } from "#domain/parse"
import type { SpecimenStates, RegexPreset } from "#domain/specimens"
import {
  initialStates,
  regexPresets,
  requestOf as specimenRequest,
  RegexPresetSchema,
  SpecimenStatesSchema,
} from "#domain/specimens"
import { Parses } from "#queries/parse-run"

import { AppMessage } from "./app-message.ts"
import { AppRoute } from "./routes.ts"
import type { LocationRoute, Plate } from "./routes.ts"

export const AppPropsSchema = Schema.Struct({ route: AppRoute })

export type AppProps = typeof AppPropsSchema.Type

export const DraftsSchema = Schema.Struct({
  telescope: Schema.String,
  timeflies: Schema.String,
  precedence: Schema.String,
  redos: Schema.String,
})

export type Drafts = typeof DraftsSchema.Type

const BuiltinGrammarVariant = Schema.Literals(["ambiguous", "fixed", "dangling", "danglingFixed"])

export const AppModelSchema = Schema.Struct({
  route: AppRoute,
  states: SpecimenStatesSchema,
  precedenceBase: BuiltinGrammarVariant,
  precedenceEpoch: Schema.Int,
  redosBase: RegexPresetSchema,
  redosEpoch: Schema.Int,
  lexiconEpoch: Schema.Int,
  drafts: DraftsSchema,
  reading: Schema.Int,
  compare: Schema.Boolean,
  brackets: Schema.Boolean,
  step: Schema.Int,
  engineOpen: Schema.Boolean,
  muted: Schema.Boolean,
  revision: Schema.Int,
  edited: Schema.Boolean,
})

export type AppModel = typeof AppModelSchema.Type

export interface AppQueries {
  readonly parses: AsyncResult.AsyncResult<ParseRun, ParseFailed>
}

const defaultSearch = { specimen: "telescope", plate: "readings" } as const satisfies {
  specimen: SpecimenId
  plate: Plate
}

export const searchOf = (route: LocationRoute) => (Predicate.isTagged(route, "Atlas") ? route.search : defaultSearch)

export const specimenOf = (model: AppModel): SpecimenId => searchOf(model.route).specimen

export const draftsOf = (states: SpecimenStates): Drafts => ({
  telescope: states.telescope.sentence,
  timeflies: states.timeflies.sentence,
  precedence: states.precedence.input,
  redos: states.redos.input,
})

export const committedDraft = (specimen: SpecimenId, states: SpecimenStates): string => draftsOf(states)[specimen]

export const requestOf = (model: AppModel): ParseRequest | undefined =>
  Predicate.isTagged(model.route, "NotFound") ? undefined : specimenRequest(model.route.search.specimen, model.states)

export interface Shown {
  readonly run: ParseRun | null
  readonly failure: { readonly message: string; readonly line: number | null } | null
  readonly waiting: boolean
}

export const shownOf = (queries: AppQueries, specimen: SpecimenId): Shown => {
  const result = queries.parses
  const own = (run: ParseRun | null) => (run !== null && run.specimen === specimen ? run : null)

  if (AsyncResult.isSuccess(result)) {
    const run = own(result.value)

    return { run, failure: null, waiting: result.waiting || run === null }
  }

  if (AsyncResult.isFailure(result)) {
    const failure = Option.match(Cause.findErrorOption(result.cause), {
      onNone: () => ({ message: "The engine stopped unexpectedly. Try again, or reset the grammar.", line: null }),
      onSome: (error) => ({ message: error.message, line: error.line }),
    })

    return {
      run: own(Option.match(result.previousSuccess, { onNone: () => null, onSome: (success) => success.value })),
      failure,
      waiting: result.waiting,
    }
  }

  return { run: null, failure: null, waiting: true }
}

export const statusOf = (shown: Shown): "RUNNING" | "FAILED" | "CAPPED" | "DEPTH LIMIT" | "SETTLED" => {
  if (shown.waiting) {
    return "RUNNING"
  }

  if (shown.failure !== null) {
    return "FAILED"
  }

  if (shown.run?.report.telemetry.capped === true) {
    return "CAPPED"
  }

  return shown.run?.report.telemetry.depthCapped === true ? "DEPTH LIMIT" : "SETTLED"
}

export const presetOf = (pattern: string): RegexPreset | null =>
  regexPresets.find((preset) => preset.pattern === pattern)?.value ?? null

export const MAX_DRAFT = 120

export const AutoStep = -1

export const AppDef = Html.component({
  name: "App",
  props: AppPropsSchema,
  model: AppModelSchema,
  message: AppMessage,
  queries: {
    parses: { query: Parses, args: ({ model }) => requestOf(model) },
  },
  restore: (model) =>
    UiStruct.evolve(model, {
      engineOpen: false,
      edited: false,
      drafts: draftsOf(model.states),
      compare: false,
      step: AutoStep,
    }),
})

export const wordCount = (text: string) => text.split(/\s+/u).filter((word) => word !== "").length

export const normalized = (text: string) => text.trim().replaceAll(/\s+/gu, " ")

export const canSubmit = (specimen: SpecimenId, draft: string, committed: string): boolean =>
  specimen === "redos" ? draft !== committed : normalized(draft) !== "" && normalized(draft) !== committed

const escapeRegExp = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&")

const phrasePattern = (phrase: string) => new RegExp(`(?:^| )${escapeRegExp(phrase)}(?=$| )`, "u")

export const hasPhrase = (sentence: string, phrase: string): boolean => phrasePattern(phrase).test(sentence)

export const withoutPhrase = (sentence: string, phrase: string): string =>
  sentence.replace(phrasePattern(phrase), "").trim()

type PlateTab = "readings" | "grammar"

export const plateTabs: readonly { readonly value: PlateTab }[] = [{ value: "readings" }, { value: "grammar" }]

export const tabOf = (plate: Plate): PlateTab => (plate === "grammar" ? "grammar" : "readings")

export const initialModel = (route: LocationRoute): AppModel => ({
  route,
  states: initialStates,
  precedenceBase: "ambiguous",
  precedenceEpoch: 0,
  redosBase: "evil",
  redosEpoch: 0,
  lexiconEpoch: 0,
  drafts: draftsOf(initialStates),
  reading: 0,
  compare: false,
  brackets: false,
  step: AutoStep,
  engineOpen: false,

  muted: false,
  revision: 0,
  edited: false,
})
