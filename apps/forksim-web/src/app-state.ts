import { UiStruct } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Cause, Data, Option, Predicate, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"

import type { Shown } from "#components/view-format"
import { domainMeta, sourceOf } from "#domain/domains"
import { RuleVariantSchema } from "#domain/sim"
import type {
  AutotuneReport,
  DomainId,
  SimFailed,
  SimRequest,
  SimRun,
  StressReport,
  VmEngine,
  VmKind,
} from "#domain/sim"
import { Simulation } from "#queries/simulation"

import { AppMessage, ExplainTopicSchema } from "./app-message.ts"
import { AppRoute } from "./routes.ts"
import type { LocationRoute } from "./routes.ts"

export const EngineExcerptSchema = Schema.Literals(["handler", "setup", "effect", "telemetry"])

export type EngineExcerpt = typeof EngineExcerptSchema.Type

export type ParityState = Data.TaggedEnum<{
  Idle: { readonly available: boolean }
  Running: object
  Unavailable: { readonly message: string }
  Checked: {
    readonly identical: number
    readonly total: number
    readonly statsIdentical: boolean
    readonly verdictIdentical: boolean
    readonly tsKind: VmKind
    readonly rustMs: number
    readonly tsMs: number
  }
}>

export const Parity = Data.taggedEnum<ParityState>()

export const parityMatched = (state: ParityState) =>
  Predicate.isTagged(state, "Checked") &&
  state.total === 50 &&
  state.identical === state.total &&
  state.statsIdentical &&
  state.verdictIdentical

export const AppPropsSchema = Schema.Struct({ route: AppRoute })

export type AppProps = typeof AppPropsSchema.Type

const PerDomain = <S extends Schema.Top>(value: S) =>
  Schema.Struct({ pricing: value, "order-risk": value, "rate-limiter": value, "cloud-sla": value })

export const MatrixPanelSchema = Schema.Literals(["scenarios", "autotune"])

export type MatrixPanel = typeof MatrixPanelSchema.Type

export const AppModelSchema = Schema.Struct({
  route: AppRoute,
  sources: PerDomain(Schema.NullOr(Schema.String)),
  drafts: PerDomain(Schema.NullOr(Schema.String)),
  resets: PerDomain(Schema.Int),
  variants: PerDomain(RuleVariantSchema),
  params: PerDomain(Schema.Finite),
  sweeps: PerDomain(Schema.Boolean),
  parity: PerDomain(Schema.Boolean),
  selected: PerDomain(Schema.NullOr(Schema.Int)),
  panels: PerDomain(MatrixPanelSchema),
  engineOpen: Schema.Boolean,
  engineExcerpt: EngineExcerptSchema,
  soundEnabled: Schema.Boolean,
  explainMode: Schema.Boolean,
  activeExplain: Schema.NullOr(ExplainTopicSchema),
  workerSupported: Schema.NullOr(Schema.Boolean),
})

export type AppModel = typeof AppModelSchema.Type

export interface AppQueries {
  readonly stress: AsyncResult.AsyncResult<SimRun, SimFailed>
  readonly sweep: AsyncResult.AsyncResult<SimRun, SimFailed>
  readonly parity: AsyncResult.AsyncResult<SimRun, SimFailed>
}

const defaultSearch = { domain: "pricing", vm: "rust" } as const satisfies { domain: DomainId; vm: VmEngine }

export const searchOf = (route: LocationRoute) => (Predicate.isTagged(route, "Console") ? route.search : defaultSearch)

const perDomain = <A>(value: A): Record<DomainId, A> => ({
  pricing: value,
  "order-risk": value,
  "rate-limiter": value,
  "cloud-sla": value,
})

export const initialModel = (route: LocationRoute): AppModel => ({
  route,
  sources: perDomain(null),
  drafts: perDomain(null),
  resets: perDomain(0),
  variants: perDomain("buggy"),
  params: {
    pricing: domainMeta.pricing.defaultParam,
    "order-risk": domainMeta["order-risk"].defaultParam,
    "rate-limiter": domainMeta["rate-limiter"].defaultParam,
    "cloud-sla": domainMeta["cloud-sla"].defaultParam,
  },
  sweeps: perDomain(false),
  parity: perDomain(false),
  selected: perDomain(null),
  panels: perDomain("scenarios"),
  engineOpen: false,
  engineExcerpt: "handler",
  soundEnabled: true,
  explainMode: false,
  activeExplain: null,
  workerSupported: null,
})

export const stressRequestOf = (model: AppModel): SimRequest | undefined => {
  if (Predicate.isTagged(model.route, "NotFound")) {
    return undefined
  }

  const { domain, vm } = model.route.search

  return {
    domain,
    mode: "stress",
    variant: model.variants[domain],
    source: model.sources[domain],
    param: model.params[domain],
    engine: vm,
  }
}

