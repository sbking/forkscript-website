import { Command, Component, Head, Router, UiStruct } from "@effect/ui"
import { Tabs, ToggleGroup } from "@effect/ui-kit"
import { Html, HtmlHead } from "@effect/ui/html"
import { Cause, Option, Record, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"

/**
 * forkprob: probabilistic models, laid out as a scientific monograph.
 *
 * Four demos (Wordle, sonar, Bayes and Monty Hall, TrueSkill), each a plain imperative TypeScript model, run on the
 * ForkScript VM under one of three swappable solvers (exact enumeration, importance sampling, a particle filter). The
 * route's search holds the demo, the solver and the companion plate, so a link or a reload shows the same page.
 *
 * Every run is the `Inference` query, keyed by the demo's controls, the solver and the model's source: the server
 * renders the first one, the client adopts it, and each change the user makes is a new key, fetched in a Web
 * Worker, with the last result kept on screen (marked waiting) until it lands.
 *
 * An edit that fails never wipes the figures: the page remembers, per demo, the source of the last run that succeeded
 * (`lastGood`), and while a newer edit is on its way or has failed, a second query (`fallback`) holds that source's run
 * under the same controls, a cache hit as a rule. The figures and the model panel then show that run, and say the
 * latest edit has an error.
 *
 * The page speaks to a reader, not to a language designer: the solver's figure sits over the model's own code, and
 * the engine's machinery waits behind How it works. The Edit Model plate holds one editor per demo, kept alive, so an
 * edit survives tab switches. `Run Model` makes the draft the demo's source; `Reset` returns to the bundled model.
 */
import { BayesPlate } from "#components/BayesPlate"
import {
  ExplainButton,
  type ExplainContext,
  ExplainGuideBar,
  ExplainPopover,
  XrayCallout,
  xrayCopyFor,
} from "#components/Explain"
import { EngineDialog, HandlerPeek } from "#components/HandlerPeek"
import { LiveModelEditor } from "#components/LiveModelEditor"
import { ModelPanel } from "#components/ModelPanel"
import { bits, count, emptyPosteriorNote, type H, survivingReadout } from "#components/Plate"
import { ConvergencePlate, ResamplingPlate } from "#components/SamplerPlates"
import { SonarPlate } from "#components/SonarPlate"
import { SurvivalTree } from "#components/SurvivalTree"
import { TrueSkillPlate } from "#components/TrueSkillPlate"
import { WordlePlate } from "#components/WordlePlate"
import {
  bayesInput,
  BayesKind,
  type BayesState,
  type DemoId,
  DemoId as DemoIdSchema,
  demoIds,
  demoInputOf,
  demoMeta,
  DemoStates,
  GRID,
  initialDemoStates,
  initialTrueSkill,
  MAX_MATCHES,
  MAX_PINGS,
  MAX_STEPS,
  nextMatch,
  pingAt,
  stepPingCell,
} from "#domain/Demos"
import {
  DefaultSamples,
  type EngineMode,
  EngineMode as EngineModeSchema,
  type EngineReport,
  type InferenceFailed,
  type InferenceRun,
  particlesFor,
} from "#domain/Engine"
import type { InferRequest } from "#domain/Inference"
import {
  clueFor,
  hiddenAnswer,
  isWord,
  MAX_CLUES,
  nextMark,
  nextRandomSecret,
  normalizeGuess,
  openingClues,
  rescoreClues,
} from "#domain/Wordle"
import { Inference } from "#queries/Inference"

import { AppMessage, ExplainTopic } from "./AppMessage.ts"
import { AppRoute, Plate } from "./routes.ts"
import { bundledModelSource } from "./services/ProbEngine.ts"
import { AgentBridge } from "./webmcp/agent-bridge.ts"
import { type ForkprobSnapshot, solverOf } from "./webmcp/forkprob-tools.ts"

/** The samplers' seed: a link reproduces the same particles and samples. */
export const SEED = 20261130
export { MAX_CLUES }

export const AppProps = Schema.Struct({ route: AppRoute })
export type AppProps = typeof AppProps.Type

/** The edited source each demo runs, or `null` for its bundled model. */
export const EditedSources = Schema.Struct({
  wordle: Schema.NullOr(Schema.String),
  sonar: Schema.NullOr(Schema.String),
  bayes: Schema.NullOr(Schema.String),
  trueskill: Schema.NullOr(Schema.String),
})
export type EditedSources = typeof EditedSources.Type

export const EditorRevisions = Schema.Struct({
  wordle: Schema.Int,
  sonar: Schema.Int,
  bayes: Schema.Int,
  trueskill: Schema.Int,
})
export type EditorRevisions = typeof EditorRevisions.Type

export const AppModel = Schema.Struct({
  route: AppRoute,
  /** What the user set in each demo's apparatus. */
  states: DemoStates,
  /** The Wordle guess being typed. */
  guess: Schema.String,
  /** Optional Wordle secret word for auto-scoring clues, or `null` for manual tile colors. */
  wordleSecret: Schema.NullOr(Schema.String),
  /** Whether the active Wordle secret word is masked so the reader can play blind. */
  wordleSecretHidden: Schema.Boolean,
  /** Monotonic draw counter for the deterministic `Random` secret-word button. */
  wordleSecretDraw: Schema.Int,
  /** True right after clicking a tile switched out of secret-word mode into manual colors. */
  wordleManualNote: Schema.Boolean,
  edits: EditedSources,
  /** Each demo's source whose run last succeeded, or `null` for the bundled model: what a failed edit falls back to. */
  lastGood: EditedSources,
  /** Bumped when an agent replaces a demo's source, so that demo's kept editor remounts with the new draft. */
  editorRevisions: EditorRevisions,
  reveal: Schema.Boolean,
  /** The survival tree node whose marginalia shows. */
  inspected: Schema.NullOr(Schema.Int),
  engineOpen: Schema.Boolean,
  /** Whether the global `? Explain` X-ray guide overlay is illuminated. */
  explainGuide: Schema.Boolean,
  /** Which inline `?` popover card is currently open, if any. */
  explainTopic: Schema.NullOr(ExplainTopic),
})
export type AppModel = typeof AppModel.Type

/** The query results, as `h.queries` and `$.queries` show them. */
export interface AppQueries {
  readonly inference: AsyncResult.AsyncResult<InferenceRun, InferenceFailed>
  readonly fallback: AsyncResult.AsyncResult<InferenceRun, InferenceFailed>
}

const defaultSearch = { demo: "wordle", engine: "exact", plate: "tree" } as const satisfies {
  demo: DemoId
  engine: EngineMode
  plate: Plate
}

export const searchOf = (route: AppRoute) => (route._tag === "Lab" ? route.search : defaultSearch)

/** The run a page shows: its request, or `undefined` on a page that isn't the lab. */
export const requestOf = (model: AppModel): InferRequest | undefined => {
  if (model.route._tag === "NotFound") return undefined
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

/**
 * The run of the demo's last good source under the current controls and solver, while the page asks for another
 * source: `undefined` (no query) once the source asked for is the last good one.
 */
export const fallbackOf = (model: AppModel): InferRequest | undefined => {
  const request = requestOf(model)
  if (request === undefined || model.route._tag === "NotFound") return undefined
  const demo = model.route.search.demo
  return model.edits[demo] === model.lastGood[demo] ? undefined : { ...request, source: model.lastGood[demo] }
}

/** What the page shows: the latest run (or the last good one), the failure of the latest, and whether one is coming. */
export interface Shown {
  readonly run: InferenceRun | null
  readonly failure: { readonly message: string; readonly line: number | null } | null
  readonly waiting: boolean
}

/**
 * What the page shows for `demo`. A run kept from another demo (the last result stays on screen while the next one
 * runs) — or, when `expectedInputKey` is given, from different model inputs — is never drawn under the current view:
 * until a matching run lands, the page shows it as loading.
 */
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
      // The VM's failure tag is the engine's vocabulary, not the reader's: the message starts at the model's own error.
      onSome: (error) => ({ message: readerMessage(error.message), line: error.line }),
    })
    // The failed request's own earlier success, else the run of the demo's last good source.
    const previous = own(
      Option.match(result.previousSuccess, { onNone: () => null, onSome: (success) => success.value })
    )
    const fallback = AsyncResult.isSuccess(queries.fallback) ? own(queries.fallback.value) : null
    return { run: previous ?? fallback, failure, waiting: result.waiting }
  }
  return { run: null, failure: null, waiting: true }
}

