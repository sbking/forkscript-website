import { Component, Head, Mount, Router } from "@effect/ui"
import { Tabs } from "@effect/ui-kit"
import { HtmlHead } from "@effect/ui/html"
import { Effect, Predicate } from "effect"

import { AutoTunePanel } from "#components/auto-tune-panel"
import { CommandHeader } from "#components/command-header"
import { autoTuneKeyClass, LivePolicyEditor } from "#components/live-policy-editor"
import type { AutoTuneTone } from "#components/live-policy-editor"
import { ScenarioProbe } from "#components/scenario-probe"
import {
  cellCaption,
  Manifold,
  MatrixLegend,
  matrixFaultOf,
  ParamStrip,
  paramText,
  PassingOnBuggyNote,
  RunStats,
  SelectedCellBar,
  StressMatrix,
} from "#components/stress-matrix"
import { gateOf, worstIndexOf } from "#components/view-format"
import type { Gate, H, Shown } from "#components/view-format"
import { domainMeta, policyTemplates, sourceOf } from "#domain/domains"
import { domainIds } from "#domain/sim"
import type { RuleVariant } from "#domain/sim"
import { Simulation } from "#queries/simulation"
import { WindTunnelAudio } from "#services/wind-tunnel-audio"

import { AppMessage } from "./app-message.ts"
import {
  AppDef,
  domainOf,
  initialModel,
  liveDraftOf,
  panelOf,
  parityOf,
  parityMatched,
  searchOf,
  shownOf,
  stressOf,
  sweepOf,
} from "./app-state.ts"
import type { AppModel, AppQueries, MatrixPanel } from "./app-state.ts"
import { update } from "./app-update.ts"
import { AppRoute } from "./routes.ts"
import { ForksimWebMcp, forksimSnapshotOf } from "./webmcp/forksim-webmcp.ts"

const domainTabs = domainIds.map((value) => ({ value }))

export const DetectWorkerSupport = Mount.make("DetectWorkerSupport", {}, (node: HTMLElement) =>
  Effect.sync(() => Boolean(node.ownerDocument.defaultView?.Worker))
)

export const autoTuneToneOf = (panel: MatrixPanel, gate: Gate): AutoTuneTone => {
  if (panel === "autotune" || Predicate.isTagged(gate, "Confined") || Predicate.isTagged(gate, "Fault")) {
    return "quiet"
  }

  return Predicate.isTagged(gate, "Allowed") ? "tune" : "hero"
}

const PolicyBay = AppDef.fragment((h, model: AppModel, shown: Shown, sweepWaiting: boolean, autoTune: AutoTuneTone) => {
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
    paramText: paramText(meta, model.params[domain]),
    reset: model.resets[domain],
    autoTune,
  }

  const onEmit = {
    EditedDraft: (payload: { readonly source: string }) => AppMessage.EditedPolicyDraft(payload),
    RequestedRun: (payload: { readonly source: string }) => AppMessage.RequestedRunPolicy(payload),
    RequestedAutoTune: (payload: { readonly source: string }) => AppMessage.RequestedAutoTunePolicy(payload),
    RequestedInjectLoop: (payload: { readonly source: string }) => AppMessage.RequestedInjectLoopPolicy(payload),
    PickedRule: (payload: { readonly variant: RuleVariant }) => AppMessage.PickedPolicyRule(payload),
  }

  return h.section
    .class("bay", "bay-policy")
    .attrs({ "aria-labelledby": "bay-policy-title" })
    .children(
      h.header
        .class("bay-head")
        .children(
          h.h2.class("bay-title").attr("id", "bay-policy-title").children("Policy Rule"),
          h.span
            .class("bay-tag", "bay-file")
            .children(h.span.class("ts-mark").attr("aria-hidden", "true").children("TS"), meta.file)
        ),
      h.keepAlive((s) => LivePolicyEditor(s, { key: domain, props, onEmit })),
      h.ul
        .class("invariants")
        .attr("aria-label", "Rules every case must keep")
        .children(meta.invariants.map((invariant) => h.li.key(invariant).children(invariant)))
    )
})

