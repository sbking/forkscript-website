import { Component, Head, Router } from "@effect/ui"
import { Tabs, ToggleGroup } from "@effect/ui-kit"
import { HtmlHead } from "@effect/ui/html"
import type { Html } from "@effect/ui/html"
import { Predicate, Match } from "effect"

import { BayesPlate } from "#components/bayes-plate"
import { ExplainGuideBar, ExplainPopover, XrayCallout, xrayCopyFor } from "#components/explain"
import type { ExplainContext } from "#components/explain"
import { EngineDialog, HandlerPeek } from "#components/handler-peek"
import { LiveModelEditor } from "#components/live-model-editor"
import { ModelPanel } from "#components/model-panel"
import { bits, count, emptyPosteriorNote, survivingReadout } from "#components/plate"
import type { H } from "#components/plate"
import { ConvergencePlate, ResamplingPlate } from "#components/sampler-plates"
import { SonarPlate } from "#components/sonar-plate"
import { SurvivalTree } from "#components/survival-tree"
import { TrueSkillPlate } from "#components/trueskill-plate"
import { WordlePlate } from "#components/wordle-plate"
import { demoIds, demoMeta } from "#domain/demos"
import type { DemoId } from "#domain/demos"
import type { EngineMode, EngineReport, InferenceRun } from "#domain/engine"
import { solvedIn, MAX_CLUES } from "#domain/wordle"
import { Inference } from "#queries/inference"
import { Instrument, InstrumentAudio } from "#services/instrument-audio"
import type { SoundState } from "#services/instrument-audio"
import { bundledModelSource } from "#services/prob-engine"
import { AgentBridge } from "#webmcp/agent-bridge"
import { solverOf } from "#webmcp/forkprob-tools"
import type { ForkprobSnapshot } from "#webmcp/forkprob-tools"

import { AppMessage } from "./app-message.ts"
import { AppDef, demosHref, initialModel, labShownOf, searchOf, statusOf } from "./app-state.ts"
import type { AppModel, AppQueries, EditorRevisions, Shown } from "./app-state.ts"
import { update } from "./app-update.ts"
import { AppRoute } from "./routes.ts"
import type { Plate } from "./routes.ts"

const engineItems: readonly { readonly value: EngineMode; readonly label: string }[] = [
  { value: "exact", label: "Exact" },
  { value: "importance", label: "Importance" },
  { value: "smc", label: "Particles" },
]

const msOf = (run: InferenceRun) => `${run.elapsedMs < 10 ? run.elapsedMs.toFixed(1) : Math.round(run.elapsedMs)} ms`

export const engineReadout = (run: InferenceRun | null, mode: EngineMode) => {
  const report = run?.report
  const shown = report === undefined ? mode : report.mode
  const label = ({ exact: "RUN TIME", importance: "SAMPLES", smc: "PARTICLES" } as const)[shown]

  if (run === null || report === undefined) {
    return { label, value: "—" }
  }

  if (report.mode === "exact") {
    return { label, value: msOf(run) }
  }

  if (report.mode === "importance") {
    return { label, value: `${count(report.importance?.samples ?? 0)} · ${msOf(run)}` }
  }

  return { label, value: `${count(report.smc?.particles ?? 0)} · ${msOf(run)}` }
}

const Readout = (h: H, id: string, label: string, value: string, tone: "ink" | "blue" | "red") =>
  h.div
    .class("readout")
    .attr("data-readout", id)
    .children(
      h.span.class("readout-label").children(label),
      h.span.class("readout-value", `tone-${tone}`).children(value)
    )

const Telemetry = (h: H, shown: Shown, mode: EngineMode, plate: Plate, explainGuide: boolean) => {
  const report = shown.run?.report ?? null
  const dash = "—"
  const status = statusOf(shown)
  const run = engineReadout(shown.run, mode)

  return h.section
    .class("telemetry", explainGuide && "xray-region")
    .attrs({
      id: "telemetry",
      "aria-label": "Live results of the current run",
      "data-waiting": String(shown.waiting),
      "data-status": status,
    })
    .children(
      Readout(h, "surviving", "SURVIVING PROBABILITY", report === null ? dash : survivingReadout(report), "blue"),
      Readout(h, "pruned", "PRUNED PATHS", report === null ? dash : count(report.prunedWorlds), "red"),
      Readout(
        h,
        "entropy",
        "UNCERTAINTY",
        report === null || report.worlds === 0 ? dash : bits(report.entropyBits),
        "ink"
      ),
      h.div
        .class("readout", "readout-engine")
        .attr("data-readout", "engine")
        .children(
          h.span.class("readout-label").children(run.label),
          h.span.class("readout-value", "tone-ink").children(run.value)
        ),
      h.div.class("telemetry-end").children(
        h.span
          .class("telemetry-status", status === "failed" && "is-failed")
          .attrs({ id: "run-status", role: "status", "aria-live": "polite" })
          .children(
            Match.value(status).pipe(
              Match.when("updating", () => "Updating…"),
              Match.when("failed", () => (shown.run === null ? "Model error" : "Model error (showing last run)")),
              Match.when("ready", () => ""),
              Match.exhaustive
            )
          ),
        status === "failed" &&
          plate !== "model" &&
          h.button
            .class("link-btn", "failure-link")
            .attrs({ id: "open-failure", type: "button" })
            .on("click", AppMessage.ClickedOpenFailure())
            .children("Open Edit Model →")
      )
    )
}