/**
 * A failure's message in the reader's words: the VM's failure tag and the SMC driver's cleanup note (how many parked
 * siblings it unwound with `k.abort()`) are the engine's vocabulary, so the message starts and ends with the model's
 * own error.
 */
export const readerMessage = (message: string): string =>
  message
    .replace(/^ExecutionFailure:\s*/i, "")
    .replace(/\s*[[(]?SMC aborted [^\])]*?k\.abort\(\)[^\])]*[\])]?\.?/g, "")
    .replace(/\s*\(?k\.abort\(\)\)?/g, "")
    .trim()

/**
 * The run's status: `updating` while a run is on its way, `failed` when the latest failed, else `ready`. A failure
 * outranks a ready run, and a pending run outranks both. Only `updating` and `failed` print anything.
 */
export type RunStatus = "updating" | "failed" | "ready"

export const statusOf = (shown: Shown): RunStatus =>
  shown.waiting ? "updating" : shown.failure !== null ? "failed" : "ready"

/** Where the demos link goes: the gallery of all ten demos, at the site's root, outside this app's base path. */
export const demosHref = "/"

const isDemo = Schema.is(DemoIdSchema)
const isEngine = Schema.is(EngineModeSchema)
const isPlate = Schema.is(Plate)
const isBayesKind = Schema.is(BayesKind)

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const numberOr = (text: string, fallback: number) => {
  const value = Number(text)
  return text.trim() !== "" && Number.isFinite(value) ? value : fallback
}