export const sweepRequestOf = (model: AppModel): SimRequest | undefined => {
  const stress = stressRequestOf(model)

  return stress === undefined || !model.sweeps[stress.domain]
    ? undefined
    : { ...stress, mode: "autotune", param: domainMeta[stress.domain].defaultParam }
}

export const parityRequestOf = (model: AppModel): SimRequest | undefined => {
  const stress = stressRequestOf(model)

  return stress === undefined || !model.parity[stress.domain]
    ? undefined
    : { ...stress, engine: stress.engine === "rust" ? "ts" : "rust" }
}

export const shownOf = (result: AsyncResult.AsyncResult<SimRun, SimFailed>, domain: DomainId): Shown => {
  const own = (run: SimRun | null) => (run !== null && run.request.domain === domain ? run : null)

  if (AsyncResult.isSuccess(result)) {
    const run = own(result.value)

    return { run, failure: null, waiting: result.waiting || run === null }
  }

  if (AsyncResult.isFailure(result)) {
    return {
      run: own(Option.match(result.previousSuccess, { onNone: () => null, onSome: (success) => success.value })),
      failure: Option.getOrNull(Cause.findErrorOption(result.cause)),
      waiting: result.waiting,
    }
  }

  return { run: null, failure: null, waiting: result.waiting }
}

export const stressOf = (run: SimRun | null): StressReport | null => (run?.report.mode === "stress" ? run.report : null)

export const sweepOf = (run: SimRun | null): AutotuneReport | null =>
  run?.report.mode === "autotune" ? run.report : null

const isRust = (run: SimRun) => run.vmKind === "rust-native"

export const parityOf = (model: AppModel, queries: AppQueries, domain: DomainId): ParityState => {
  const main = shownOf(queries.stress, domain)

  if (!model.parity[domain]) {
    return Parity.Idle({ available: main.run !== null && main.failure === null && !main.waiting })
  }

  const other = shownOf(queries.parity, domain)

  if (!main.waiting && main.failure !== null) {
    return Parity.Unavailable({ message: `ACTIVE ENGINE FAILED: ${main.failure.reason.toUpperCase()}` })
  }

  if (other.waiting || main.waiting) {
    return Parity.Running()
  }

  if (other.failure !== null) {
    return Parity.Unavailable({ message: `OTHER VM FAILED: ${other.failure.reason.toUpperCase()}` })
  }

  if (other.run === null || main.run === null) {
    return Parity.Running()
  }

  return compareVms([main.run, other.run])
}

const compareVms = (runs: readonly SimRun[]): ParityState => {
  const rust = runs.find(isRust)
  const ts = runs.find((run) => !isRust(run))

  if (rust === undefined || ts === undefined) {
    return Parity.Unavailable({
      message:
        rust === undefined
          ? "RUST VM UNAVAILABLE · COMPARISON NEEDS RUST + TS"
          : "BOTH RUNS ON RUST · NOTHING TO COMPARE",
    })
  }

  const rustReport = stressOf(rust)
  const tsReport = stressOf(ts)

  if (rustReport === null || tsReport === null) {
    return Parity.Running()
  }

  const byIndex = new Map(tsReport.scenarios.map((scenario) => [scenario.index, JSON.stringify(scenario)]))
  let identical = 0

  for (const scenario of rustReport.scenarios) {
    if (byIndex.get(scenario.index) === JSON.stringify(scenario)) {
      identical += 1
    }
  }

  return Parity.Checked({
    identical,
    total: Math.max(rustReport.scenarios.length, tsReport.scenarios.length),
    statsIdentical: JSON.stringify(rustReport.stats) === JSON.stringify(tsReport.stats),
    verdictIdentical: rustReport.violations === tsReport.violations && rustReport.objective === tsReport.objective,
    tsKind: ts.vmKind,
    rustMs: rust.elapsedMs,
    tsMs: ts.elapsedMs,
  })
}

export const AppDef = Html.component({
  name: "App",
  props: AppPropsSchema,
  model: AppModelSchema,
  message: AppMessage,
  queries: {
    stress: { query: Simulation, args: ({ model }) => stressRequestOf(model) },
    sweep: { query: Simulation, args: ({ model }) => sweepRequestOf(model) },
    parity: { query: Simulation, args: ({ model }) => parityRequestOf(model) },
  },
  restore: (model) =>
    UiStruct.evolve(model, {
      engineOpen: false,
      explainMode: false,
      activeExplain: null,
      parity: perDomain(false),
      selected: perDomain(null),
      workerSupported: null,
    }),
})

export const domainOf = (model: AppModel): DomainId => searchOf(model.route).domain

export const liveDraftOf = (model: AppModel, domain: DomainId): string =>
  model.drafts[domain] ?? sourceOf(domain, model.variants[domain], model.sources[domain])

export const panelOf = (model: AppModel, domain: DomainId): MatrixPanel =>
  model.sweeps[domain] ? model.panels[domain] : "scenarios"