const PrimaryPlate = (h: H, model: AppModel, demo: DemoId, shown: Shown) => {
  const report = shown.run?.report ?? null
  const failed = report === null && shown.failure !== null && !shown.waiting
  const edited = shownSourceOf(model, shown, demo) !== bundledModelSource[demo]

  return Match.value(demo).pipe(
    Match.when("wordle", () =>
      WordlePlate(h, {
        state: model.states.wordle,
        guess: model.guess,
        secretWord: model.wordleSecret,
        secretHidden: model.wordleSecretHidden,
        manualNote: model.wordleManualNote,
        posterior: report?.posterior ?? null,
        support: report?.support ?? 0,
        empty: report === null ? null : emptyPosteriorNote(report, edited),
        edited,
        mode: report?.mode ?? searchOf(model.route).engine,
        loading: shown.waiting,
        maxClues: MAX_CLUES,
      })
    ),
    Match.when("sonar", () =>
      SonarPlate(h, {
        state: model.states.sonar,
        report,
        reveal: model.reveal,
        edited,
      })
    ),
    Match.when("bayes", () =>
      BayesPlate(h, {
        state: model.states.bayes,
        report,
        failed,
        edited,
      })
    ),
    Match.when("trueskill", () =>
      TrueSkillPlate(h, {
        state: model.states.trueskill,
        report,
        failed,
        edited,
      })
    ),
    Match.exhaustive
  )
}

const figB = (demo: DemoId) => `${demoMeta[demo].fig}.B`

const SamplerFigure = (
  h: H,
  demo: DemoId,
  report: EngineReport | null,
  failure: Shown["failure"],
  inspected: number | null
) => {
  if (report === null) {
    return h.p.class("plate-empty").children(failure === null ? "Running the model…" : "No run to draw yet.")
  }

  if (report.tree !== null) {
    const pruning = report.prunedWorlds > 0 || report.tree.some((node) => node.kind === "pruned")

    return h.div.children(
      h.div
        .class("fig-head")
        .children(
          h.h2
            .class("fig-caption")
            .children(h.span.class("fig-num").children(figB(demo)), pruning ? " — SURVIVAL TREE" : " — DECISION TREE")
        ),
      SurvivalTree(h, { nodes: report.tree, inspected, pruning, evidence: demo === "wordle" ? "clue" : "observation" })
    )
  }

  if (report.smc !== null) {
    return ResamplingPlate(h, { fig: figB(demo), smc: report.smc })
  }

  if (report.importance !== null) {
    return ConvergencePlate(h, { fig: figB(demo), importance: report.importance })
  }

  return h.p.class("plate-empty").children("This solver draws no companion figure.")
}

export const plateTitle = (mode: EngineMode) =>
  ({ exact: "Survival Tree", smc: "Particle Filter", importance: "Convergence" } as const)[mode]

const editorFile: Record<DemoId, string> = {
  wordle: "models/wordle.model.ts",
  sonar: "models/sonar.model.ts",
  bayes: "models/bayes.model.ts",
  trueskill: "models/trueskill.model.ts",
}

export const shownSourceOf = (model: AppModel, shown: Shown, demo: DemoId): string => {
  const bundled = bundledModelSource[demo]

  if (shown.run !== null) {
    return shown.run.source ?? bundled
  }

  return model.edits[demo] ?? bundled
}

export const editorKey = (demo: DemoId, revision: number): string => (revision === 0 ? demo : `${demo}.${revision}`)

const liveEditorKeys = (revisions: EditorRevisions): readonly string[] =>
  demoIds.map((demo) => editorKey(demo, revisions[demo]))