const AppDef = Html.component({
  name: "App",
  props: AppProps,
  model: AppModel,
  message: AppMessage,
  queries: {
    inference: { query: Inference, args: ({ model }) => requestOf(model) },
    fallback: { query: Inference, args: ({ model }) => fallbackOf(model) },
  },
  // After Back no node is inspected, no dialog or explainer is open and no half-typed guess comes back.
  restore: (model) =>
    UiStruct.evolve(model, {
      inspected: null,
      engineOpen: false,
      guess: "",
      explainGuide: false,
      explainTopic: null,
    }),
})

const anyUpdate = AppDef.update(($) => $.model)
type Up = Parameters<typeof anyUpdate>[0]

const patchSearch = (
  route: AppRoute,
  patch: { readonly demo?: DemoId; readonly engine?: EngineMode; readonly plate?: Plate }
) =>
  route._tag === "Lab" ? [Router.patchSearch(AppRoute, route, patch, { history: "push" }).pipe(Command.asNoop)] : []

const demoOf = (model: AppModel): DemoId => searchOf(model.route).demo

/**
 * The demo's last good source, from the run on screen: a settled success of this demo's current request records the
 * source it ran; anything else (on its way, failed) leaves the record as it was.
 */
const goodSources = ($: Up): EditedSources => {
  const demo = demoOf($.model)
  const result = $.queries.inference
  if (!AsyncResult.isSuccess(result) || result.waiting || result.value.demo !== demo) return $.model.lastGood
  return Record.set($.model.lastGood, demo, result.value.source)
}

/** Changes one demo's controls; the survival tree is new, so nothing in it stays inspected. */
const changeStates = ($: Up, states: (states: DemoStates) => DemoStates) =>
  $.evolve({ states, inspected: null, lastGood: () => goodSources($) })

const changeBayes = ($: Up, change: (state: BayesState) => BayesState) =>
  changeStates($, UiStruct.evolve({ bayes: change }))

const firstOf = (values: ReadonlyArray<string>): string | undefined => values[0]

const addClue = ($: Up, word: string) =>
  $.model.states.wordle.clues.length >= MAX_CLUES
    ? $.evolve({ guess: "" })
    : $.evolve({
        guess: "",
        inspected: null,
        lastGood: () => goodSources($),
        states: UiStruct.evolve({
          wordle: UiStruct.evolve({ clues: (clues) => [...clues, clueFor(word, $.model.wordleSecret)] }),
        }),
      })

// ---------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------

const engineItems: ReadonlyArray<{ readonly value: EngineMode; readonly label: string }> = [
  { value: "exact", label: "Exact" },
  { value: "importance", label: "Importance" },
  { value: "smc", label: "Particles" },
]

const msOf = (run: InferenceRun) => `${run.elapsedMs < 10 ? run.elapsedMs.toFixed(1) : Math.round(run.elapsedMs)} ms`

/**
 * The run's last readout: the solver is already named by the switch above, so this says only what it did — how
 * long an exact run took, or a sampler's size (the run's own count) and its time. Before a run, the label alone.
 */
export const engineReadout = (
  run: InferenceRun | null,
  mode: EngineMode
): { readonly label: string; readonly value: string } => {
  const report = run?.report
  const shown = report === undefined ? mode : report.mode
  const label = shown === "exact" ? "RUN TIME" : shown === "importance" ? "SAMPLES" : "PARTICLES"
  if (run === null || report === undefined) return { label, value: "—" }
  if (report.mode === "exact") return { label, value: msOf(run) }
  if (report.mode === "importance") return { label, value: `${count(report.importance?.samples ?? 0)} · ${msOf(run)}` }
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

const Telemetry = (
  h: H,
  shown: Shown,
  mode: EngineMode,
  plate: Plate,
  activeExplain: ExplainTopic | null,
  explainGuide: boolean
) => {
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
      // An empty posterior has no entropy: 0.00 bits would claim certainty.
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
            status === "updating"
              ? "Updating…"
              : status === "failed"
                ? shown.run === null
                  ? "Model error"
                  : "Model error (showing last run)"
                : ""
          ),
        status === "failed" &&
          plate !== "model" &&
          h.button
            .class("link-btn", "failure-link")
            .attrs({ id: "open-failure", type: "button" })
            .on("click", AppMessage.ClickedOpenFailure())
            .children("Open Edit Model →")
      ),
      ExplainButton(h, {
        topic: "telemetry",
        label: "Explain live run readouts",
        active: activeExplain === "telemetry",
        compact: true,
      })
    )
}