const PhoneBrief = (h: H, model: AppModel, sweepWaiting: boolean, autoTune: AutoTuneTone) => {
  const domain = domainOf(model)
  const meta = domainMeta[domain]
  const variant = model.variants[domain]
  const draft = liveDraftOf(model, domain)
  const clean = draft === policyTemplates[domain][variant]
  const tuning = sweepWaiting && model.drafts[domain] === null

  return h.section
    .class("brief")
    .attrs({ "aria-label": `${meta.title}: actions` })
    .children(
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

const matrixTabs: readonly { readonly value: MatrixPanel; readonly label: string }[] = [
  { value: "scenarios", label: "50 Forks" },
  { value: "autotune", label: "Auto-Tune" },
]

const matrixTabItems = matrixTabs.map(({ value }) => ({ value }))

const MatrixBay = (h: H, model: AppModel, shown: Shown, sweep: Shown, selected: number) => {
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

              const element =
                tab.value === "autotune" && panel === "autotune"
                  ? button.on("click", AppMessage.SelectedMatrixTab({ value: "autotune" }))
                  : button

              return tabs.tab({ element, value: tab.value }).children(tab.label)
            })
          ),
          h.span.class("bay-tag").attr("id", "matrix-param").children(meta.caseNoun)
        ),
        tabs
          .panel({
            element: h.div.class("matrix-panel").key("scenarios").attr("data-matrix-panel", "scenarios"),
            value: "scenarios",
          })
          ?.children(
            stress !== null && Manifold(h, stress),
            stress !== null && MatrixLegend(h, stress, meta),
            StressMatrix(h, {
              report: stress,
              selected,
              stale: shown.waiting || shown.failure !== null,
              fault,
            }),

            stress !== null && h.p.class("legend-caption").attr("id", "cell-caption").children(cellCaption(meta)),
            RunStats(h, shown),
            stress !== null &&
              stress.violations === 0 &&
              !shown.waiting &&
              shown.failure === null &&
              variant === "buggy" &&
              model.sources[domain] === null &&
              PassingOnBuggyNote(h, meta, model.params[domain]),
            stress !== null && scenario !== null && shown.failure === null && SelectedCellBar(h, stress, scenario),
            h.div.class("matrix-foot").children(ParamStrip(h, meta, model.params[domain], sweepReport, stopped))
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
  "ForkSim uses synthetic scenarios and simplified policies for software demonstrations. No investment, trading, financial or legal advice."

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
  const scenarioType = scenario?.kind === "edge" ? "Edge case" : "Nominal case"
  const autoTune = autoTuneToneOf(panelOf(model, domain), gate)
  const stopped = shown.failure !== null && !shown.waiting
  const parity = parityOf(model, queries, domain)
  const meta = domainMeta[domain]
  const sweepReport = sweep.failure === null ? sweepOf(sweep.run) : null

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
            "data-guide": String(model.explainMode || model.activeExplain !== null),
          })
        )
        .children(
          CommandHeader(h, model, shown, parity, sweepReport),
          h.main
            .class("console-main")
            .attr("id", "console-main")
            .onMount(
              WindTunnelAudio({
                enabled: model.soundEnabled,
                gate: gate._tag,
                parityMatched: parityMatched(parity),
                sweeping: sweepWaiting,
                sweepFailed: sweep.failure !== null,
                domain,
                param: model.params[domain],
              })
            )
            .children(
              h.nav
                .class("domain-nav")
                .onMount(
                  DetectWorkerSupport().pipe(Mount.map((supported) => AppMessage.DetectedWorkerSupport({ supported })))
                )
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
                  ),
                  h.div
                    .class("domain-brief")
                    .children(
                      h.h2.class("bay-domain").children(meta.title),
                      h.p.class("bay-summary").attr("id", "bay-summary").children(meta.summary)
                    )
                ),
              domainIds.map((id) =>
                domainTabsParts.panel({ element: h.div.class("bays").key(id), value: id })?.children(
                  id === domain && [
                    PhoneBrief(h, model, sweepWaiting, autoTune),
                    PolicyBay(h, model, shown, sweepWaiting, autoTune),
                    MatrixBay(h, model, shown, sweep, selected),
                    h.section
                      .class("bay", "bay-probe")
                      .attrs({ id: "bay-probe", "aria-labelledby": "bay-probe-title" })
                      .children(
                        h.header.class("bay-head").children(
                          h.h2
                            .class("bay-title")
                            .attr("id", "bay-probe-title")
                            .children(stopped ? "Sandbox Status" : "Case Inspector"),
                          h.span.class("bay-tag").children(stopped ? "Stopped" : scenarioType)
                        ),
                        ScenarioProbe(h, {
                          scenario,
                          run: shown.run,
                          failure: shown.waiting ? null : shown.failure,
                          variant,
                          restoreInMatrix: panelOf(model, domain) === "scenarios" && stress === null,
                          edited: model.sources[domain] !== null,
                        })
                      ),
                  ]
                )
              )
            ),
          h.footer.class("console-colophon").attr("data-disclaimer", "forksim-colophon").children(forksimColophon)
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
  h.main
    .class("not-found")
    .children(
      h.h1.children("NO SIGNAL"),
      h.p.children("This page isn't part of the lab."),
      h.a.attrs({ href: AppRoute.Console.href(), id: "home-link" }).children("Return to forksim")
    )

export const AppNoDeps = AppDef.make({
  init: ($) => initialModel($.props.route),
  update,
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
  ],
  head: ({ model }) => [
    Head.title(
      Predicate.isTagged(model.route, "NotFound")
        ? "No signal · forksim"
        : `${domainMeta[searchOf(model.route).domain].code} ${domainMeta[searchOf(model.route).domain].tab} · forksim`
    ),
    HtmlHead.lang("en"),
  ],
  view: (h, model) => {
    const shell = h.div.class("page").attr("id", "app-shell")

    return Predicate.isTagged(model.route, "NotFound")
      ? shell.children(NotFound(h))
      : shell
          .onMount(ForksimWebMcp({ snapshot: webMcpSnapshotOf(model, h.queries) }))
          .children(Console(h, model, h.queries))
  },
})

export const App = AppNoDeps.pipe(Component.provide([Simulation.layer]))