const modelFailure = (shown: Shown, source: string | null) => {
  if (shown.failure === null || shown.waiting) {
    return null
  }

  if (source === null) {
    return "run"
  }

  return shown.run === null ? "edit-first" : "edit"
}

const CompanionPlate = AppDef.fragment((h, model: AppModel, shown: Shown) => {
  const { demo, engine, plate } = searchOf(model.route)
  const report = shown.run?.report ?? null
  const requested = model.edits[demo] ?? bundledModelSource[demo]
  const ran = shownSourceOf(model, shown, demo)
  const failure = modelFailure(shown, model.edits[demo])

  const editorProps = {
    file: editorFile[demo],
    bundled: bundledModelSource[demo],
    initialSource: requested,
    ran: requested,
    failure: shown.failure,
    running: shown.waiting,
  }

  const onEmit = {
    RequestedRun: ({ source }: { readonly source: string }) => AppMessage.RequestedRunEditor({ source }),
    RequestedReset: () => AppMessage.RequestedResetEditor(),
  }

  const xray = model.explainGuide
    ? xrayCopyFor({ demo, engine: report?.mode ?? engine, bayesKind: model.states.bayes.kind })
    : null

  const tabs =
    plate === "peek"
      ? [{ value: "tree" }, { value: "model" }, { value: "peek" }]
      : [{ value: "tree" }, { value: "model" }]

  return Tabs(h, {
    key: "plates",
    props: { value: plate, tabs },
    onEmit: { Selected: ({ value }) => AppMessage.SelectedPlateTab({ value }) },
    view: (companionTabs) =>
      companionTabs.root(h.aside.class("plate", "plate-companion").attr("aria-label", "Companion plates")).children(
        h.div
          .class("plate-tabbar")
          .children(
            companionTabs
              .list(h.div.class("plate-tabs").attr("aria-label", "Companion plates"))
              .children(
                companionTabs
                  .tab({ element: h.button.attr("data-plate", "tree"), value: "tree" })
                  .children(plateTitle(engine)),
                companionTabs
                  .tab({ element: h.button.attr("data-plate", "model"), value: "model" })
                  .children("Edit Model"),
                plate === "peek" &&
                  companionTabs
                    .tab({ element: h.button.attr("data-plate", "peek"), value: "peek" })
                    .children("How It Runs"),
                companionTabs.indicator(h.span.class("plate-tab-indicator"))
              )
          ),
        companionTabs.panel({ element: h.div.class("plate-panel"), value: "tree" })?.children(
          h.div
            .class("trace-region", xray !== null && "xray-region")
            .children(
              xray !== null && XrayCallout(h, { copy: xray.trace, pointer: "down" }),
              SamplerFigure(h, demo, report, shown.failure, model.inspected)
            ),
          ModelPanel(h, {
            demo,
            source: ran,
            bundled: bundledModelSource[demo],
            engine: report?.mode ?? engine,
            bayesKind: model.states.bayes.kind,
            failure,
            xray: xray?.model ?? null,
          })
        ),
        companionTabs.panel({ element: h.div.class("plate-panel"), value: "model" })?.children(
          xray !== null && XrayCallout(h, { copy: xray.trace, pointer: "down" }),
          xray !== null && XrayCallout(h, { copy: xray.model, pointer: "down" }),
          h.keepAlive(
            ({ key, model: kept }) => liveEditorKeys(kept.editorRevisions).includes(key),
            (s) => LiveModelEditor(s, { key: editorKey(demo, model.editorRevisions[demo]), props: editorProps, onEmit })
          )
        ),
        plate === "peek" &&
          companionTabs
            .panel({ element: h.div.class("plate-panel"), value: "peek" })
            ?.children(
              xray !== null && XrayCallout(h, { copy: xray.trace }),
              xray !== null && XrayCallout(h, { copy: xray.model }),
              HandlerPeek(h, { mode: report?.mode ?? engine, report })
            )
      ),
  })
})

export const isPlainClick = (click: Html.PointerPayload): boolean =>
  click.button === 0 && !click.shift && !click.ctrl && !click.alt && !click.meta

export const DemosLink = (h: H) =>
  h.a
    .class("demos-link")
    .attrs({ href: demosHref, id: "demos-link", "aria-label": "All 10 Demos" })
    .on("click", (click) => (isPlainClick(click) ? AppMessage.ClickedDemosLink() : undefined), { preventDefault: true })
    .children(
      h.span.attr("aria-hidden", "true").children("←"),
      h.span.class("demos-long").children("All 10 Demos"),
      h.span.class("demos-short").children("Demos")
    )