const PrimaryPlate = (h: H, model: AppModel, demo: DemoId, shown: Shown) => {
  const report = shown.run?.report ?? null
  // The run failed and no earlier run of this demo is on screen: the figure says so instead of "Computing posterior…".
  const failed = report === null && shown.failure !== null && !shown.waiting
  // Each figure's notes on how the bundled model works describe only the bundled model: an edit is drawn as it is.
  const edited = shownSourceOf(model, shown, demo) !== bundledModelSource[demo]
  switch (demo) {
    case "wordle": {
      // Clues and guesses describe the bundled model: a run of the user's own code is read as its own outcomes.
      return WordlePlate(h, {
        state: model.states.wordle,
        guess: model.guess,
        secretWord: model.wordleSecret,
        secretHidden: model.wordleSecretHidden,
        manualNote: model.wordleManualNote,
        posterior: report?.posterior ?? null,
        support: report?.support ?? 0,
        empty: report === null ? null : emptyPosteriorNote(report, edited),
        edited,
        // A sampler that drew one answer has not ruled the others out: only Exact may call the board solved.
        mode: report?.mode ?? searchOf(model.route).engine,
        loading: shown.waiting,
        maxClues: MAX_CLUES,
        activeExplain: model.explainTopic,
      })
    }
    case "sonar":
      return SonarPlate(h, {
        state: model.states.sonar,
        report,
        reveal: model.reveal,
        edited,
        activeExplain: model.explainTopic,
      })
    case "bayes":
      // The prior and Bayes' theorem describe the bundled model: a run of the user's own code is drawn as it is.
      return BayesPlate(h, {
        state: model.states.bayes,
        report,
        failed,
        edited,
        activeExplain: model.explainTopic,
      })
    case "trueskill":
      return TrueSkillPlate(h, {
        state: model.states.trueskill,
        report,
        failed,
        edited,
        activeExplain: model.explainTopic,
      })
  }
}

const figB = (demo: DemoId) => `${demoMeta[demo].fig}.B`

const SamplerFigure = (
  h: H,
  demo: DemoId,
  report: EngineReport | null,
  failure: Shown["failure"],
  inspected: number | null,
  activeExplain: ExplainTopic | null
) => {
  if (report === null) {
    return h.p.class("plate-empty").children(failure === null ? "Running the model…" : "No run to draw yet.")
  }
  if (report.tree !== null) {
    // Soft evidence alone (`p.factor`) weighs every path and prunes none: there is nothing red to explain.
    const pruning = report.prunedWorlds > 0 || report.tree.some((node) => node.kind === "pruned")
    return h.div.children(
      h.div.class("fig-head").children(
        h.h2
          .class("fig-caption")
          .children(
            h.span.class("fig-num").children(figB(demo)),
            pruning ? " — DECISION & PRUNING TREE" : " — DECISION TREE"
          ),
        ExplainButton(h, {
          topic: "trace",
          label: "Explain the decision tree",
          active: activeExplain === "trace",
        })
      ),
      SurvivalTree(h, { nodes: report.tree, inspected, pruning, evidence: demo === "wordle" ? "clue" : "observation" })
    )
  }
  if (report.smc !== null) return ResamplingPlate(h, { fig: figB(demo), smc: report.smc, activeExplain })
  if (report.importance !== null)
    return ConvergencePlate(h, { fig: figB(demo), importance: report.importance, activeExplain })
  return h.p.class("plate-empty").children("This solver draws no companion figure.")
}

/** The companion plate's first tab, named for the figure the active solver draws. */
export const plateTitle = (mode: EngineMode) =>
  mode === "exact" ? "Decision Tree" : mode === "smc" ? "Particle Filter" : "Convergence"

const editorFile: Record<DemoId, string> = {
  wordle: "models/wordle.model.ts",
  sonar: "models/sonar.model.ts",
  bayes: "models/bayes.model.ts",
  trueskill: "models/trueskill.model.ts",
}

