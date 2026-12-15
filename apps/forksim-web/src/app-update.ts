import { Command, Router } from "@effect/ui"
import { Predicate, Record, Schema } from "effect"

import { worstIndexOf } from "#components/view-format"
import { domainMeta, policyTemplates, sourceOf } from "#domain/domains"
import { DomainIdSchema, SimRequestSchema, VmEngineSchema } from "#domain/sim"
import type { DomainId, SimRequest, VmEngine } from "#domain/sim"
import { Simulation } from "#queries/simulation"

import {
  AppDef,
  domainOf,
  EngineExcerptSchema,
  MatrixPanelSchema,
  searchOf,
  shownOf,
  stressOf,
  stressRequestOf,
  sweepOf,
  sweepRequestOf,
} from "./app-state.ts"
import type { MatrixPanel } from "./app-state.ts"
import { AppRoute } from "./routes.ts"
import type { LocationRoute } from "./routes.ts"

const isDomain = Schema.is(DomainIdSchema)

const isEngine = Schema.is(VmEngineSchema)

const isPanel = Schema.is(MatrixPanelSchema)

const isExcerpt = Schema.is(EngineExcerptSchema)

const anyUpdate = AppDef.update(($) => $.model)

type Up = Parameters<typeof anyUpdate>[0]

const patchSearch = (route: LocationRoute, patch: { readonly domain?: DomainId; readonly vm?: VmEngine }) =>
  Predicate.isTagged(route, "Console")
    ? [Router.patchSearch(AppRoute, route, patch, { history: "push" }).pipe(Command.asNoop)]
    : []

export const RerunStress = Command.make("RerunStress", { args: { request: SimRequestSchema } }, ({ request }) =>
  Simulation.invalidate(request)
)

export const rerunStress = (request: SimRequest) => RerunStress.make({ request }).pipe(Command.asNoop)

const runSource = (
  $: Up,
  source: string,
  sweep: (sweeping: boolean) => boolean,
  panel: MatrixPanel,
  rerun = false,
  rerunSweep = false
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

  let request: SimRequest | undefined

  if (unchanged && rerun) {
    request = stressRequestOf($.model)
  } else if (unchanged && rerunSweep && wasSweeping) {
    request = sweepRequestOf($.model)
  }

  return request === undefined ? step : step.run(rerunStress(request))
}

const applyParam = ($: Up, value: number, panel: (current: MatrixPanel) => MatrixPanel) => {
  const domain = domainOf($.model)
  const applies = domainMeta[domain].candidates.includes(value) && value !== $.model.params[domain]
  const next = panel($.model.panels[domain])

  if (!applies && next === $.model.panels[domain]) {
    return $.model
  }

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

export const update = AppDef.update({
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
    isDomain(value) && value !== domainOf($.model) ? $.run(...patchSearch($.model.route, { domain: value })) : $.model,
  ToggledVmEngine: ($, { value }) => {
    const [engine] = value

    return engine !== undefined && isEngine(engine) && engine !== searchOf($.model.route).vm
      ? $.run(...patchSearch($.model.route, { vm: engine }))
      : $.model
  },
  RequestedRunPolicy: ($, { source }) => runSource($, source, (sweeping) => sweeping, "scenarios", true),
  RequestedAutoTunePolicy: ($, { source }) => runSource($, source, () => true, "autotune", false, true),
  RequestedInjectLoopPolicy: ($, { source }) => runSource($, source, () => false, "scenarios"),
  PickedPolicyRule: ($, { variant }) => {
    const domain = domainOf($.model)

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

    const unchanged = variant === $.model.variants[domain] && $.model.sources[domain] === null

    const request =
      unchanged && shownOf($.queries.stress, domain).failure !== null ? stressRequestOf($.model) : undefined

    return request === undefined ? step : step.run(rerunStress(request))
  },
  SelectedMatrixTab: ($, { value }) => {
    const domain = domainOf($.model)

    if (!isPanel(value)) {
      return $.model
    }

    const draft = $.model.drafts[domain]

    if (
      value === "autotune" &&
      draft !== null &&
      draft !== sourceOf(domain, $.model.variants[domain], $.model.sources[domain])
    ) {
      return runSource($, draft, () => true, "autotune")
    }

    const sweeping = $.model.sweeps[domain]

    if (value === $.model.panels[domain] && (value === "scenarios" || sweeping)) {
      return $.model
    }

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
  ToggledSound: ($) => $.evolve({ soundEnabled: !$.model.soundEnabled }),
  ToggledExplainMode: ($) =>
    $.evolve({
      engineOpen: false,
      explainMode: !$.model.explainMode && $.model.activeExplain === null,
      activeExplain: null,
    }),
  SelectedGuideTopic: ($, { topic }) =>
    $.evolve({
      activeExplain: topic,
      engineOpen: false,
      explainMode: false,
    }),
  DismissedExplain: ($) =>
    !$.model.explainMode && $.model.activeExplain === null
      ? $.model
      : $.evolve({ explainMode: false, activeExplain: null }),
  DetectedWorkerSupport: ($, { supported }) =>
    $.model.workerSupported === supported ? $.model : $.evolve({ workerSupported: supported }),
})