const demoTabs = demoIds.map((value) => ({ value }))

const Premise = (h: H) =>
  h.section
    .class("premise")
    .attrs({ id: "premise", "aria-label": "What this page shows" })
    .children(
      h.p.class("premise-lead").children("Switch inference solvers without changing the model."),
      h.p
        .class("premise-text")
        .children(
          h.span
            .class("only-wide")
            .children(
              "ForkScript intercepts each uncertain choice in your code so Exact, Importance, and Particles all run it."
            ),
          h.span
            .class("only-narrow")
            .children("ForkScript intercepts each uncertain choice so all three solvers run the same code.")
        )
    )

export const webMcpSnapshotOf = (model: AppModel, queries: AppQueries): ForkprobSnapshot => {
  const { demo, engine, plate } = searchOf(model.route)
  const shown = labShownOf(model, queries)
  const report = shown.run?.report ?? null
  const source = shownSourceOf(model, shown, demo)

  return {
    page: Predicate.isTagged(model.route, "Lab") ? "lab" : "not-found",
    demo,
    solver: solverOf(engine),
    plate,
    status: statusOf(shown),
    failure: shown.failure,
    modelFile: editorFile[demo],
    modelSource: source,
    modelEdited: source !== bundledModelSource[demo],
    requestedSource: model.edits[demo] ?? bundledModelSource[demo],
    telemetry:
      report === null
        ? null
        : {
            solver: solverOf(report.mode),
            survivingProbability: report.survivingMass,
            survivingReadout: survivingReadout(report),
            prunedPaths: report.prunedWorlds,
            entropyBits: report.worlds === 0 ? null : report.entropyBits,
            worlds: report.worlds,
            support: report.support,
            topPosterior: report.posterior.slice(0, 8).map(({ key, prob }) => ({ key, prob })),
          },
    wordleClues: model.states.wordle.clues,
    wordleSecret: model.wordleSecret,
    wordleSecretHidden: model.wordleSecretHidden,
    bayesKind: model.states.bayes.kind,
    explainGuide: model.explainGuide,
    explainTopic: model.explainTopic,
  }
}