/**
 * The source the page shows as "the model": the code that produced the run on screen (the bundled model, or the edit
 * that ran). A newer edit that failed never takes its place; until a first run lands, the source the page asked for.
 */
export const shownSourceOf = (model: AppModel, shown: Shown, demo: DemoId): string => {
  const bundled = bundledModelSource[demo]
  if (shown.run !== null) return shown.run.source ?? bundled
  return model.edits[demo] ?? bundled
}

/** Each demo's kept editor, keyed by the demo and, after an agent's edit, by its revision so it mounts afresh. */
export const editorKey = (demo: DemoId, revision: number): string => (revision === 0 ? demo : `${demo}.${revision}`)

/** The editors kept alive: each demo's current one. An editor an agent's edit replaced ends with its revision. */
const liveEditorKeys = (revisions: EditorRevisions): ReadonlyArray<string> =>
  demoIds.map((demo) => editorKey(demo, revisions[demo]))

const CompanionPlate = AppDef.fragment((h, model: AppModel, shown: Shown) => {
  const { demo, engine, plate } = searchOf(model.route)
  const report = shown.run?.report ?? null
  // What the page asks to run now, and what produced the figures on screen: they differ while a run is on its way
  // and after an edit that failed.
  const requested = model.edits[demo] ?? bundledModelSource[demo]
  const ran = shownSourceOf(model, shown, demo)
  const failed = shown.failure !== null && !shown.waiting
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
  // The engine's own code has its plate only for a link that asks for it; How it works opens it as a dialog.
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
              ),
            EngineDialog(h, { mode: report?.mode ?? engine, report, open: model.engineOpen })
          ),
        companionTabs.panel({ element: h.div.class("plate-panel"), value: "tree" })?.children(
          h.div
            .class("trace-region", xray !== null && "xray-region")
            .children(
              xray !== null && XrayCallout(h, { copy: xray.trace, pointer: "down" }),
              SamplerFigure(h, demo, report, shown.failure, model.inspected, model.explainTopic)
            ),
          ModelPanel(h, {
            demo,
            source: ran,
            bundled: bundledModelSource[demo],
            engine: report?.mode ?? engine,
            bayesKind: model.states.bayes.kind,
            failure: !failed ? null : model.edits[demo] === null ? "run" : shown.run === null ? "edit-first" : "edit",
            activeExplain: model.explainTopic,
            xray: xray?.model ?? null,
          })
        ),
        companionTabs.panel({ element: h.div.class("plate-panel"), value: "model" })?.children(
          xray !== null && XrayCallout(h, { copy: xray.model, pointer: "down" }),
          // Kept alive: each demo's editor keeps its draft while another plate or demo is shown.
          h.keepAlive(
            ({ key, model: kept }) => liveEditorKeys(kept.editorRevisions).includes(key),
            (s) => LiveModelEditor(s, { key: editorKey(demo, model.editorRevisions[demo]), props: editorProps, onEmit })
          )
        ),
        plate === "peek" &&
          companionTabs
            .panel({ element: h.div.class("plate-panel"), value: "peek" })
            ?.children(HandlerPeek(h, { mode: report?.mode ?? engine, report }))
      ),
  })
})

/** A primary click with no modifier key: the one the page takes over; a new tab or window follows the `href`. */
export const isPlainClick = (click: Html.PointerPayload): boolean =>
  click.button === 0 && !click.shift && !click.ctrl && !click.alt && !click.meta

/**
 * The way back to the gallery of all ten demos. A real link, so a modified or middle click opens a new tab and a
 * page without JavaScript still follows it; a plain click loads the gallery's document.
 */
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

/** The one-line premise under the masthead: what the page shows, before any figure. */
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

/** What the lab shows for its demo: a Bayes run of other inputs never stands in for the current ones. */
const labShownOf = (model: AppModel, queries: AppQueries): Shown => {
  const demo = demoOf(model)
  return shownOf(queries, demo, demo === "bayes" ? JSON.stringify(bayesInput(model.states.bayes)) : undefined)
}

