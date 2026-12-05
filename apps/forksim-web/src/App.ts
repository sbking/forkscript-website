import { Command, Component, Head, Mount, Router, UiStruct } from "@effect/ui"
import { Tabs } from "@effect/ui-kit"
import { Html, HtmlHead } from "@effect/ui/html"
import { Cause, Effect, Option, Record, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"

/**
 * forksim: a speculative policy lab for ForkScript.
 *
 * Four domains (pricing, order risk, rate limiting, SLA credits), each an editable TypeScript rule run against 50
 * test cases on the ForkScript VM. One setup pass builds the cases; the `Sim` effect then forks 50 isolated worlds
 * mid-stack, and Auto-Tune forks 7 candidate parameter worlds that each fork the 50 again, aborting a world with
 * `k.abort()` where a rule breaks. The page reads left to right: the rule, its 50 cases (or the Auto-Tune sweep), and
 * the selected case. Everything about the VM itself sits behind Inspect Engine. The route's search holds the domain
 * and the VM engine, so a link or a reload shows the same lab.
 *
 * Every run is the `Simulation` query: the server renders the first stress pass (on the Rust VM when it's built),
 * the client adopts it, and every change the user makes is a new key, run by the Rust API or a browser worker, with
 * the last result kept on screen while the next one lands.
 */
import {
  Annunciator,
  AutoTunePanel,
  cellCaption,
  EngineDialog,
  EngineExcerpt,
  ForkNote,
  HowItWorks,
  MatrixLegend,
  PassingOnBuggyNote,
  matrixFaultOf,
  ParamStrip,
  type ParityState,
  RunStats,
  ScenarioProbe,
  SelectedCellBar,
  StressMatrix,
  VerdictPill,
} from "#components/Bays"
import {
  type ExplainContext,
  ExplainPopover,
  ExplainTopic,
  ExplainTrigger,
  ExplainXrayBar,
  ExplainXrayCard,
} from "#components/Explain"
import { ForksimWebMcp, forksimSnapshotOf } from "#components/forksim-webmcp"
import { autoTuneKeyClass, type AutoTuneTone, LivePolicyEditor } from "#components/LivePolicyEditor"
import { type Gate, gateOf, type H, type Shown, worstIndexOf } from "#components/View"
import { domainMeta, policyTemplates, sourceOf } from "#domain/Domains"
import {
  type AutotuneReport,
  type DomainId,
  DomainId as DomainIdSchema,
  domainIds,
  RuleVariant,
  type SimFailed,
  SimRequest,
  type SimRun,
  type StressReport,
  type VmEngine,
  VmEngine as VmEngineSchema,
} from "#domain/Sim"
import { Simulation } from "#queries/Simulation"

import { AppMessage } from "./AppMessage.ts"
import { AppRoute } from "./routes.ts"

export const AppProps = Schema.Struct({ route: AppRoute })
export type AppProps = typeof AppProps.Type

const PerDomain = <S extends Schema.Top>(value: S) =>
  Schema.Struct({ pricing: value, "order-risk": value, "rate-limiter": value, "cloud-sla": value })

/** What the middle column shows: the 50-case matrix, or the Auto-Tune sweep. */
export const MatrixPanel = Schema.Literals(["scenarios", "autotune"])
export type MatrixPanel = typeof MatrixPanel.Type

export const AppModel = Schema.Struct({
  route: AppRoute,
  /** The edited source each domain runs, or `null` for its template. */
  sources: PerDomain(Schema.NullOr(Schema.String)),
  /**
   * The draft in each domain's editor, as the user last typed it, or `null` while it is the source that runs. The
   * phone's Auto-Tune and Buggy | Fixed keys act on it, exactly as the editor's own keys do.
   */
  drafts: PerDomain(Schema.NullOr(Schema.String)),
  /** How many times the page has put a template back in each domain's editor, over whatever draft it held. */
  resets: PerDomain(Schema.Int),
  /** The template each domain's policy started from. */
  variants: PerDomain(RuleVariant),
  /** Each domain's tunable parameter. */
  params: PerDomain(Schema.Finite),
  /** Whether the auto-tune sweep runs for each domain. */
  sweeps: PerDomain(Schema.Boolean),
  /** Whether the parity check against the other VM runs for each domain. */
  parity: PerDomain(Schema.Boolean),
  /** The probed scenario, or `null` for the worst one. */
  selected: PerDomain(Schema.NullOr(Schema.Int)),
  /** The middle column's tab for each domain. The Auto-Tune tab is only ever shown with its sweep asked for. */
  panels: PerDomain(MatrixPanel),
  /** Whether the Inspect Engine dialog is open. */
  engineOpen: Schema.Boolean,
  /** The handler excerpt Inspect Engine shows. */
  engineExcerpt: EngineExcerpt,
  /** Whether the global Explain X-ray guide overlay is active. */
  explainMode: Schema.Boolean,
  /** Which inline `?` popover is open, or `null` when none is open. */
  activeExplain: Schema.NullOr(ExplainTopic),
  /**
   * Whether this browser has `Worker`, for a background sandbox: `null` on the server and until the page has hydrated
   * and looked, so the server's HTML and the first client render agree.
   */
  workerSupported: Schema.NullOr(Schema.Boolean),
})
export type AppModel = typeof AppModel.Type

/** The query results, as `h.queries` and `$.queries` show them. */
export interface AppQueries {
  readonly stress: AsyncResult.AsyncResult<SimRun, SimFailed>
  readonly sweep: AsyncResult.AsyncResult<SimRun, SimFailed>
  readonly parity: AsyncResult.AsyncResult<SimRun, SimFailed>
}

const defaultSearch = { domain: "pricing", vm: "rust" } as const satisfies { domain: DomainId; vm: VmEngine }

export const searchOf = (route: AppRoute) => (route._tag === "Console" ? route.search : defaultSearch)

const perDomain = <A>(value: A): Record<DomainId, A> => ({
  pricing: value,
  "order-risk": value,
  "rate-limiter": value,
  "cloud-sla": value,
})

export const initialModel = (route: AppRoute): AppModel => ({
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
  explainMode: false,
  activeExplain: null,
  workerSupported: null,
})

/** The stress pass a page shows: its request, or `undefined` on a page that isn't the console. */
export const stressRequestOf = (model: AppModel): SimRequest | undefined => {
  if (model.route._tag === "NotFound") return undefined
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

/**
 * The auto-tune sweep, once the user asked for it in this domain. It forks every candidate, so it doesn't depend on
 * the parameter applied now: it asks with the domain's default, and applying a candidate doesn't run it again.
 */
export const sweepRequestOf = (model: AppModel): SimRequest | undefined => {
  const stress = stressRequestOf(model)
  return stress === undefined || !model.sweeps[stress.domain]
    ? undefined
    : { ...stress, mode: "autotune", param: domainMeta[stress.domain].defaultParam }
}

/** The same stress pass on the other VM, once the user asked to verify parity. */
export const parityRequestOf = (model: AppModel): SimRequest | undefined => {
  const stress = stressRequestOf(model)
  return stress === undefined || !model.parity[stress.domain]
    ? undefined
    : { ...stress, engine: stress.engine === "rust" ? "ts" : "rust" }
}

/**
 * What the page shows for `domain` from one query. A run kept from another domain (the last result stays on screen
 * while the next one runs) is never drawn under this one: until this domain's own run lands, it shows as loading.
 */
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

const stressOf = (run: SimRun | null): StressReport | null => (run?.report.mode === "stress" ? run.report : null)
const sweepOf = (run: SimRun | null): AutotuneReport | null => (run?.report.mode === "autotune" ? run.report : null)

const isRust = (run: SimRun) => run.vmKind === "rust-native"

/**
 * How the parity check reads: idle, running, unavailable, or the comparison of one Rust VM run with one TypeScript VM
 * run of the same stress pass. Two TypeScript runs (a Rust request that fell back, against the browser worker) are
 * never passed off as Rust ↔ TS parity. Scenario parity (each of the 50 scenario results, compared whole) and
 * telemetry parity (the `Fx.shared` stats and the verdict) are counted apart, so a stats-only difference never
 * reads as a scenario mismatch.
 */
export const parityOf = (model: AppModel, queries: AppQueries, domain: DomainId): ParityState => {
  const main = shownOf(queries.stress, domain)
  if (!model.parity[domain]) return { _tag: "Idle", available: main.run !== null && main.failure === null }
  const other = shownOf(queries.parity, domain)
  // The run on screen settled with a failure: there is nothing of its own to compare, so say so at once rather than
  // wait on the other VM, whatever it eventually returns.
  if (!main.waiting && main.failure !== null) {
    return { _tag: "Unavailable", message: `ACTIVE ENGINE FAILED: ${main.failure.reason.toUpperCase()}` }
  }
  if (other.waiting || main.waiting) return { _tag: "Running" }
  if (other.failure !== null)
    return { _tag: "Unavailable", message: `OTHER VM FAILED: ${other.failure.reason.toUpperCase()}` }
  const a = stressOf(main.run)
  const b = stressOf(other.run)
  if (a === null || b === null || other.run === null || main.run === null) return { _tag: "Running" }
  const runs = [main.run, other.run]
  const rust = runs.find(isRust)
  const ts = runs.find((run) => !isRust(run))
  if (rust === undefined || ts === undefined) {
    return {
      _tag: "Unavailable",
      message:
        rust === undefined
          ? "RUST VM UNAVAILABLE · COMPARISON NEEDS RUST + TS"
          : "BOTH RUNS ON RUST · NOTHING TO COMPARE",
    }
  }
  const rustReport = stressOf(rust)
  const tsReport = stressOf(ts)
  if (rustReport === null || tsReport === null) return { _tag: "Running" }
  const byIndex = new Map(tsReport.scenarios.map((scenario) => [scenario.index, JSON.stringify(scenario)]))
  let identical = 0
  for (const scenario of rustReport.scenarios) {
    if (byIndex.get(scenario.index) === JSON.stringify(scenario)) identical++
  }
  return {
    _tag: "Checked",
    identical,
    total: Math.max(rustReport.scenarios.length, tsReport.scenarios.length),
    statsIdentical: JSON.stringify(rustReport.stats) === JSON.stringify(tsReport.stats),
    verdictIdentical: rustReport.violations === tsReport.violations && rustReport.objective === tsReport.objective,
    tsKind: ts.vmKind,
    rustMs: rust.elapsedMs,
    tsMs: ts.elapsedMs,
  }
}

const isDomain = Schema.is(DomainIdSchema)
const isEngine = Schema.is(VmEngineSchema)
const isPanel = Schema.is(MatrixPanel)
const isExcerpt = Schema.is(EngineExcerpt)

const AppDef = Html.component({
  name: "App",
  props: AppProps,
  model: AppModel,
  message: AppMessage,
  queries: {
    stress: { query: Simulation, args: ({ model }) => stressRequestOf(model) },
    sweep: { query: Simulation, args: ({ model }) => sweepRequestOf(model) },
    parity: { query: Simulation, args: ({ model }) => parityRequestOf(model) },
  },
  // After Back no dialog is open and no parity check is re-run; the user's policies, rules, parameters and tabs stay.
  // Whether this browser has workers is looked up again by the restored page rather than carried over.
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

const anyUpdate = AppDef.update(($) => $.model)
type Up = Parameters<typeof anyUpdate>[0]

const patchSearch = (route: AppRoute, patch: { readonly domain?: DomainId; readonly vm?: VmEngine }) =>
  route._tag === "Console" ? [Router.patchSearch(AppRoute, route, patch, { history: "push" }).pipe(Command.asNoop)] : []

const domainOf = (model: AppModel): DomainId => searchOf(model.route).domain

/**
 * Runs the stress pass on screen again: its query entry goes stale, so the page fetches it afresh (the Rust API or
 * the browser sandbox) rather than showing the result it already holds. Run 50 Cases issues it for a rule that is
 * already running, which changes no query key, so without it the click would run nothing.
 */
export const RerunStress = Command.make("RerunStress", { args: { request: SimRequest } }, ({ request }) =>
  Simulation.invalidate(request)
)

/** The `RerunStress` Command for `request`, as `update` issues it: it tells the console nothing back. */
export const rerunStress = (request: SimRequest) => RerunStress.make({ request }).pipe(Command.asNoop)

/**
 * The domain's policy runs `source` (or its template when they're the same text), and the middle column shows
 * `panel`. A new rule opens on its worst case; the rule already running keeps the case on screen, so Auto-Tune or
 * Run 50 Cases on an unchanged rule never moves the probe. With `rerun`, the unchanged rule's 50 cases run again.
 */
const runSource = (
  $: Up,
  source: string,
  sweep: (sweeping: boolean) => boolean,
  panel: MatrixPanel,
  rerun: boolean = false,
  rerunSweep: boolean = false
) => {
  const domain = domainOf($.model)
  const template = policyTemplates[domain][$.model.variants[domain]]
  const next = source === template ? null : source
  const unchanged = next === $.model.sources[domain]
  const wasSweeping = $.model.sweeps[domain]
  const step = $.evolve({
    sources: (sources) => Record.set(sources, domain, next),
    drafts: (drafts) => Record.set(drafts, domain, null),
    sweeps: (sweeps) => Record.set(sweeps, domain, sweep(sweeps[domain])),
    parity: (parity) => Record.set(parity, domain, false),
    selected: (selected) => (unchanged ? selected : Record.set(selected, domain, null)),
    panels: (panels) => Record.set(panels, domain, panel),
  })
  // A changed rule is a new query key, which runs by itself. The same rule's key is unchanged: it is run again.
  const request =
    rerun && unchanged
      ? stressRequestOf($.model)
      : rerunSweep && unchanged && wasSweeping
        ? sweepRequestOf($.model)
        : undefined
  return request === undefined ? step : step.run(rerunStress(request))
}

/**
 * Applies a parameter value the sweep offered, and shows the middle column's `panel`. The case on screen stays
 * selected (the worst one, when none was picked), so the visitor watches that very case flip under the new value.
 */
const applyParam = ($: Up, value: number, panel: (current: MatrixPanel) => MatrixPanel) => {
  const domain = domainOf($.model)
  const applies = domainMeta[domain].candidates.includes(value) && value !== $.model.params[domain]
  const next = panel($.model.panels[domain])
  if (!applies && next === $.model.panels[domain]) return $.model
  const stress = stressOf(shownOf($.queries.stress, domain).run)
  const viewing = $.model.selected[domain] ?? (stress === null ? null : worstIndexOf(stress))
  return applies
    ? $.evolve({
        params: (params) => Record.set(params, domain, value),
        parity: (parity) => Record.set(parity, domain, false),
        selected: (selected) => Record.set(selected, domain, viewing),
        panels: (panels) => Record.set(panels, domain, next),
      })
    : $.evolve({ panels: (panels) => Record.set(panels, domain, next) })
}

// ---------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------

const paramText = (domain: DomainId, value: number) => `${value}${domainMeta[domain].paramUnit}`

const SUBTITLE = "ForkScript runs setup once, then tests your TypeScript rule across 50 isolated forks."

const CommandHeader = (h: H, model: AppModel, queries: AppQueries, shown: Shown) => {
  const { domain, vm } = searchOf(model.route)
  return h.header.class("cmd").children(
    // Up to the site's index of demos, wherever this app is mounted.
    h.a.class("back-link").attrs({ href: "/", id: "back-link" }).children("← All 10 Demos"),
    h.div
      .class("brand-block")
      .children(
        h.h1.class("brand").children(h.span.class("brand-mark").children("FORKSIM")),
        h.p.class("subtitle").attr("id", "subtitle").children(SUBTITLE)
      ),
    Annunciator(h, gateOf(shown), model.activeExplain === "gate"),
    h.div.class("cmd-right").children(
      h.button
        .class("key", "key-ghost", "key-explain", model.explainMode && "is-active")
        .attrs({
          id: "toggle-explain",
          type: "button",
          "aria-pressed": model.explainMode ? "true" : "false",
          title: "Highlight every pane with a plain-English guide (Esc to close)",
        })
        .on("click", AppMessage.ToggledExplainMode())
        .children(h.span.class("explain-mark").attr("aria-hidden", "true").children("?"), "Explain"),
      EngineDialog(h, {
        open: model.engineOpen,
        engine: vm,
        shown,
        sweepStats: sweepOf(shownOf(queries.sweep, domain).run)?.stats ?? null,
        parity: parityOf(model, queries, domain),
        excerpt: model.engineExcerpt,
        workerSupported: model.workerSupported,
      })
    )
  )
}

const domainTabs = domainIds.map((value) => ({ value }))

/**
 * Whether this browser has `Worker`, looked up once the console is live in the page. The server can't know, so it
 * renders (and hydration adopts) `null`; the answer comes after, as a message, and so never misses a hydrated node.
 */
export const DetectWorkerSupport = Mount.make("DetectWorkerSupport", {}, (_node: HTMLElement) =>
  Effect.sync(() => typeof Worker !== "undefined")
)

/**
 * How lit Auto-Tune is. It is the amber primary action while cases break a rule. Once every case passes it is a plain
 * key with a neutral border and full-strength text. With its own sweep open (Apply optimal takes the light) or a run the sandbox stopped or that
 * failed (Restore template takes it), it is a plain neutral key, so one action owns the screen.
 */
export const autoTuneToneOf = (panel: MatrixPanel, gate: Gate): AutoTuneTone =>
  panel === "autotune" || gate._tag === "Confined" || gate._tag === "Fault"
    ? "quiet"
    : gate._tag === "Allowed"
      ? "tune"
      : "hero"

const PolicyBay = AppDef.fragment(
  (h, model: AppModel, shown: Shown, sweepWaiting: boolean, autoTune: AutoTuneTone, explainContext: ExplainContext) => {
    const domain = domainOf(model)
    const meta = domainMeta[domain]
    const variant = model.variants[domain]
    const source = sourceOf(domain, variant, model.sources[domain])
    const failure =
      shown.failure === null
        ? null
        : { message: shown.failure.message, line: shown.failure.line, reason: shown.failure.reason }
    const props = {
      file: meta.file,
      templates: policyTemplates[domain],
      variant,
      initialSource: source,
      ran: shown.run === null ? source : sourceOf(domain, shown.run.request.variant, shown.run.request.source),
      failure,
      running: shown.waiting,
      sweeping: sweepWaiting,
      paramName: meta.paramLabel,
      paramText: paramText(domain, model.params[domain]),
      reset: model.resets[domain],
      autoTune,
    }
    const onEmit = {
      EditedDraft: ({ source }: { readonly source: string }) => AppMessage.EditedPolicyDraft({ source }),
      RequestedRun: ({ source }: { readonly source: string }) => AppMessage.RequestedRunPolicy({ source }),
      RequestedAutoTune: ({ source }: { readonly source: string }) => AppMessage.RequestedAutoTunePolicy({ source }),
      RequestedInjectLoop: ({ source }: { readonly source: string }) =>
        AppMessage.RequestedInjectLoopPolicy({ source }),
      PickedRule: ({ variant }: { readonly variant: RuleVariant }) => AppMessage.PickedPolicyRule({ variant }),
    }
    return h.section
      .class("bay", "bay-policy")
      .attrs({ "aria-labelledby": "bay-policy-title" })
      .children(
        h.header.class("bay-head").children(
          h.h2.class("bay-title").attr("id", "bay-policy-title").children("Policy Rule"),
          h.div.class("bay-head-right").children(
            h.span.class("bay-tag", "bay-file").children(meta.file),
            ExplainTrigger(h, {
              topic: "policy",
              active: model.activeExplain === "policy",
              label: "Policy Rule",
            })
          )
        ),
        model.explainMode && h.div.class("xray-layer").children(ExplainXrayCard(h, "policy", explainContext)),
        h.div.class("bay-intro").children(
          h.p.class("bay-domain").children(meta.title),
          h.p.class("bay-summary").attr("id", "bay-summary").children(meta.summary),
          h.ul
            .class("invariants")
            .attr("aria-label", "Rules every case must keep")
            .children(meta.invariants.map((invariant) => h.li.key(invariant).children(invariant)))
        ),
        // Kept alive: each domain's editor keeps its draft while another domain is shown.
        h.keepAlive((s) =>
          domain === "pricing"
            ? LivePolicyEditor(s, { key: "pricing", props, onEmit })
            : domain === "order-risk"
              ? LivePolicyEditor(s, { key: "order-risk", props, onEmit })
              : domain === "rate-limiter"
                ? LivePolicyEditor(s, { key: "rate-limiter", props, onEmit })
                : LivePolicyEditor(s, { key: "cloud-sla", props, onEmit })
        )
      )
  }
)

/** The text in `domain`'s editor: the user's latest draft, else the source that runs. */
export const liveDraftOf = (model: AppModel, domain: DomainId): string =>
  model.drafts[domain] ?? sourceOf(domain, model.variants[domain], model.sources[domain])

/**
 * On a phone, the premise and the primary action sit right above the matrix: the domain, its rules, Auto-Tune and
 * the Buggy | Fixed switch. Wider screens hide it: the Policy Rule column carries the same controls. On a phone the
 * editor's deck drops its own Auto-Tune and Buggy | Fixed, so each key is on the page once.
 */
const PhoneBrief = (h: H, model: AppModel, sweepWaiting: boolean, autoTune: AutoTuneTone) => {
  const domain = domainOf(model)
  const meta = domainMeta[domain]
  const variant = model.variants[domain]
  // What the editor below shows, typed or not: these keys act on that exact text, as the editor's own keys would.
  const draft = liveDraftOf(model, domain)
  const clean = draft === policyTemplates[domain][variant]
  const tuning = sweepWaiting && model.drafts[domain] === null
  return h.section
    .class("brief")
    .attrs({ "aria-label": `${meta.title}: actions` })
    .children(
      h.p.class("brief-title").children(meta.title),
      h.p.class("brief-summary").children(meta.summary),
      h.ul
        .class("invariants")
        .attr("aria-label", "Rules every case must keep")
        .children(meta.invariants.map((invariant) => h.li.key(invariant).children(invariant))),
      h.div.class("brief-actions").children(
        h.button
          .class("key", autoTuneKeyClass[autoTune])
          .attrs({ id: "brief-auto-tune", type: "button" })
          .disabled(tuning)
          .on("click", AppMessage.RequestedAutoTunePolicy({ source: draft }))
          .children(tuning ? "Tuning…" : "Run Auto-Tune"),
        h.div
          .class("switch", "switch-rule")
          .attrs({ role: "group", "aria-label": "Rule template", id: "brief-rule" })
          .children(
            (["buggy", "fixed"] as const).map((item) => {
              // An edited draft is neither template: no key reads as pressed, and either one puts its template back.
              const pressed = item === variant && clean
              const button = h.button.key(item).attrs({
                type: "button",
                "data-variant": item,
                "aria-pressed": pressed ? "true" : "false",
                title: item === variant && !clean ? `Restore the ${item} template` : `Load the ${item} template`,
              })
              return (pressed ? button : button.on("click", AppMessage.PickedPolicyRule({ variant: item }))).children(
                h.span.class("switch-led").attr("aria-hidden", "true"),
                item === "buggy" ? "Buggy" : "Fixed"
              )
            })
          )
      )
    )
}

const matrixTabs: ReadonlyArray<{ readonly value: MatrixPanel; readonly label: string }> = [
  { value: "scenarios", label: "50 Scenarios" },
  { value: "autotune", label: "Auto-Tune" },
]
const matrixTabItems = matrixTabs.map(({ value }) => ({ value }))

/** The panel the middle column shows: the Auto-Tune tab never shows without its sweep (picking the tab asks for it). */
const panelOf = (model: AppModel, domain: DomainId): MatrixPanel =>
  model.sweeps[domain] ? model.panels[domain] : "scenarios"

/**
 * The middle column: 50 Scenarios | Auto-Tune as accessible tabs. Left and Right (Home and End) move focus and switch
 * the panel, as WAI-ARIA tabs with automatic activation do.
 */
const MatrixBay = (
  h: H,
  model: AppModel,
  shown: Shown,
  sweep: Shown,
  selected: number,
  explainContext: ExplainContext
) => {
  const domain = domainOf(model)
  const meta = domainMeta[domain]
  const variant = model.variants[domain]
  const stress = stressOf(shown.run)
  const scenario = stress?.scenarios.find((s) => s.index === selected) ?? null
  const sweepReport = sweep.failure === null ? sweepOf(sweep.run) : null
  const panel = panelOf(model, domain)
  const stopped = shown.failure !== null && !shown.waiting
  const fault = stress === null && stopped && shown.failure !== null ? matrixFaultOf(shown.failure, variant) : null
  return Tabs(h, {
    key: "cases-view",
    props: { value: panel, tabs: matrixTabItems, activateOnFocus: true },
    onEmit: { Selected: ({ value }) => AppMessage.SelectedMatrixTab({ value }) },
    view: (tabs) =>
      tabs.root(h.section.class("bay", "bay-matrix").attrs({ "aria-label": "Cases", "data-panel": panel })).children(
        h.header.class("bay-head", "matrix-head").children(
          tabs.list(h.div.class("matrix-tabs").attr("aria-label", "Cases view")).children(
            matrixTabs.map((tab) => {
              const button = h.button.class("matrix-tab").key(tab.value).attr("data-matrix-tab", tab.value)
              // The tabs emit nothing for the tab already active, but the Auto-Tune tab, pressed again, still grades
              // the editor's draft: a draft typed since the sweep ran runs, rather than leaving its result on screen.
              const element =
                tab.value === "autotune" && panel === "autotune"
                  ? button.on("click", AppMessage.SelectedMatrixTab({ value: "autotune" }))
                  : button
              return tabs.tab({ element, value: tab.value }).children(tab.label)
            })
          ),
          h.div.class("bay-head-right").children(
            h.span
              .class("bay-tag")
              .attr("id", "matrix-param")
              .children(`${meta.paramLabel}: ${paramText(domain, model.params[domain])}`),
            ExplainTrigger(h, {
              topic: "matrix",
              active: model.activeExplain === "matrix",
              label: panel === "autotune" ? "Auto-Tune sweep" : "50 Scenarios",
            })
          )
        ),
        model.explainMode &&
          h.div
            .class("xray-layer", "xray-layer-matrix")
            .children(
              ExplainXrayCard(h, "matrix", explainContext),
              panel === "scenarios" && ExplainXrayCard(h, "params", explainContext)
            ),
        tabs
          .panel({
            element: h.div.class("matrix-panel").key("scenarios").attr("data-matrix-panel", "scenarios"),
            value: "scenarios",
          })
          ?.children(
            StressMatrix(h, {
              report: stress,
              selected,
              stale: shown.waiting || shown.failure !== null,
              fault,
            }),
            // A stop with no report counts no cases: the one empty-state line is the run stats' under the strip.
            !(stress === null && stopped) && MatrixLegend(h, stress, meta),
            // Why one cell reads a margin and its neighbour a dollar amount: each shows its first check, or the rule it broke.
            stress !== null && h.p.class("legend-caption").attr("id", "cell-caption").children(cellCaption(meta)),
            stress !== null && ForkNote(h, stress, shown.run?.elapsedMs ?? null),
            // The gate opened on the Buggy template only because the parameter was tuned down: say so, and point at
            // the fix that keeps the higher value safe.
            stress !== null &&
              stress.violations === 0 &&
              !shown.waiting &&
              shown.failure === null &&
              variant === "buggy" &&
              model.sources[domain] === null &&
              PassingOnBuggyNote(h, meta, model.params[domain]),
            stress !== null && scenario !== null && shown.failure === null && SelectedCellBar(h, stress, scenario),
            // The parameter and the run's stats sit right under the legend; How it works follows a macro step below.
            h.div
              .class("matrix-foot")
              .children(
                ParamStrip(h, meta, model.params[domain], sweepReport, stopped, model.activeExplain === "params"),
                RunStats(h, shown),
                HowItWorks(h, meta)
              )
          ),
        tabs
          .panel({
            element: h.div.class("matrix-panel").key("autotune").attr("data-matrix-panel", "autotune"),
            value: "autotune",
          })
          ?.children(
            AutoTunePanel(h, {
              meta,
              current: model.params[domain],
              report: sweepReport,
              waiting: sweep.waiting,
              failure: sweep.failure,
              elapsedMs: sweep.failure === null ? (sweep.run?.elapsedMs ?? null) : null,
            })
          )
      ),
  })
}

const forksimColophon =
  "Synthetic scenarios and simplified policy models for software demonstration only — not investment, trading, financial, or legal advice."

const Console = AppDef.fragment((h, model: AppModel, queries: AppQueries) => {
  const { domain, vm } = searchOf(model.route)
  const shown = shownOf(queries.stress, domain)
  const sweep = shownOf(queries.sweep, domain)
  const stress = stressOf(shown.run)
  const selected = model.selected[domain] ?? (stress === null ? 0 : worstIndexOf(stress))
  const scenario = stress?.scenarios.find((s) => s.index === selected) ?? null
  const gate = gateOf(shown)
  const variant = model.variants[domain]
  const sweepWaiting = model.sweeps[domain] && sweep.waiting
  const autoTune = autoTuneToneOf(panelOf(model, domain), gate)
  // With no report on screen, the third column reads out the sandbox's stop, not a case.
  const stopped = shown.failure !== null && !shown.waiting
  const explainContext: ExplainContext = {
    domain,
    panel: panelOf(model, domain),
    paramValue: model.params[domain],
  }
  return Tabs(h, {
    key: "domains",
    props: { value: domain, tabs: domainTabs },
    onEmit: { Selected: ({ value }) => AppMessage.SelectedDomainTab({ value }) },
    view: (domainTabsParts) =>
      domainTabsParts
        .root(
          h.div.class("console").attrs({
            id: "console",
            "data-domain": domain,
            "data-vm": vm,
            "data-gate": gate._tag.toLowerCase(),
            "data-ran-on": shown.run?.vmKind ?? shown.failure?.vmKind ?? "pending",
            "data-explain": String(model.explainMode),
          })
        )
        .children(
          CommandHeader(h, model, queries, shown),
          model.explainMode && ExplainXrayBar(h, explainContext),
          h.main
            .class("console-main")
            .attr("id", "console-main")
            .onMount(
              DetectWorkerSupport().pipe(Mount.map((supported) => AppMessage.DetectedWorkerSupport({ supported })))
            )
            .children(
              h.nav
                .class("domain-nav")
                .attr("aria-label", "Policy domains")
                .children(
                  domainTabsParts.list(h.div.class("domain-tabs")).children(
                    domainIds.map((id) =>
                      domainTabsParts
                        .tab({ element: h.button.key(id).attr("data-domain", id), value: id })
                        .children(
                          h.span.class("tab-code").children(domainMeta[id].code),
                          " ",
                          h.span.class("tab-name").children(domainMeta[id].tab)
                        )
                    ),
                    domainTabsParts.indicator(h.span.class("domain-tab-indicator"))
                  )
                ),
              domainIds.map((id) =>
                domainTabsParts.panel({ element: h.div.class("bays").key(id), value: id })?.children(
                  id === domain && [
                    PhoneBrief(h, model, sweepWaiting, autoTune),
                    PolicyBay(h, model, shown, sweepWaiting, autoTune, explainContext),
                    MatrixBay(h, model, shown, sweep, selected, explainContext),
                    h.section
                      .class("bay", "bay-probe")
                      .attrs({ id: "bay-probe", "aria-labelledby": "bay-probe-title" })
                      .children(
                        h.header.class("bay-head").children(
                          h.h2
                            .class("bay-title")
                            .attr("id", "bay-probe-title")
                            .children(stopped ? "Sandbox Status" : "Selected Case"),
                          h.div.class("bay-head-right").children(
                            stopped
                              ? h.span.class("bay-tag").children("Stopped")
                              : scenario !== null
                                ? VerdictPill(h, scenario)
                                : h.span.class("bay-tag").children(""),
                            ExplainTrigger(h, {
                              topic: "probe",
                              active: model.activeExplain === "probe",
                              label: stopped ? "Sandbox Status" : "Selected Case",
                            })
                          )
                        ),
                        model.explainMode &&
                          h.div.class("xray-layer").children(ExplainXrayCard(h, "probe", explainContext)),
                        ScenarioProbe(h, {
                          scenario,
                          run: shown.run,
                          failure: shown.waiting ? null : shown.failure,
                          variant,
                          // The matrix's fault card shows (with its Restore template) on the 50 Scenarios tab.
                          restoreInMatrix: panelOf(model, domain) === "scenarios" && stress === null,
                          edited: model.sources[domain] !== null,
                        })
                      ),
                    // Phones only, at the very end of the scroll: the fork story in three steps, where wider screens
                    // keep How it works under the matrix.
                    h.section
                      .class("how-card")
                      .attrs({ id: "how-card", "aria-labelledby": "how-card-title" })
                      .children(
                        h.h2.class("bay-title", "how-card-title").attr("id", "how-card-title").children("How it works"),
                        HowItWorks(h, domainMeta[domain])
                      ),
                  ]
                )
              )
            ),
          h.footer.class("console-colophon").attr("data-disclaimer", "forksim-colophon").children(forksimColophon),
          model.activeExplain !== null && ExplainPopover(h, model.activeExplain, explainContext)
        ),
  })
})

export const webMcpSnapshotOf = (model: AppModel, queries: AppQueries) => {
  const { domain, vm } = searchOf(model.route)
  const shown = shownOf(queries.stress, domain)
  const stress = stressOf(shown.run)
  return forksimSnapshotOf({
    domain,
    engine: vm,
    variant: model.variants[domain],
    sourceOverride: model.sources[domain],
    draft: model.drafts[domain],
    param: model.params[domain],
    panel: panelOf(model, domain),
    sweeping: model.sweeps[domain],
    shown,
    sweep: shownOf(queries.sweep, domain),
    selected: model.selected[domain] ?? (stress === null ? 0 : worstIndexOf(stress)),
    explainMode: model.explainMode,
    activeExplain: model.activeExplain,
  })
}

const NotFound = (h: H) =>
  h.main.class("not-found").children(
    h.h1.children("NO SIGNAL"),
    h.p.children("This page isn't part of the lab."),
    // Printed under the routes' base, so it leads home behind a proxy's `/forksim/`.
    h.a.attrs({ href: AppRoute.Console.href(), id: "home-link" }).children("Return to forksim")
  )

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

export const AppNoDeps = AppDef.make({
  init: ($) => initialModel($.props.route),
  update: {
    ChangedRoute: ($, { route }) =>
      $.evolve({
        route,
        activeExplain: searchOf(route).domain === domainOf($.model) ? $.model.activeExplain : null,
      }),
    EditedPolicyDraft: ($, { source }) => {
      const domain = domainOf($.model)
      return $.evolve({ drafts: (drafts) => Record.set(drafts, domain, source) })
    },
    SelectedDomainTab: ($, { value }) =>
      isDomain(value) && value !== domainOf($.model)
        ? $.run(...patchSearch($.model.route, { domain: value }))
        : $.model,
    ToggledVmEngine: ($, { value }) => {
      const engine = value[0]
      // A toggle pressed off reports no value: one engine always runs.
      return engine !== undefined && isEngine(engine) && engine !== searchOf($.model.route).vm
        ? $.run(...patchSearch($.model.route, { vm: engine }))
        : $.model
    },
    // Run 50 Cases shows the cases, and runs them again even when the rule is the one already running; Auto-Tune
    // shows (and starts) the sweep.
    RequestedRunPolicy: ($, { source }) => runSource($, source, (sweeping) => sweeping, "scenarios", true),
    RequestedAutoTunePolicy: ($, { source }) => runSource($, source, () => true, "autotune", false, true),
    // An injected loop never finishes: no sweep is started on it.
    RequestedInjectLoopPolicy: ($, { source }) => runSource($, source, () => false, "scenarios"),
    PickedPolicyRule: ($, { variant }) => {
      const domain = domainOf($.model)
      // The template goes back in the editor too, over any draft, even when it is the same text as the source.
      const step = $.evolve({
        variants: (variants) => Record.set(variants, domain, variant),
        sources: (sources) => Record.set(sources, domain, null),
        drafts: (drafts) => Record.set(drafts, domain, null),
        resets: (resets) => Record.set(resets, domain, resets[domain] + 1),
        sweeps: (sweeps) => Record.set(sweeps, domain, false),
        parity: (parity) => Record.set(parity, domain, false),
        selected: (selected) => Record.set(selected, domain, null),
        panels: (panels) => Record.set(panels, domain, "scenarios"),
      })
      // Restoring the template already running keeps its query key, so a failed run would stay failed: after a
      // failure it runs again. A different template is a new key, which runs by itself.
      const unchanged = variant === $.model.variants[domain] && $.model.sources[domain] === null
      const request =
        unchanged && shownOf($.queries.stress, domain).failure !== null ? stressRequestOf($.model) : undefined
      return request === undefined ? step : step.run(rerunStress(request))
    },
    SelectedMatrixTab: ($, { value }) => {
      const domain = domainOf($.model)
      if (!isPanel(value)) return $.model
      // The Auto-Tune tab grades what the editor shows, exactly as the Auto-Tune keys do: a draft typed since the
      // last run runs first (its sweep and its 50 cases), so the tab never reports a sweep of a rule no longer on
      // screen. A draft that is the running source changes nothing, and the selected case stays put.
      const draft = $.model.drafts[domain]
      if (
        value === "autotune" &&
        draft !== null &&
        draft !== sourceOf(domain, $.model.variants[domain], $.model.sources[domain])
      ) {
        return runSource($, draft, () => true, "autotune")
      }
      const sweeping = $.model.sweeps[domain]
      if (value === $.model.panels[domain] && (value === "scenarios" || sweeping)) return $.model
      // The Auto-Tune tab starts the sweep if it hasn't run: it never opens on an empty sweep.
      return $.evolve({
        panels: (panels) => Record.set(panels, domain, value),
        sweeps: (sweeps) => Record.set(sweeps, domain, value === "autotune" ? true : sweeps[domain]),
      })
    },
    ClickedScenarioCell: ($, { index }) => {
      const domain = domainOf($.model)
      return index < 0 || index >= 50
        ? $.model
        : $.evolve({ selected: (selected) => Record.set(selected, domain, index) })
    },
    ClickedCandidate: ($, { value }) => applyParam($, value, (panel) => panel),
    // Applying the optimum goes back to the 50 cases, so the visitor watches them turn green.
    ClickedApplyOptimal: ($) => {
      const domain = domainOf($.model)
      const optimal = sweepOf(shownOf($.queries.sweep, domain).run)?.optimal ?? null
      return optimal === null ? $.model : applyParam($, optimal, () => "scenarios")
    },
    RequestedOpenEngineDialog: ($) => $.evolve({ engineOpen: true, explainMode: false, activeExplain: null }),
    RequestedCloseEngineDialog: ($) => $.evolve({ engineOpen: false }),
    SelectedEngineExcerpt: ($, { value }) =>
      isExcerpt(value) && value !== $.model.engineExcerpt ? $.evolve({ engineExcerpt: value }) : $.model,
    ClickedVerifyParity: ($) => {
      const domain = domainOf($.model)
      return $.evolve({ parity: (parity) => Record.set(parity, domain, true) })
    },
    ToggledExplainMode: ($) => $.evolve({ explainMode: !$.model.explainMode, activeExplain: null }),
    OpenedExplainPopover: ($, { topic }) =>
      $.evolve({
        activeExplain: $.model.activeExplain === topic ? null : topic,
        explainMode: false,
      }),
    DismissedExplain: ($) =>
      !$.model.explainMode && $.model.activeExplain === null
        ? $.model
        : $.evolve({ explainMode: false, activeExplain: null }),
    DetectedWorkerSupport: ($, { supported }) =>
      $.model.workerSupported === supported ? $.model : $.evolve({ workerSupported: supported }),
  },
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
  ],
  head: ({ model }) => [
    Head.title(
      model.route._tag === "NotFound"
        ? "No signal · forksim"
        : `${domainMeta[searchOf(model.route).domain].code} ${domainMeta[searchOf(model.route).domain].tab} · forksim`
    ),
    HtmlHead.lang("en"),
  ],
  view: (h, model) => {
    const shell = h.div.class("page").attr("id", "app-shell")
    return model.route._tag === "NotFound"
      ? shell.children(NotFound(h))
      : shell
          .onMount(ForksimWebMcp({ snapshot: webMcpSnapshotOf(model, h.queries) }))
          .children(Console(h, model, h.queries))
  },
})

/** The lab with its query. The entry modules provide the platform: the Router and the `SimEngine`. */
export const App = AppNoDeps.pipe(Component.provide([Simulation.layer]))