const SoundToggle = (h: H, muted: boolean) =>
  h.button
    .class("sound-toggle")
    .attrs({
      id: "sound-toggle",
      type: "button",
      "aria-pressed": muted ? "false" : "true",
      "data-muted": String(muted),
    })
    .on("click", AppMessage.ToggledSound())
    .children(
      h.svg
        .attrs({
          viewBox: "0 0 20 20",
          width: "17",
          height: "17",
          "aria-hidden": "true",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "1.6",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
        .children(
          h.path.attr("d", "M2 7h3l4-3.5v13L5 13H2z"),
          h.path.attr("d", muted ? "M13 8l4 4m0-4-4 4" : "M12 7a4 4 0 0 1 0 6m2-9a8 8 0 0 1 0 12")
        ),
      "Sound"
    )

const soundOf = (model: AppModel, queries: AppQueries): SoundState => {
  const { demo } = searchOf(model.route)
  const shown = labShownOf(model, queries)

  const solved =
    demo === "wordle" &&
    !shown.waiting &&
    shown.failure === null &&
    solvedIn(model.states.wordle.clues, model.wordleSecret, shown.run?.report.posterior ?? null) !== null

  return { muted: model.muted, demo, solved, requested: model.edits[demo], ran: shown.run?.source ?? null }
}

const Lab = AppDef.fragment((h, model: AppModel, queries: AppQueries) => {
  const { demo, engine, plate } = searchOf(model.route)
  const shown = labShownOf(model, queries)
  const activeEngine = shown.run?.report.mode ?? engine
  const explainCtx: ExplainContext = { demo, engine: activeEngine, bayesKind: model.states.bayes.kind }
  const xray = model.explainGuide ? xrayCopyFor(explainCtx) : null

  return Tabs(h, {
    key: "demos",
    props: { value: demo, tabs: demoTabs },
    onEmit: { Selected: ({ value }) => AppMessage.SelectedDemoTab({ value }) },
    view: (demoTabsParts) =>
      demoTabsParts
        .root(
          h.main.class("lab").attrs({
            id: "lab",
            "data-demo": demo,
            "data-engine": engine,
            "data-explain-guide": String(model.explainGuide),
          })
        )
        .children(
          h.header.class("masthead").children(
            h.div
              .class("brand")
              .children(
                DemosLink(h),
                h.h1.class("wordmark").children("forkprob"),
                h.p.class("subtitle").children("PROBABILISTIC MODELS")
              ),
            h.nav
              .class("demo-nav")
              .attr("aria-label", "Demos")
              .children(
                demoTabsParts.list(h.div.class("demo-tabs").attr("aria-label", "Demos")).children(
                  demoIds.map((id) =>
                    demoTabsParts
                      .tab({ element: h.button.key(id).attr("data-demo", id), value: id })
                      .children(
                        h.span.class("tab-num").children(demoMeta[id].num),
                        h.span.class("tab-long").children(demoMeta[id].name),
                        h.span.class("tab-short").children(demoMeta[id].short)
                      )
                  ),
                  demoTabsParts.indicator(h.span.class("demo-tab-indicator"))
                )
              ),
            h.div.class("masthead-controls").children(
              h.div.class("engine-switch", model.explainGuide && "xray-region").children(
                h.span.class("engine-label").attr("id", "engine-label").children("SOLVER"),
                ToggleGroup(h, {
                  key: "engine",
                  props: { value: [engine], items: engineItems.map(({ value }) => ({ value })) },
                  onEmit: ({ value }) => AppMessage.ToggledEngineSwitch({ value }),
                  view: (toggleGroup) =>
                    toggleGroup
                      .root(h.div.class("braun").attrs({ id: "engine", "aria-labelledby": "engine-label" }))
                      .children(
                        engineItems.map((item) =>
                          toggleGroup
                            .item({
                              element: h.button.key(item.value).attr("data-engine", item.value),
                              value: item.value,
                            })
                            .children(item.label)
                        )
                      ),
                })
              ),
              SoundToggle(h, model.muted),
              h.button
                .class("explain-toggle", model.explainGuide && "is-active")
                .attrs({
                  id: "explain-toggle",
                  type: "button",
                  "aria-pressed": model.explainGuide ? "true" : "false",
                  "aria-controls": "explain-guide",
                  title: "Highlight and explain every region on screen",
                })
                .on("click", AppMessage.ToggledExplainGuide())
                .children("Guide")
            )
          ),
          Premise(h),
          model.explainGuide && ExplainGuideBar(h, explainCtx, model.explainTopic !== null),
          Telemetry(h, shown, engine, plate, model.explainGuide),
          demoIds.map((id) =>
            demoTabsParts.panel({ element: h.div.class("plates").key(id), value: id })?.children(
              id === demo && [
                h.section
                  .class("plate", "plate-primary", model.explainGuide && "xray-region")
                  .attrs({ "aria-label": demoMeta[demo].title, "data-waiting": String(shown.waiting) })
                  .children(
                    xray !== null && XrayCallout(h, { copy: xray.primary, pointer: "down" }),
                    PrimaryPlate(h, model, demo, shown)
                  ),
                CompanionPlate(h, model, shown),
              ]
            )
          ),
          h.footer
            .class("colophon")
            .children(
              h.p
                .class("colophon-text")
                .children(
                  "Every probability above is computed live from the model shown. Switch solvers at the top to compare exact ",
                  "branching against sampling without editing the code. ",
                  EngineDialog(h, { mode: activeEngine, report: shown.run?.report ?? null, open: model.engineOpen })
                )
            ),
          model.explainTopic !== null && ExplainPopover(h, model.explainTopic, explainCtx)
        ),
  })
})

const NotFound = (h: H) =>
  h.main
    .class("not-found")
    .children(
      h.div.class("not-found-top").children(DemosLink(h)),
      h.h1.children("Nothing here"),
      h.p.children("This page isn't part of the monograph."),
      h.a.attrs({ href: AppRoute.Lab.href(), id: "home-link" }).children("Return to forkprob")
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
        ? "Not found · forkprob"
        : `${demoMeta[searchOf(model.route).demo].name} · forkprob`
    ),
    HtmlHead.lang("en"),
  ],
  view: (h, model) =>
    h.div
      .class("page")
      .attr("id", "app-shell")
      .onMount(InstrumentAudio(soundOf(model, h.queries)))
      .children(
        Predicate.isTagged(model.route, "NotFound") ? NotFound(h) : Lab(h, model, h.queries),
        AgentBridge(h, {
          key: "webmcp",
          props: { snapshot: webMcpSnapshotOf(model, h.queries) },
          onEmit: { RequestedByAgent: ({ message }) => message },
        })
      ),
})

export const App = AppNoDeps.pipe(Component.provide([Inference.layer, Instrument.layer]))