/** The page as a browser agent reads it through WebMCP: the run on screen, its model and the reader's controls. */
export const webMcpSnapshotOf = (model: AppModel, queries: AppQueries): ForkprobSnapshot => {
  const { demo, engine, plate } = searchOf(model.route)
  const shown = labShownOf(model, queries)
  const report = shown.run?.report ?? null
  const source = shownSourceOf(model, shown, demo)
  return {
    page: model.route._tag === "Lab" ? "lab" : "not-found",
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
                h.p.class("subtitle").children("PROBABILISTIC MODELS"),
                h.button
                  .class("how-btn", "how-top")
                  .attrs({ id: "how-it-works-top", type: "button" })
                  .on("click", AppMessage.RequestedOpenEngineDialog())
                  .children("How it works")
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
                }),
                ExplainButton(h, {
                  topic: "solver",
                  label: "Explain the solver switch",
                  active: model.explainTopic === "solver",
                  compact: true,
                })
              ),
              h.button
                .class("explain-toggle", model.explainGuide && "is-active")
                .attrs({
                  id: "explain-toggle",
                  type: "button",
                  "aria-pressed": model.explainGuide ? "true" : "false",
                  "aria-label": "Toggle Explain guide overlay",
                  title: "Highlight and explain every region on screen",
                })
                .on("click", AppMessage.ToggledExplainGuide())
                .children(h.span.class("explain-toggle-icon").attr("aria-hidden", "true").children("?"), "Explain")
            )
          ),
          Premise(h),
          model.explainGuide && ExplainGuideBar(h, explainCtx, model.explainTopic !== null),
          Telemetry(h, shown, engine, plate, model.explainTopic, model.explainGuide),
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
                  h.button
                    .class("link-btn", "colophon-how")
                    .attrs({ id: "colophon-how", type: "button" })
                    .on("click", AppMessage.RequestedOpenEngineDialog())
                    .children("How ForkScript runs this →")
                )
            ),
          model.explainTopic !== null && ExplainPopover(h, model.explainTopic, explainCtx)
        ),
  })
})

const NotFound = (h: H) =>
  h.main.class("not-found").children(
    h.div.class("not-found-top").children(DemosLink(h)),
    h.h1.children("Nothing here"),
    h.p.children("This page isn't part of the monograph."),
    // Printed under the routes' base, so it leads home behind a proxy's `/forkprob/` and at any depth below it.
    h.a.attrs({ href: AppRoute.Lab.href(), id: "home-link" }).children("Return to forkprob")
  )

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

export const AppNoDeps = AppDef.make({
  init: ($) => ({
    route: $.props.route,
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
  }),
  update: {
    ChangedRoute: ($, { route }) =>
      $.evolve({
        route,
        inspected: searchOf(route).demo === demoOf($.model) ? $.model.inspected : null,
        explainTopic: searchOf(route).demo === demoOf($.model) ? $.model.explainTopic : null,
      }),
    // A document load, not a route of this app: the gallery is another page, at the site's root.
    ClickedDemosLink: ($) => $.run(Router.Load.make({ href: demosHref }).pipe(Command.asNoop)),
    SelectedDemoTab: ($, { value }) =>
      isDemo(value) && value !== demoOf($.model) ? $.run(...patchSearch($.model.route, { demo: value })) : $.model,
    ToggledEngineSwitch: ($, { value }) => {
      const engine = firstOf(value)
      return engine !== undefined && isEngine(engine) && engine !== searchOf($.model.route).engine
        ? $.evolve({ inspected: null }).run(...patchSearch($.model.route, { engine }))
        : $.model
    },
    SelectedPlateTab: ($, { value }) =>
      isPlate(value) && value !== searchOf($.model.route).plate
        ? $.run(...patchSearch($.model.route, { plate: value }))
        : $.model,
    ClickedOpenFailure: ($) =>
      searchOf($.model.route).plate === "model" ? $.model : $.run(...patchSearch($.model.route, { plate: "model" })),
    // 01 Wordle
    ClickedTile: ($, { col, row }) => {
      const switchedFromSecret = $.model.wordleSecret !== null
      return $.evolve({
        inspected: null,
        lastGood: () => goodSources($),
        wordleSecret: null,
        wordleSecretHidden: false,
        wordleManualNote: switchedFromSecret ? true : $.model.wordleManualNote,
        states: UiStruct.evolve({
          wordle: UiStruct.evolve({
            clues: (clues) =>
              clues.map((clue, r) =>
                r === row
                  ? UiStruct.evolve(clue, {
                      marks: (marks) => marks.map((mark, c) => (c === col ? nextMark(mark) : mark)),
                    })
                  : clue
              ),
          }),
        }),
      })
    },
    ClickedGuessWord: ($, { word }) => {
      // A message is data from the page: only a real five-letter guess becomes a clue row.
      const guess = normalizeGuess(word)
      return guess === null ? $.model : addClue($, guess)
    },
    UpdatedGuess: ($, { text }) =>
      $.evolve({
        guess: text
          .toUpperCase()
          .replace(/[^A-Z]/g, "")
          .slice(0, 5),
      }),
    SubmittedGuess: ($) => {
      const word = normalizeGuess($.model.guess)
      return word === null ? $.model : addClue($, word)
    },
    ClickedResetClues: ($) =>
      $.evolve({
        inspected: null,
        lastGood: () => goodSources($),
        wordleSecret: hiddenAnswer,
        wordleSecretHidden: false,
        wordleManualNote: false,
        states: UiStruct.evolve({ wordle: UiStruct.evolve({ clues: () => openingClues }) }),
      }),
    ClickedClearClues: ($) =>
      $.evolve({
        inspected: null,
        lastGood: () => goodSources($),
        wordleManualNote: false,
        states: UiStruct.evolve({ wordle: UiStruct.evolve({ clues: () => [] }) }),
      }),
    SelectedSecretWord: ($, { word }) => {
      if (word === "") {
        return $.evolve({
          wordleSecret: null,
          wordleSecretHidden: false,
          wordleManualNote: false,
        })
      }
      if (!isWord(word)) return $.model
      return $.evolve({
        inspected: null,
        lastGood: () => goodSources($),
        wordleSecret: word,
        wordleManualNote: false,
        states: UiStruct.evolve({
          wordle: UiStruct.evolve({ clues: (clues) => rescoreClues(clues, word) }),
        }),
      })
    },
    ClickedRandomSecretWord: ($) => {
      const next = nextRandomSecret($.model.wordleSecret, $.model.wordleSecretDraw)
      return $.evolve({
        inspected: null,
        lastGood: () => goodSources($),
        wordleSecret: next,
        wordleSecretDraw: $.model.wordleSecretDraw + 1,
        wordleManualNote: false,
        states: UiStruct.evolve({
          wordle: UiStruct.evolve({ clues: (clues) => rescoreClues(clues, next) }),
        }),
      })
    },
    ToggledSecretVisibility: ($) =>
      $.model.wordleSecret === null ? $.model : $.evolve({ wordleSecretHidden: !$.model.wordleSecretHidden }),
    // 02 Sonar
    ClickedCell: ($, { x, y }) =>
      $.model.states.sonar.pings.length >= MAX_PINGS || x < 0 || y < 0 || x >= GRID || y >= GRID
        ? $.model
        : changeStates(
            $,
            UiStruct.evolve({
              sonar: (sonar) => UiStruct.evolve(sonar, { pings: (pings) => [...pings, pingAt(sonar, x, y)] }),
            })
          ),
    ClickedStepSubmarine: ($) => {
      const sonar = $.model.states.sonar
      if (sonar.steps >= MAX_STEPS || sonar.pings.length >= MAX_PINGS) return $.model
      const moved = UiStruct.evolve(sonar, { steps: (steps) => steps + 1 })
      const [x, y] = stepPingCell(moved)
      return changeStates(
        $,
        UiStruct.evolve({ sonar: () => UiStruct.evolve(moved, { pings: (pings) => [...pings, pingAt(moved, x, y)] }) })
      )
    },
    ClickedClearPings: ($) =>
      changeStates($, UiStruct.evolve({ sonar: UiStruct.evolve({ pings: () => [], steps: () => 0 }) })),
    MovedNoiseSlider: ($, { value }) =>
      changeStates(
        $,
        UiStruct.evolve({
          sonar: UiStruct.evolve({ sigma: (sigma) => clamp(Math.round(numberOr(value, sigma) * 100) / 100, 0.3, 1.6) }),
        })
      ),
    ToggledRevealSub: ($, { checked }) => $.evolve({ reveal: checked }),
    // 03 Bayes & Monty Hall
    ToggledBayesKind: ($, { value }) => {
      const kind = firstOf(value)
      return kind === undefined || !isBayesKind(kind) ? $.model : changeBayes($, UiStruct.evolve({ kind: () => kind }))
    },
    MovedBayesSlider: ($, { field, value }) => {
      const limits = {
        prevalence: [0.001, 0.2],
        sensitivity: [0.5, 0.999],
        falsePositive: [0.005, 0.2],
        hostBias: [0, 1],
      } as const
      const [min, max] = limits[field]
      return changeBayes($, (state) => {
        const next = clamp(numberOr(value, state[field]), min, max)
        switch (field) {
          case "prevalence":
            return UiStruct.evolve(state, { prevalence: next })
          case "sensitivity":
            return UiStruct.evolve(state, { sensitivity: next })
          case "falsePositive":
            return UiStruct.evolve(state, { falsePositive: next })
          case "hostBias":
            return UiStruct.evolve(state, { hostBias: next })
        }
      })
    },
    ToggledPositives: ($, { value }) => {
      const positives = Number(firstOf(value))
      return positives === 1 || positives === 2
        ? changeBayes($, UiStruct.evolve({ positives: () => positives }))
        : $.model
    },
    ToggledDoors: ($, { value }) => {
      const doors = Number(firstOf(value))
      return doors === 3 || doors === 4
        ? changeBayes($, UiStruct.evolve({ doors: () => doors, pick: (pick) => Math.min(pick, doors - 1) }))
        : $.model
    },
    ToggledPick: ($, { value }) => {
      const pick = Number(firstOf(value))
      return Number.isInteger(pick) && pick >= 0 && pick < $.model.states.bayes.doors
        ? changeBayes($, UiStruct.evolve({ pick: () => pick }))
        : $.model
    },
    // 04 TrueSkill
    ClickedFlipWinner: ($, { index }) =>
      changeStates(
        $,
        UiStruct.evolve({
          trueskill: UiStruct.evolve({
            matches: (matches) =>
              matches.map((match, i) =>
                i === index ? UiStruct.evolve(match, { winner: () => match.loser, loser: () => match.winner }) : match
              ),
          }),
        })
      ),
    ClickedMargin: ($, { index }) =>
      changeStates(
        $,
        UiStruct.evolve({
          trueskill: UiStruct.evolve({
            matches: (matches) =>
              matches.map((match, i) =>
                i === index ? UiStruct.evolve(match, { decisive: (decisive) => !decisive }) : match
              ),
          }),
        })
      ),
    ClickedAddMatch: ($) =>
      $.model.states.trueskill.matches.length >= MAX_MATCHES
        ? $.model
        : changeStates(
            $,
            UiStruct.evolve({
              trueskill: (state) => UiStruct.evolve(state, { matches: (matches) => [...matches, nextMatch(state)] }),
            })
          ),
    ClickedResetMatches: ($) => changeStates($, UiStruct.evolve({ trueskill: () => initialTrueSkill })),
    // The companion plates
    ClickedTreeNode: ($, { id }) => $.evolve({ inspected: $.model.inspected === id ? null : id }),
    RequestedRunEditor: ($, { source }) => {
      const demo = demoOf($.model)
      return $.evolve({
        inspected: null,
        lastGood: () => goodSources($),
        edits: (edits) => Record.set(edits, demo, source === bundledModelSource[demo] ? null : source),
      })
    },
    // The bundled model is the good one again: no fallback is kept for it.
    RequestedResetEditor: ($) => {
      const demo = demoOf($.model)
      return $.evolve({
        inspected: null,
        edits: (edits) => Record.set(edits, demo, null),
        lastGood: (lastGood) => Record.set(lastGood, demo, null),
      })
    },
    // An agent's edit (WebMCP) replaces the demo's source outright: its editor remounts to show the source that runs.
    RequestedModelSource: ($, { demo, source }) => {
      const edit = source === null || source === bundledModelSource[demo] ? null : source
      return $.evolve({
        inspected: null,
        edits: (edits) => Record.set(edits, demo, edit),
        lastGood: () => (edit === null ? Record.set(goodSources($), demo, null) : goodSources($)),
        editorRevisions: (revisions) => Record.set(revisions, demo, revisions[demo] + 1),
      })
    },
    RequestedOpenEngineDialog: ($) => $.evolve({ engineOpen: true, explainTopic: null }),
    RequestedCloseEngineDialog: ($) => $.evolve({ engineOpen: false }),
    ToggledExplainGuide: ($) => $.evolve({ explainGuide: !$.model.explainGuide, explainTopic: null }),
    ToggledExplainTopic: ($, { topic }) => $.evolve({ explainTopic: $.model.explainTopic === topic ? null : topic }),
    ClosedExplain: ($) =>
      $.model.explainTopic !== null
        ? $.evolve({ explainTopic: null })
        : $.model.explainGuide
          ? $.evolve({ explainGuide: false })
          : $.model,
  },
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
  ],
  head: ({ model }) => [
    Head.title(
      model.route._tag === "NotFound"
        ? "Not found · forkprob"
        : `${demoMeta[searchOf(model.route).demo].name} · forkprob`
    ),
    HtmlHead.lang("en"),
  ],
  view: (h, model) =>
    h.div
      .class("page")
      .attr("id", "app-shell")
      .children(
        model.route._tag === "NotFound" ? NotFound(h) : Lab(h, model, h.queries),
        // The WebMCP tools a browser agent calls, kept current with the page and answered through its messages.
        AgentBridge(h, {
          key: "webmcp",
          props: { snapshot: webMcpSnapshotOf(model, h.queries) },
          onEmit: { RequestedByAgent: ({ message }) => message },
        })
      ),
})

/** The page with its query. The entry modules provide the platform: the Router and the `ProbEngine`. */
export const App = AppNoDeps.pipe(Component.provide([Inference.layer]))
