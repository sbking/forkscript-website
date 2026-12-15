import { Router } from "@effect/ui"
import { Dialog, DialogEvents, Tabs, TabsEvents, ToggleGroup, ToggleGroupEvents } from "@effect/ui-kit"
import { HtmlLocator, HtmlPlay, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Predicate, Effect, Option } from "effect"

import { customBayesNote } from "#components/bayes-plate"
import { ExplainEscape, PositionExplainPopover, explainEntryFor, scenarioQuestion } from "#components/explain"
import { EditorKeys, LiveModelEditor, LiveModelEditorEvents, RestoreDraft } from "#components/live-model-editor"
import type { LiveModelEditorProps } from "#components/live-model-editor"
import { failureNote } from "#components/model-panel"
import {
  axisTicks,
  convergenceNote,
  ENDPOINT_TICK_CLEARANCE,
  LABEL_GUTTER,
  outcomeLabel,
  percentTick,
  resamplingNote,
  spreadLabels,
  traceKey,
  yCeiling,
  yTicks,
} from "#components/sampler-plates"
import { pingNoteBox, sonarHint } from "#components/sonar-plate"
import {
  choiceName,
  defaultNote,
  defaultNoteFor,
  LABEL_FONT,
  LANE,
  layoutTree,
  nodeHeading,
  nodeNote,
  ROW,
  ROW_DEEP,
  rowClearance,
  rowName,
  rowNameWidth,
  rowPitch,
  TREE,
} from "#components/survival-tree"
import { limitNote } from "#components/wordle-plate"
import { analyticSick, bayesInput, initialBayes } from "#domain/demos"
import { InferenceFailed } from "#domain/engine"
import type { EngineMode, InferenceRun } from "#domain/engine"
import { infoGain, recommend } from "#domain/wordle"
import { InstrumentAudio } from "#services/instrument-audio"
import { bundledModelSource } from "#services/prob-engine"

import { searchOf } from "../src/app-state.ts"
import { App, AppNoDeps, isPlainClick } from "../src/app.ts"
import type { LocationRoute } from "../src/routes.ts"
import { AppRoute } from "../src/routes.ts"
import { required, appAt, BundledRuns, labAt, leftPanel, LeavePanel, routeAt } from "./fixtures.ts"

const treeNode = (id: number, parent: number, depth: number, kind: "root" | "branch" | "world" | "pruned") => ({
  id,
  parent,
  depth,
  op: depth === 0 ? "model(prob, input)" : 'prob.flip("sick")',
  label: kind === "pruned" ? "test 1 positive" : `v${id}`,
  kind,
  priorMass: 0.5,
  postMass: 0.5,
  survivors: 1,
  pruned: 0,
  value: null,
  hiddenCount: 0,
  hiddenPrior: 0,
  hiddenPost: 0,
})

const prunedNode = (count: number) => ({
  id: 3,
  parent: 1,
  depth: 2,
  op: 'prob.observe("test 1 positive")',
  label: "test 1 positive",
  kind: "pruned" as const,
  priorMass: 0.5,
  postMass: 0,
  survivors: 0,
  pruned: count,
  value: null,
  hiddenCount: 0,
  hiddenPrior: 0,
  hiddenPost: 0,
})

const checkpoint = (t: number, extinct = false) => ({
  t,
  label: `c${t}`,
  ess: 30,
  alive: extinct ? 0 : 48,
  extinct,
  resampled: !extinct,
  weights: [],
  parents: [],
})

const xOf = (n: number) => 44 + (Math.log(n) / Math.log(600)) * 378

const near = (n: number) => 44 + (Math.log(n) / Math.log(120)) * 378

const appScene = ({ route }: { readonly route: LocationRoute }) =>
  HtmlScene.make(AppNoDeps, { route }).pipe(
    Effect.map((scene) =>
      scene.expectMount(
        InstrumentAudio({ demo: searchOf(route).demo, muted: false, solved: false, requested: null, ran: null })
      )
    )
  )

const byId = (id: string) => Locator.attr("id", id)

const engineButton = (engine: string) => Locator.inside(byId("engine"), Locator.attr("data-engine", engine))

const demoTab = (demo: string) => Locator.inside(Locator.className("demo-tabs"), Locator.attr("data-demo", demo))

const plateTab = (plate: string) => Locator.inside(Locator.className("plate-tabs"), Locator.attr("data-plate", plate))

const readout = (id: string) => Locator.inside(Locator.attr("data-readout", id), Locator.className("readout-value"))

const noZeroPercent = /^(?![\s\S]*(?<![\d.])0%)/u

const exhaustedRun = (run: InferenceRun, mode: EngineMode): InferenceRun => ({
  ...run,
  report: {
    ...run.report,
    mode,
    posterior: [],
    support: 0,
    marginals: [],
    cells: [],
    survivingMass: 0,
    prunedMass: 1,
    logEvidence: null,
    entropyBits: 0,
    worlds: 0,
    tree: mode === "exact" ? run.report.tree : null,
    importance: mode === "importance" ? { samples: 600, ess: 0, accepted: 0, trace: [] } : null,
    smc:
      mode === "smc"
        ? { particles: 48, resamples: 0, clones: 0, ess: 0, checkpointCount: 0, checkpoints: [], finals: [] }
        : null,
  },
})

it.layer(BundledRuns.layer)("App scene", (suite) => {
  describe("the masthead and telemetry", () => {
    suite.effect("toggles Sound independently of the Guide and inference", () =>
      Effect.gen(function* toggleSound() {
        const s = yield* appScene({ route: labAt() })
        s.keepPending("inference")
          .expect(byId("sound-toggle"))
          .toHaveAttribute("aria-pressed", "true")
          .click(byId("sound-toggle"))
          .expect(byId("sound-toggle"))
          .toHaveAttribute("data-muted", "true")
          .expect(byId("sound-toggle"))
          .toHaveAttribute("aria-pressed", "false")
          .click(byId("sound-toggle"))
          .expect(byId("sound-toggle"))
          .toHaveAttribute("data-muted", "false")
      })
    )
    suite.effect(
      "reads the run's telemetry in plain words, silent once current, and says Updating… while a run is on its way",
      () =>
        Effect.gen(function* readsTheRunSTelemetryIn() {
          const { wordleExact } = yield* BundledRuns
          const s = yield* appScene({ route: labAt() })
          s.expect(byId("run-status"))
            .toHaveText("Updating…")
            .expect(byId("telemetry"))
            .toHaveAttribute("data-status", "updating")
            .expect(readout("pruned"))
            .toHaveText("—")
            .loaded("inference", wordleExact)
            .expect(byId("run-status"))
            .toHaveText("")
            .expect(byId("telemetry"))
            .toHaveAttribute("data-status", "ready")
            .expect(byId("telemetry"))
            .toHaveAttribute("data-waiting", "false")
            .expect(byId("telemetry"))
            .toHaveText(/^SURVIVING PROBABILITY.*PRUNED PATHS.*UNCERTAINTY.*RUN TIME/u)
            .expect(byId("telemetry"))
            .toHaveText(/^(?![\s\S]*(?:SOLVER|Exact))/u)
            .expect(Locator.text("EFFECT OPS"))
            .toBeAbsent()
            .expect(readout("pruned"))
            .toHaveText(String(wordleExact.report.prunedWorlds))
            .expect(readout("engine"))
            .toHaveText(/^[\d.]+ ms$/u)
            .expect(Locator.attr("data-readout"))
            .toHaveCount(4)
            .expect(engineButton("exact"))
            .toHaveAttribute("aria-pressed", "true")
            .expect(byId("engine-label"))
            .toHaveText("SOLVER")
            .expect(byId("engine"))
            .toHaveText("ExactImportanceParticles")
            .click(Locator.attr("aria-label", /^Clue 1, letter 1 /u))
            .expect(byId("run-status"))
            .toHaveText("Updating…")
            .expect(readout("pruned"))
            .toHaveText(String(wordleExact.report.prunedWorlds))
            .keepPending("inference")
        })
    )

    suite.effect("says Model error, in vermilion, with a way to the Edit Model plate", () =>
      Effect.gen(function* saysModelErrorInVermilionWith() {
        const route = labAt()

        if (!Predicate.isTagged(route, "Lab")) {
          assert.fail("not the lab")
        }

        const s = yield* appScene({ route })
        s.loadFailed("inference", new InferenceFailed({ message: "ExecutionFailure: TypeError: boom", line: 4 }))
          .expect(byId("run-status"))
          .toHaveText("Model error")
          .expect(byId("open-failure"))
          .toHaveText("Open Edit Model →")
          .expect(byId("run-status"))
          .toHaveAttribute("class", /\bis-failed\b/u)
          .expect(byId("telemetry"))
          .toHaveAttribute("data-status", "failed")
          .click(byId("open-failure"))
          .expectExact(Router.patchSearch(AppRoute, route, { plate: "model" }, { history: "push" }))
          .resolve(Router.PatchSearch, "navigated")
      })
    )

    suite.effect("pushes the handler, the plate and the demo into the URL from the kit's own events", () =>
      Effect.gen(function* pushesTheHandlerThePlateAnd() {
        const { wordleExact } = yield* BundledRuns
        const route = labAt()

        if (!Predicate.isTagged(route, "Lab")) {
          assert.fail("not the lab")
        }

        const s = yield* appScene({ route })
        s.loaded("inference", wordleExact)
          .childEmit(ToggleGroup, "engine", ToggleGroupEvents.Toggled({ value: ["importance"] }))
          .expectExact(Router.patchSearch(AppRoute, route, { engine: "importance" }, { history: "push" }))
          .resolve(Router.PatchSearch, "navigated")
          .childEmit(Tabs, "plates", TabsEvents.Selected({ value: "peek", activationDirection: "right" }))
          .expectExact(Router.patchSearch(AppRoute, route, { plate: "peek" }, { history: "push" }))
          .resolve(Router.PatchSearch, "navigated")
          .childEmit(Tabs, "demos", TabsEvents.Selected({ value: "trueskill", activationDirection: "right" }))
          .expectExact(Router.patchSearch(AppRoute, route, { demo: "trueskill" }, { history: "push" }))
          .resolve(Router.PatchSearch, "navigated")
      })
    )
  })

  describe("01 Wordle", () => {
    suite.effect("draws the clue tiles, the surviving answers, and the next guesses, and adds one as a clue", () =>
      Effect.gen(function* drawsTheClueTilesTheSurviving() {
        const { wordleExact } = yield* BundledRuns
        const s = yield* appScene({ route: labAt() })
        s.loaded("inference", wordleExact)
          .expect(Locator.className("tile"))
          .toHaveCount(10)
          .expect(Locator.className("post-row"))
          .toHaveCount(7)
          .expect(Locator.attr("data-word", "MOIST"))
          .toHaveText(/^MOIST.*31\.0%/u)
          .expect(Locator.attr("data-guess"))
          .toHaveCount(6)
          .click(Locator.attr("data-word", "JOUST"))
          .expect(Locator.className("tile"))
          .toHaveCount(15)
          .keepPending("inference")
      })
    )

    suite.effect("offers Reset and Clear only when each would change the board", () =>
      Effect.gen(function* offersResetAndClearOnlyWhen() {
        const { wordleExact } = yield* BundledRuns
        const opening = yield* appScene({ route: labAt() })
        opening
          .loaded("inference", wordleExact)
          .expect(byId("reset-clues"))
          .toBeDisabled()
          .expect(byId("clear-clues"))
          .toBeDisabled(false)
          .click(Locator.attr("aria-label", /^Clue 1, letter 1 C/u))
          .keepPending("inference")
          .expect(byId("reset-clues"))
          .toBeDisabled(false)
        const cleared = yield* appScene({ route: labAt() })
        cleared
          .loaded("inference", wordleExact)
          .click(byId("clear-clues"))
          .keepPending("inference")
          .expect(Locator.className("tile"))
          .toHaveCount(0)
          .expect(byId("clear-clues"))
          .toBeDisabled()
          .expect(byId("reset-clues"))
          .toBeDisabled(false)
      })
    )

    suite.effect("cycles a tile's feedback in place", () =>
      Effect.gen(function* cyclesATileSFeedbackIn() {
        const { wordleExact } = yield* BundledRuns
        const s = yield* appScene({ route: labAt() })
        const tile = Locator.attr("aria-label", /^Clue 1, letter 1 C/u)
        s.loaded("inference", wordleExact)
          .expect(tile)
          .toHaveAttribute("data-mark", "absent")
          .click(tile)
          .expect(tile)
          .toHaveAttribute("data-mark", "present")
          .keepPending("inference")
      })
    )

    suite.effect(
      "selects a secret word to auto-score clues, celebrates solving in N guesses, toggles Hide/Reveal, and switches to manual on tile click",
      () =>
        Effect.gen(function* selectsASecretWordToAuto() {
          const { wordleExact } = yield* BundledRuns
          const s = yield* appScene({ route: labAt() })
          s.loaded("inference", wordleExact)
            .expect(byId("wordle-secret-bar"))
            .toHaveAttribute("data-secret-mode", "auto")
            .expect(byId("secret-word-select"))
            .toExist()
            .expect(byId("wordle-solved-badge"))
            .toBeAbsent()
            .change(byId("secret-word-select"), "GHOST")
            .keepPending("inference")
            .expect(Locator.attr("aria-label", /^Clue 2, letter 3 O/u))
            .toHaveAttribute("data-mark", "exact")
            .expect(Locator.attr("aria-label", /^Clue 2, letter 5 H/u))
            .toHaveAttribute("data-mark", "present")
            .click(byId("toggle-secret-visibility"))
            .expect(byId("wordle-secret-bar"))
            .toHaveAttribute("data-secret-mode", "hidden")
            .expect(byId("secret-word-masked"))
            .toExist()
            .expect(byId("secret-word-select"))
            .toBeAbsent()
            .click(byId("toggle-secret-visibility"))
            .expect(byId("secret-word-select"))
            .toExist()
            .type(byId("guess-input"), "GHOST")
            .click(byId("add-guess"))
            .keepPending("inference")
            .expect(byId("wordle-solved-badge"))
            .toHaveText("✓Solved in 3 guesses")
            .click(Locator.attr("aria-label", /^Clue 1, letter 1 C/u))
            .keepPending("inference")
            .expect(byId("wordle-secret-bar"))
            .toHaveAttribute("data-secret-mode", "manual")
            .expect(byId("secret-manual-note"))
            .toHaveText(/^Switched to manual colors/u)
            .expect(byId("toggle-secret-visibility"))
            .toBeAbsent()
            .click(byId("random-secret-word"))
            .keepPending("inference")
            .expect(byId("wordle-secret-bar"))
            .toHaveAttribute("data-secret-mode", "auto")
            .expect(byId("secret-manual-note"))
            .toBeAbsent()
        })
    )
  })

  describe("the survival tree", () => {
    suite.effect("draws pruned branches, and explains the node a reader clicks", () =>
      Effect.gen(function* drawsPrunedBranchesAndExplainsThe() {
        const { wordleExact } = yield* BundledRuns
        const pruned = wordleExact.report.tree?.find((node) => node.kind === "pruned")
        const world = wordleExact.report.tree?.find((node) => node.kind === "world")
        assert.isDefined(pruned)
        assert.isDefined(world)

        if (pruned === undefined || world === undefined) {
          return
        }

        const s = yield* appScene({ route: labAt() })
        s.loaded("inference", wordleExact)
          .expect(byId("survival-tree"))
          .toExist()
          .expect(byId("tree-heading"))
          .toHaveText("READING THE TREE")
          .expect(byId("tree-note"))
          .toHaveText(defaultNote)
          .expect(byId("survival-tree"))
          .toHaveText(/× eliminated/u)
          .expect(byId("survival-tree"))
          .toHaveText(/^(?![\s\S]*k\.abort)/u)
          .click(Locator.attr("data-node", String(pruned.id)))
          .expect(byId("tree-note"))
          .toHaveText(
            /^The clue “[A-Z]+” contradicts (?:this path|these [\d,]+ paths), so (?:it stops|they stop) here\. .* of the prior probability, and now holds? none\.$/u
          )
          .click(Locator.attr("data-node", String(world.id)))
          .expect(byId("tree-note"))
          .toHaveText(new RegExp(world.value ?? "world", "u"))
          .click(Locator.attr("data-node", String(world.id)))
          .expect(byId("tree-note"))
          .toHaveText(/^Select any node/u)
      })
    )
  })

  describe("02 Sonar", () => {
    suite.effect("pings a clicked cell, and shows the submarine only when revealed", () =>
      Effect.gen(function* pingsAClickedCellAndShows() {
        const { sonarExact } = yield* BundledRuns
        const s = yield* appScene({ route: labAt({ demo: "sonar" }) })
        s.loaded("inference", sonarExact)
          .expect(Locator.attr("data-cell"))
          .toHaveCount(64)
          .expect(byId("sonar-pings"))
          .toHaveText("2 of 9")
          .expect(byId("sub-marker"))
          .toBeAbsent()
          .click(byId("reveal-sub"))
          .expect(byId("sub-marker"))
          .toExist()
          .click(Locator.attr("data-cell", "C6"))
          .expect(byId("sonar-pings"))
          .toHaveText("3 of 9")
          .keepPending("inference")
      })
    )

    suite.effect("stops offering cells as buttons once every ping is used, and says how to start a new hunt", () =>
      Effect.gen(function* stopsOfferingCellsAsButtonsOnce() {
        const { sonarExact } = yield* BundledRuns
        const s = yield* appScene({ route: labAt({ demo: "sonar" }) })
        const cellButtons = Locator.inside(byId("sonar-grid"), Locator.attr("role", "button"))
        s.loaded("inference", sonarExact)
          .expect(cellButtons)
          .toHaveCount(64)
          .expect(byId("sonar-hint"))
          .toHaveText(sonarHint(false))

        for (const cell of ["A1", "B2", "C3", "D4", "E5", "F6", "G7"]) {
          s.click(Locator.attr("data-cell", cell)).keepPending("inference")
        }

        s.expect(byId("sonar-pings"))
          .toHaveText("9 of 9")
          .expect(cellButtons)
          .toHaveCount(0)
          .expect(Locator.inside(byId("sonar-grid"), Locator.attr("tabindex", "0")))
          .toHaveCount(0)
          .expect(Locator.attr("data-cell", "H8"))
          .toHaveAttribute("aria-label", /^Cell H8: posterior .+ \(ping limit reached\)$/u)
          .expect(Locator.attr("data-cell", "H8"))
          .toHaveAttribute("class", /\bis-at-limit\b/u)
          .expect(byId("sonar-hint"))
          .toHaveText("Maximum 9 pings reached — click Clear Pings to start a new hunt.")
          .expect(byId("clear-pings"))
          .toBeDisabled(false)
      })
    )

    suite.effect("sums an edit's outcomes that share a cell: {x, y, flag} reads as one cell holding all of it", () =>
      Effect.gen(function* sumsAnEditSOutcomesThat() {
        const { sonarExact } = yield* BundledRuns
        const source = bundledModelSource.sonar

        const custom: InferenceRun = {
          ...sonarExact,
          edited: true,
          source,
          report: {
            ...sonarExact.report,
            posterior: [
              { key: '{"x":0,"y":0,"flag":true}', value: { x: 0, y: 0, flag: true }, prob: 0.5 },
              { key: '{"x":0,"y":0,"flag":false}', value: { x: 0, y: 0, flag: false }, prob: 0.5 },
            ],
            support: 2,
            marginals: [],
            cells: [],
          },
        }

        const s = yield* appScene({ route: labAt({ demo: "sonar" }) })
        s.loaded("inference", custom)
          .expect(Locator.attr("data-cell", "A1"))
          .toHaveAttribute("aria-label", "Ping A1: probability 100.0%")
          .expect(byId("sonar-best"))
          .toHaveText("A1 · 100.0%")
          .expect(byId("sonar-grid"))
          .toHaveAttribute("aria-label", /^Sonar grid\. Most likely position A1\./u)
      })
    )

    suite.effect("reads a cell from the engine's sums over the whole support, not the cut posterior list", () =>
      Effect.gen(function* readsACellFromTheEngine() {
        const { sonarExact } = yield* BundledRuns

        const posterior = Array.from({ length: 256 }, (_, tag) => {
          const value = { x: 0, y: 0, tag }

          return { key: JSON.stringify(value), value, prob: 1 / 512 }
        })

        const custom: InferenceRun = {
          ...sonarExact,
          edited: true,
          source: `${bundledModelSource.sonar}\n// mine`,
          report: { ...sonarExact.report, posterior, support: 512, marginals: [], cells: [{ x: 0, y: 0, prob: 1 }] },
        }

        const s = yield* appScene({ route: labAt({ demo: "sonar" }) })
        s.loaded("inference", custom)
          .expect(Locator.attr("data-cell", "A1"))
          .toHaveAttribute("aria-label", "Ping A1: probability 100.0%")
          .expect(Locator.attr("data-cell", "B1"))
          .toHaveAttribute("aria-label", "Ping B1: probability 0%")
          .expect(byId("sonar-best"))
          .toHaveText("A1 · 100.0%")
      })
    )

    suite.effect(
      "describes pings and drift for the bundled model only: an edit's figure says it is the custom model's",
      () =>
        Effect.gen(function* describesPingsAndDriftForThe() {
          const { sonarExact } = yield* BundledRuns
          const bundled = yield* appScene({ route: labAt({ demo: "sonar" }) })
          bundled
            .loaded("inference", sonarExact)
            .expect(Locator.text("Each ping weighs candidate positions by how closely"))
            .toHaveCount(1)
            .expect(Locator.text("from your custom model"))
            .toBeAbsent()
          const custom: InferenceRun = { ...sonarExact, edited: true, source: `${bundledModelSource.sonar}\n// mine` }
          const edited = yield* appScene({ route: labAt({ demo: "sonar" }) })
          edited
            .loaded("inference", custom)
            .expect(Locator.text("Showing cell probabilities from your custom model.", { exact: true }))
            .toHaveCount(1)
            .expect(Locator.text("Each ping weighs"))
            .toBeAbsent()
            .expect(Locator.text("drift one cell"))
            .toBeAbsent()
        })
    )
  })

  describe("03 Bayes & Monty Hall", () => {
    suite.effect("checks the exact posterior against Bayes' theorem on the page", () =>
      Effect.gen(function* checksTheExactPosteriorAgainstBayes() {
        const { bayesExact } = yield* BundledRuns
        const s = yield* appScene({ route: labAt({ demo: "bayes" }) })
        const analytic = `${(analyticSick(initialBayes) * 100).toFixed(1)}%`
        s.loaded("inference", bayesExact)
          .expect(byId("bayes-check"))
          .toHaveText(new RegExp(analytic.replace(".", "\\."), "u"))
          .expect(byId("bayes-bars"))
          .toExist()
          .type(byId("slider-prevalence"), "0.05")
          .keepPending("inference")
      })
    )

    suite.effect("keeps the controls and the prior while the first run is pending, with no 0% posterior", () =>
      Effect.gen(function* keepsTheControlsAndThePrior() {
        const s = yield* appScene({ route: labAt({ demo: "bayes" }) })
        s.expect(byId("slider-prevalence"))
          .toExist()
          .expect(byId("bayes-check"))
          .toHaveAttribute("data-posterior-state", "pending")
          .expect(byId("bayes-check"))
          .toHaveText(/Computing posterior…$/u)
          .expect(byId("bayes-check"))
          .toHaveText(noZeroPercent)
          .expect(byId("bayes-bars"))
          .toHaveText(noZeroPercent)
          .expect(Locator.attr("data-posterior", "Sick"))
          .toHaveText("—")
          .expect(Locator.attr("data-posterior", "Healthy"))
          .toHaveText("—")
          .expect(Locator.className("bar-prior"))
          .toHaveCount(2)
          .expect(Locator.className("bar-post"))
          .toHaveCount(0)
          .expect(Locator.text("sampler gives"))
          .toBeAbsent()
          .keepPending("inference")
      })
    )

    suite.effect("says the first run failed, rather than that it is still computing, when there is no posterior", () =>
      Effect.gen(function* saysTheFirstRunFailedRather() {
        const s = yield* appScene({ route: labAt({ demo: "bayes" }) })
        s.loadFailed(
          "inference",
          new InferenceFailed({ message: "ExecutionFailure: RangeError: p.factor got NaN", line: 3 })
        )
          .expect(byId("run-status"))
          .toHaveText("Model error")
          .expect(byId("bayes-check"))
          .toHaveAttribute("data-posterior-state", "failed")
          .expect(byId("bayes-check"))
          .toHaveText(/The model hit an error\. Open Edit Model to see where\.$/u)
          .expect(byId("bayes-check"))
          .toHaveText(/^(?![\s\S]*Computing posterior)/u)
          .expect(byId("bayes-bars"))
          .toHaveText(noZeroPercent)
          .expect(Locator.className("bar-post"))
          .toHaveCount(0)
      })
    )

    suite.effect("says the sampler is exhausted, or the evidence impossible, instead of a 0% posterior", () =>
      Effect.gen(function* saysTheSamplerIsExhaustedOr() {
        const { bayesExact } = yield* BundledRuns
        const sampled = yield* appScene({ route: labAt({ demo: "bayes", engine: "importance" }) })
        sampled
          .loaded("inference", exhaustedRun(bayesExact, "importance"))
          .expect(byId("slider-prevalence"))
          .toExist()
          .expect(byId("bayes-check"))
          .toHaveAttribute("data-posterior-state", "exhausted")
          .expect(byId("bayes-check"))
          .toHaveText(/0 \/ 600 samples matched the evidence: the sampler came up empty/u)
          .expect(readout("entropy"))
          .toHaveText("—")
          .expect(byId("bayes-check"))
          .toHaveText(noZeroPercent)
          .expect(byId("bayes-bars"))
          .toHaveText(noZeroPercent)
          .expect(Locator.attr("data-posterior", "Sick"))
          .toHaveText("—")
          .expect(Locator.className("bar-post"))
          .toHaveCount(0)
          .expect(Locator.text("importance sampler gives"))
          .toBeAbsent()
        const exact = yield* appScene({ route: labAt({ demo: "bayes" }) })
        exact
          .loaded("inference", exhaustedRun(bayesExact, "exact"))
          .expect(byId("bayes-check"))
          .toHaveText(/0 surviving probability \(exact proof\): this evidence is impossible under the model/u)
          .expect(readout("entropy"))
          .toHaveText("—")
          .expect(byId("bayes-bars"))
          .toHaveText(noZeroPercent)
          .expect(Locator.text("Identical"))
          .toBeAbsent()
      })
    )

    suite.effect(
      "withholds stale Bayes posteriors and exhaustion notes whenever controls change until the matching run lands",
      () =>
        Effect.gen(function* withholdsStaleBayesPosteriorsAndExhaustion() {
          const { bayesExact } = yield* BundledRuns
          const medical = yield* appScene({ route: labAt({ demo: "bayes" }) })
          medical
            .loaded("inference", bayesExact)
            .childEmit(ToggleGroup, "positives", ToggleGroupEvents.Toggled({ value: ["2"] }))
            .expect(readout("surviving"))
            .toHaveText("—")
            .expect(byId("survival-tree"))
            .toBeAbsent()
            .expect(byId("bayes-check"))
            .toHaveAttribute("data-posterior-state", "pending")
            .expect(byId("bayes-check"))
            .toHaveText(/Computing posterior…$/u)
            .expect(byId("bayes-check"))
            .toHaveText(/^(?![\s\S]*exact solver gives)/u)
            .expect(Locator.attr("data-posterior", "Sick"))
            .toHaveText("—")
            .expect(Locator.className("bar-post"))
            .toHaveCount(0)
            .keepPending("inference")

          const toMonty = yield* appScene({ route: labAt({ demo: "bayes", engine: "importance" }) })
          toMonty
            .loaded("inference", exhaustedRun(bayesExact, "importance"))
            .childEmit(ToggleGroup, "bayes-kind", ToggleGroupEvents.Toggled({ value: ["monty"] }))
            .expect(readout("surviving"))
            .toHaveText("—")
            .expect(byId("bayes-check"))
            .toHaveAttribute("data-posterior-state", "pending")
            .expect(byId("bayes-check"))
            .toHaveText(/Computing posterior…$/u)
            .expect(byId("bayes-check"))
            .toHaveText(/^(?![\s\S]*0 \/ 600 samples)/u)
            .expect(byId("bayes-bars"))
            .toHaveText(noZeroPercent)
            .keepPending("inference")

          const montyExhausted: InferenceRun = {
            ...exhaustedRun(bayesExact, "exact"),
            inputKey: JSON.stringify(bayesInput({ ...initialBayes, kind: "monty", doors: 4, pick: 0 })),
          }

          const toMedical = yield* appScene({ route: labAt({ demo: "bayes" }) })
          toMedical
            .loaded("inference", bayesExact)
            .childEmit(ToggleGroup, "bayes-kind", ToggleGroupEvents.Toggled({ value: ["monty"] }))
            .keepPending("inference")
            .childEmit(ToggleGroup, "doors", ToggleGroupEvents.Toggled({ value: ["4"] }))
            .loaded("inference", montyExhausted)
            .expect(byId("bayes-check"))
            .toHaveAttribute("data-posterior-state", "exhausted")
            .childEmit(ToggleGroup, "bayes-kind", ToggleGroupEvents.Toggled({ value: ["medical"] }))
            .expect(readout("surviving"))
            .toHaveText("—")
            .expect(byId("bayes-check"))
            .toHaveAttribute("data-posterior-state", "pending")
            .expect(byId("bayes-check"))
            .toHaveText(/Computing posterior…$/u)
            .expect(byId("bayes-check"))
            .toHaveText(/^(?![\s\S]*exact proof)/u)
            .keepPending("inference")

          const montyPick1: InferenceRun = {
            ...bayesExact,
            inputKey: JSON.stringify(bayesInput({ ...initialBayes, kind: "monty", doors: 3, pick: 0 })),
            report: {
              ...bayesExact.report,
              posterior: [
                { key: '"Door 1"', value: "Door 1", prob: 1 / 3 },
                { key: '"Door 2"', value: "Door 2", prob: 2 / 3 },
                { key: '"Door 3"', value: "Door 3", prob: 0 },
              ],
            },
          }

          const pickShift = yield* appScene({ route: labAt({ demo: "bayes" }) })
          pickShift
            .loaded("inference", bayesExact)
            .childEmit(ToggleGroup, "bayes-kind", ToggleGroupEvents.Toggled({ value: ["monty"] }))
            .loaded("inference", montyPick1)
            .expect(byId("bayes-check"))
            .toHaveText("Staying with Door 1 carries 33.3% of the surviving probability.")
            .childEmit(ToggleGroup, "pick", ToggleGroupEvents.Toggled({ value: ["2"] }))
            .expect(byId("bayes-check"))
            .toHaveAttribute("data-posterior-state", "pending")
            .expect(byId("bayes-check"))
            .toHaveText(/Computing posterior…$/u)
            .expect(byId("bayes-check"))
            .toHaveText(noZeroPercent)
            .expect(Locator.attr("data-posterior", "Door 3"))
            .toHaveText("—")
            .keepPending("inference")
        })
    )
  })

  describe("04 TrueSkill", () => {
    suite.effect("adds a match to the ledger, and ranks the four players", () =>
      Effect.gen(function* addsAMatchToTheLedger() {
        const { trueskillExact } = yield* BundledRuns
        const s = yield* appScene({ route: labAt({ demo: "trueskill" }) })
        s.loaded("inference", trueskillExact)
          .expect(Locator.attr("data-rank"))
          .toHaveCount(4)
          .expect(Locator.attr("data-flip"))
          .toHaveCount(3)
          .click(byId("add-match"))
          .expect(Locator.attr("data-flip"))
          .toHaveCount(4)
          .keepPending("inference")
      })
    )

    suite.effect("draws the prior alone while the first run is pending, never 0.00 ± 0.00", () =>
      Effect.gen(function* drawsThePriorAloneWhileThe() {
        const s = yield* appScene({ route: labAt({ demo: "trueskill" }) })
        s.expect(Locator.attr("data-flip"))
          .toHaveCount(3)
          .expect(byId("add-match"))
          .toExist()
          .expect(byId("trueskill-status"))
          .toHaveAttribute("data-posterior-state", "pending")
          .expect(byId("trueskill-status"))
          .toHaveText(/^Computing posterior…/u)
          .expect(Locator.text("0.00 ± 0.00"))
          .toBeAbsent()
          .expect(Locator.attr("data-rank"))
          .toHaveCount(0)
          .expect(Locator.className("skill-prior"))
          .toHaveCount(4)
          .expect(Locator.className("skill-post"))
          .toHaveCount(0)
          .expect(Locator.className("skill-mean"))
          .toHaveCount(0)
          .expect(Locator.text("μ —"))
          .toHaveCount(4)
          .keepPending("inference")
      })
    )

    suite.effect("says the first run failed, rather than that it is still computing, and ranks nobody", () =>
      Effect.gen(function* saysTheFirstRunFailedRather() {
        const s = yield* appScene({ route: labAt({ demo: "trueskill" }) })
        s.loadFailed("inference", new InferenceFailed({ message: "ExecutionFailure: TypeError: boom", line: 4 }))
          .expect(byId("trueskill-status"))
          .toHaveAttribute("data-posterior-state", "failed")
          .expect(byId("trueskill-status"))
          .toHaveText("The model hit an error. Open Edit Model to see where.")
          .expect(Locator.text("0.00 ± 0.00"))
          .toBeAbsent()
          .expect(Locator.attr("data-rank"))
          .toHaveCount(0)
          .expect(Locator.className("skill-prior"))
          .toHaveCount(4)
          .expect(Locator.className("skill-post"))
          .toHaveCount(0)
      })
    )

    suite.effect(
      "describes match weights for the bundled model only: an edit's figure says it is the custom model's",
      () =>
        Effect.gen(function* describesMatchWeightsForTheBundled() {
          const { trueskillExact } = yield* BundledRuns
          const bundled = yield* appScene({ route: labAt({ demo: "trueskill" }) })
          bundled
            .loaded("inference", trueskillExact)
            .expect(Locator.text("Each match weighs skill pairings by how likely that win and margin are."))
            .toHaveCount(1)
            .expect(Locator.text("from your custom model"))
            .toBeAbsent()
            .expect(Locator.className("skill-prior"))
            .toHaveCount(4)
            .expect(Locator.className("legend-prior"))
            .toHaveText("prior")

          const custom: InferenceRun = {
            ...trueskillExact,
            edited: true,
            source: `${bundledModelSource.trueskill}\n// mine`,
          }

          const edited = yield* appScene({ route: labAt({ demo: "trueskill" }) })
          edited
            .loaded("inference", custom)
            .expect(Locator.attr("data-rank"))
            .toHaveCount(4)
            .expect(Locator.className("legend"))
            .toHaveText("posterior Showing skill posteriors from your custom model.")
            .expect(Locator.text("Each match weighs"))
            .toBeAbsent()
            .expect(Locator.className("skill-post"))
            .toHaveCount(4)
            .expect(Locator.className("skill-prior"))
            .toHaveCount(0)
            .expect(Locator.className("legend-prior"))
            .toBeAbsent()
        })
    )

    suite.effect(
      "summarizes an edited model that returns no tier per player, instead of ranking four players on zeros",
      () =>
        Effect.gen(function* summarizesAnEditedModelThatReturns() {
          const { trueskillExact } = yield* BundledRuns

          const scalar: InferenceRun = {
            ...trueskillExact,
            edited: true,
            source: `${bundledModelSource.trueskill}\n// mine`,
            report: {
              ...trueskillExact.report,
              posterior: [
                { key: '"Ada"', value: "Ada", prob: 0.625 },
                { key: '"Grace"', value: "Grace", prob: 0.375 },
              ],
              support: 2,
              marginals: [],
            },
          }

          const s = yield* appScene({ route: labAt({ demo: "trueskill" }) })
          s.loaded("inference", scalar)
            .expect(byId("trueskill-status"))
            .toHaveAttribute("data-posterior-state", "custom")
            .expect(byId("trueskill-status"))
            .toHaveText(
              "This model returns no tier per player, so there is no skill ranking to draw. Its posterior: Ada 62.5% · " +
                "Grace 37.5%."
            )
            .expect(Locator.text("0.00 ± 0.00"))
            .toBeAbsent()
            .expect(Locator.attr("data-rank"))
            .toHaveCount(0)
            .expect(Locator.className("skill"))
            .toHaveCount(0)
            .expect(Locator.className("skill-post"))
            .toHaveCount(0)
            .expect(Locator.className("skill-prior"))
            .toHaveCount(0)
            .expect(Locator.className("legend"))
            .toBeAbsent()
            .expect(Locator.text("Showing skill posteriors"))
            .toBeAbsent()
        })
    )

    suite.effect("summarizes an edited model whose tiers fall outside 1..7, instead of ranking them on zeros", () =>
      Effect.gen(function* summarizesAnEditedModelWhoseTiers() {
        const { trueskillExact } = yield* BundledRuns
        const value = { Ada: 8, Bayes: 8, Gauss: 8, Laplace: 8 }

        const outOfRange: InferenceRun = {
          ...trueskillExact,
          edited: true,
          source: `${bundledModelSource.trueskill}\n// mine`,
          report: {
            ...trueskillExact.report,
            posterior: [{ key: JSON.stringify(value), value, prob: 1 }],
            support: 1,
            marginals: Object.keys(value).map((field) => ({ field, values: [{ value: 8, prob: 1 }] })),
          },
        }

        const s = yield* appScene({ route: labAt({ demo: "trueskill" }) })
        s.loaded("inference", outOfRange)
          .expect(byId("trueskill-status"))
          .toHaveAttribute("data-posterior-state", "custom")
          .expect(Locator.text("0.00 ± 0.00"))
          .toBeAbsent()
          .expect(Locator.attr("data-rank"))
          .toHaveCount(0)
          .expect(Locator.className("skill"))
          .toHaveCount(0)
          .expect(Locator.className("skill-prior"))
          .toHaveCount(0)
          .expect(Locator.className("legend"))
          .toBeAbsent()
      })
    )

    suite.effect("names an exhausted sampler or impossible evidence, and ranks nobody on zeros", () =>
      Effect.gen(function* namesAnExhaustedSamplerOrImpossible() {
        const { trueskillExact } = yield* BundledRuns
        const sampled = yield* appScene({ route: labAt({ demo: "trueskill", engine: "smc" }) })
        sampled
          .loaded("inference", exhaustedRun(trueskillExact, "smc"))
          .expect(byId("trueskill-status"))
          .toHaveAttribute("data-posterior-state", "exhausted")
          .expect(byId("trueskill-status"))
          .toHaveText(/^0 \/ 48 particles survived: the filter came up empty/u)
          .expect(Locator.text("0.00 ± 0.00"))
          .toBeAbsent()
          .expect(Locator.attr("data-rank"))
          .toHaveCount(0)
          .expect(Locator.className("skill-post"))
          .toHaveCount(0)
          .expect(Locator.className("skill-prior"))
          .toHaveCount(4)
          .expect(byId("add-match"))
          .toExist()
        const exact = yield* appScene({ route: labAt({ demo: "trueskill" }) })
        exact
          .loaded("inference", exhaustedRun(trueskillExact, "exact"))
          .expect(byId("trueskill-status"))
          .toHaveText(/^0 surviving probability \(exact proof\): this evidence is impossible/u)
          .expect(Locator.text("0.00 ± 0.00"))
          .toBeAbsent()
          .expect(Locator.attr("data-rank"))
          .toHaveCount(0)
          .expect(Locator.className("skill-prior"))
          .toHaveCount(4)
          .expect(Locator.className("legend-prior"))
          .toHaveText("prior")
      })
    )

    suite.effect("draws an edit that observes false with its status alone: no bundled prior, no posterior legend", () =>
      Effect.gen(function* drawsAnEditThatObservesFalse() {
        const { trueskillExact } = yield* BundledRuns

        const source = bundledModelSource.trueskill.replace(
          "  return skills\n",
          "  prob.observe(false)\n  return skills\n"
        )

        assert.notStrictEqual(source, bundledModelSource.trueskill)
        const impossible: InferenceRun = { ...exhaustedRun(trueskillExact, "exact"), edited: true, source }
        const s = yield* appScene({ route: labAt({ demo: "trueskill" }) })
        s.loaded("inference", impossible)
          .expect(byId("trueskill-status"))
          .toHaveAttribute("data-posterior-state", "exhausted")
          .expect(byId("trueskill-status"))
          .toHaveText(/^0 surviving probability \(exact proof\)/u)
          .expect(Locator.className("skill"))
          .toHaveCount(0)
          .expect(Locator.className("skill-prior"))
          .toHaveCount(0)
          .expect(Locator.className("legend"))
          .toBeAbsent()
          .expect(Locator.text("Showing skill posteriors"))
          .toBeAbsent()
      })
    )
  })

  describe("the model under the figure", () => {
    suite.effect(
      "shows the model's own code, highlighted, with the solver it runs under and the way to the editor",
      () =>
        Effect.gen(function* showsTheModelSOwnCode() {
          const { wordleExact } = yield* BundledRuns
          const route = labAt()

          if (!Predicate.isTagged(route, "Lab")) {
            assert.fail("not the lab")
          }

          const s = yield* appScene({ route })
          const wordleLines = bundledModelSource.wordle.split("\n")
          const first = wordleLines.findIndex((line) => line.startsWith("export function model("))
          const last = wordleLines.indexOf("}", first)
          s.loaded("inference", wordleExact)
            .expect(plateTab("tree"))
            .toHaveText("Survival Tree")
            .expect(plateTab("model"))
            .toHaveText("Edit Model")
            .expect(plateTab("peek"))
            .toBeAbsent()
            .expect(byId("model-panel-title"))
            .toHaveText(`wordle.model.ts · lines ${first + 1}–${last + 1} · UNCHANGED UNDER EXACT`)
            .expect(byId("model-pill"))
            .toBeAbsent()
            .expect(byId("model-failure"))
            .toBeAbsent()
            .expect(Locator.inside(byId("model-code"), Locator.className("code-num")))
            .toHaveCount(last - first + 1)
            .expect(Locator.inside(byId("model-code"), Locator.attr("data-line", String(last + 1))))
            .toHaveText(`${last + 1}}`)
            .expect(Locator.inside(byId("model-code"), Locator.attr("data-line", String(first + 1))))
            .toHaveText(`${first + 1}export function model(`)
            .expect(Locator.inside(byId("model-code"), Locator.attr("data-line", String(first))))
            .toBeAbsent()
            .expect(Locator.inside(byId("model-code"), Locator.className("tk-prob")))
            .toHaveCount(2)
            .expect(Locator.inside(byId("model-code"), Locator.text("prob.categorical", { exact: true })))
            .toHaveAttribute("class", "tk-prob")
            .expect(Locator.inside(byId("model-code"), Locator.className("tk-keyword")))
            .toExist()
            .expect(Locator.inside(byId("model-code"), Locator.className("tk-comment")))
            .toExist()
            .expect(byId("model-code"))
            .toHaveText(/^(?![\s\S]*import type)/u)
            .click(byId("edit-model"))
            .expectExact(Router.patchSearch(AppRoute, route, { plate: "model" }, { history: "push" }))
            .resolve(Router.PatchSearch, "navigated")
        })
    )

    suite.effect("names the solver and the figure it draws, and shows the Bayes problem on screen", () =>
      Effect.gen(function* namesTheSolverAndTheFigure() {
        const { bayesExact, wordleImportance, wordleSmc } = yield* BundledRuns
        const importance = yield* appScene({ route: labAt({ engine: "importance" }) })
        importance
          .loaded("inference", wordleImportance)
          .expect(plateTab("tree"))
          .toHaveText("Convergence")
          .expect(byId("model-panel-title"))
          .toHaveText(/^wordle\.model\.ts · lines \d+–\d+ · UNCHANGED UNDER IMPORTANCE$/u)
          .expect(Locator.inside(Locator.attr("data-readout", "engine"), Locator.className("readout-label")))
          .toHaveText("SAMPLES")
          .expect(readout("engine"))
          .toHaveText(/^600 · [\d.]+ ms$/u)
          .expect(Locator.text("IMPORTANCE SAMPLING · CONVERGENCE"))
          .toExist()
          .expect(Locator.text("EFFECTIVE SAMPLES"))
          .toExist()
        const particles = yield* appScene({ route: labAt({ engine: "smc" }) })
        particles
          .loaded("inference", wordleSmc)
          .expect(plateTab("tree"))
          .toHaveText("Particle Filter")
          .expect(byId("model-panel-title"))
          .toHaveText(/^wordle\.model\.ts · lines \d+–\d+ · UNCHANGED UNDER PARTICLES$/u)
          .expect(Locator.inside(Locator.attr("data-readout", "engine"), Locator.className("readout-label")))
          .toHaveText("PARTICLES")
          .expect(readout("engine"))
          .toHaveText(/^256 · [\d.]+ ms$/u)
          .expect(Locator.text("PARTICLE FILTER · RESAMPLING"))
          .toExist()
          .expect(Locator.text("CLONED"))
          .toExist()
          .expect(Locator.text("k.clone()"))
          .toBeAbsent()
        const bayesLines = bundledModelSource.bayes.split("\n")
        const medical = bayesLines.findIndex((line) => line.startsWith("function medical(")) + 1
        const monty = bayesLines.findIndex((line) => line.startsWith("function monty(")) + 1
        const firstLine = (line: number) => Locator.inside(byId("model-code"), Locator.attr("data-line", String(line)))
        const bayes = yield* appScene({ route: labAt({ demo: "bayes" }) })
        bayes
          .loaded("inference", bayesExact)
          .expect(firstLine(medical))
          .toHaveText(`${medical}function medical(prob: Prob, input: MedicalInput) {`)
          .expect(firstLine(monty))
          .toBeAbsent()
          .expect(byId("bayes-check"))
          .toHaveText(/ForkScript's exact solver gives 15\.4%\. Identical\.$/u)
          .childEmit(ToggleGroup, "bayes-kind", ToggleGroupEvents.Toggled({ value: ["monty"] }))
          .expect(firstLine(monty))
          .toHaveText(`${monty}function monty(prob: Prob, input: MontyInput) {`)
          .expect(byId("bayes-check"))
          .toHaveAttribute("data-posterior-state", "pending")
          .expect(byId("bayes-check"))
          .toHaveText("Computing posterior…")
          .expect(byId("bayes-bars"))
          .toHaveText(noZeroPercent)
          .keepPending("inference")
      })
    )
  })

  describe("what the page claims", () => {
    suite.effect("disables Add clue until the guess is a five-letter word", () =>
      Effect.gen(function* disablesAddClueUntilTheGuess() {
        const { wordleExact } = yield* BundledRuns
        const s = yield* appScene({ route: labAt() })
        s.loaded("inference", wordleExact)
          .expect(byId("add-guess"))
          .toBeDisabled()
          .type(byId("guess-input"), "JOU")
          .expect(byId("add-guess"))
          .toBeDisabled()
          .type(byId("guess-input"), "JOUST")
          .expect(byId("add-guess"))
          .toBeDisabled(false)
      })
    )

    suite.effect("disables every control that would add a clue at the sixth row, and says why", () =>
      Effect.gen(function* disablesEveryControlThatWouldAdd() {
        const { wordleExact } = yield* BundledRuns
        const s = yield* appScene({ route: labAt() })
        s.loaded("inference", wordleExact)
          .expect(byId("guess-input"))
          .toBeDisabled(false)
          .click(Locator.attr("data-word", "MOIST"))
          .keepPending("inference")
          .click(Locator.attr("data-word", "POSIT"))
          .keepPending("inference")
          .click(Locator.attr("data-word", "JOIST"))
          .keepPending("inference")
          .click(Locator.attr("data-word", "FOIST"))
          .keepPending("inference")
          .expect(Locator.className("tile-row"))
          .toHaveCount(6)
          .expect(byId("guess-input"))
          .toBeDisabled()
          .expect(byId("add-guess"))
          .toBeDisabled()
          .expect(Locator.attr("data-word", "JOUST"))
          .toBeDisabled()
          .expect(Locator.attr("data-guess"))
          .toHaveCount(0)
          .expect(byId("next-guess-note"))
          .toHaveText("6 clues used — reset or clear to try another sequence.")
          .expect(byId("wordle-hint"))
          .toHaveText(limitNote(6))
          .expect(byId("reset-clues"))
          .toBeDisabled(false)
          .expect(byId("clear-clues"))
          .toBeDisabled(false)
      })
    )

    suite.effect(
      "draws a custom Wordle model's non-word outcomes as they are, with no Wordle reading laid over them",
      () =>
        Effect.gen(function* drawsACustomWordleModelS() {
          const { wordleExact } = yield* BundledRuns
          const source = bundledModelSource.wordle.replace("  return answer\n", "  return answer.length\n")

          const custom: InferenceRun = {
            ...wordleExact,
            edited: true,
            source,
            report: {
              ...wordleExact.report,
              posterior: [
                { key: "1", value: 1, prob: 0.625 },
                { key: '{"a":1}', value: { a: 1 }, prob: 0.375 },
              ],
              support: 2,
              marginals: [],
            },
          }

          const s = yield* appScene({ route: labAt() })
          s.loaded("inference", custom)
            .expect(byId("wordle-custom"))
            .toHaveText(/^Custom model output/u)
            .expect(Locator.className("post-row"))
            .toHaveCount(2)
            .expect(Locator.attr("data-outcome", "1"))
            .toHaveText(/^1.*62\.5%$/u)
            .expect(Locator.attr("data-outcome", '{"a":1}'))
            .toExist()
            .expect(Locator.attr("data-word"))
            .toHaveCount(0)
            .expect(Locator.attr("data-guess"))
            .toHaveCount(0)
            .expect(byId("wordle-hint"))
            .toHaveText("Click any tile to cycle absent / misplaced / exact.Tap a tile to cycle its color.")
            .expect(Locator.text("INFO GAIN"))
            .toBeAbsent()
            .expect(Locator.text("No answer"))
            .toBeAbsent()
            .expect(Locator.text("No candidate"))
            .toBeAbsent()
            .expect(Locator.text("smaller"))
            .toBeAbsent()
            .expect(byId("model-edited"))
            .toHaveText("YOUR EDIT")
            .expect(byId("model-code"))
            .toHaveText(/return answer\.length/u)
        })
    )

    suite.effect("says the board is solved instead of offering 0.00-bit guesses when one candidate remains", () =>
      Effect.gen(function* saysTheBoardIsSolvedInstead() {
        const { wordleExact } = yield* BundledRuns

        const solved: InferenceRun = {
          ...wordleExact,
          report: { ...wordleExact.report, posterior: [{ key: '"MOIST"', value: "MOIST", prob: 1 }], support: 1 },
        }

        const s = yield* appScene({ route: labAt() })
        s.loaded("inference", solved)
          .expect(Locator.attr("data-guess"))
          .toHaveCount(0)
          .expect(byId("next-guess-note"))
          .toHaveText("Solved — only one candidate remains.")
          .expect(Locator.text("SUGGESTED NEXT GUESS"))
          .toBeAbsent()
      })
    )

    suite.effect('keeps "solved" for Exact: a sampler that drew one answer says so and points to Exact', () =>
      Effect.gen(function* keepsSolvedForExactASampler() {
        const { wordleImportance, wordleSmc } = yield* BundledRuns

        for (const [engine, run] of [
          ["importance", wordleImportance],
          ["smc", wordleSmc],
        ] as const) {
          const sampled: InferenceRun = {
            ...run,
            report: { ...run.report, posterior: [{ key: '"MOIST"', value: "MOIST", prob: 1 }], support: 1 },
          }

          const s = yield* appScene({ route: labAt({ engine }) })
          s.loaded("inference", sampled)
            .expect(byId("next-guess-note"))
            .toHaveText("Only one candidate appeared in this sample — switch to Exact to confirm.")
            .expect(Locator.text("Solved"))
            .toBeAbsent()
            .expect(Locator.text("SUGGESTED NEXT GUESS"))
            .toBeAbsent()
        }
      })
    )

    suite.effect("names an edited model's empty clue list as such, not as every dictionary word still possible", () =>
      Effect.gen(function* namesAnEditedModelSEmpty() {
        const { wordleExact } = yield* BundledRuns
        const source = bundledModelSource.wordle.replace("  return answer\n", "  return answer.length\n")

        const custom: InferenceRun = {
          ...wordleExact,
          edited: true,
          source,
          report: { ...wordleExact.report, posterior: [{ key: "5", value: 5, prob: 1 }], support: 1, marginals: [] },
        }

        const s = yield* appScene({ route: labAt() })
        s.loaded("inference", custom)
          .click(byId("clear-clues"))
          .keepPending("inference")
          .keepPending("fallback")
          .expect(Locator.className("tile-empty"))
          .toHaveText("No clues entered — running your custom model with an empty clue list.")
      })
    )

    suite.effect(
      "reads an edit's string outcomes that aren't five-letter answers as custom output, not Wordle guesses",
      () =>
        Effect.gen(function* readsAnEditSStringOutcomes() {
          const { wordleExact } = yield* BundledRuns
          const source = bundledModelSource.wordle.replace("  return answer\n", '  return "Heads"\n')

          const custom: InferenceRun = {
            ...wordleExact,
            edited: true,
            source,
            report: {
              ...wordleExact.report,
              posterior: [
                { key: '"Heads"', value: "Heads", prob: 0.75 },
                { key: '"Tails extended"', value: "Tails extended", prob: 0.25 },
              ],
              support: 2,
              marginals: [],
            },
          }

          const s = yield* appScene({ route: labAt() })
          s.loaded("inference", custom)
            .expect(byId("wordle-custom"))
            .toHaveText(/^Custom model output/u)
            .expect(Locator.attr("data-outcome", "Heads"))
            .toHaveText(/^Heads.*75\.0%$/u)
            .expect(Locator.attr("data-word"))
            .toHaveCount(0)
            .expect(Locator.attr("data-guess"))
            .toHaveCount(0)
            .expect(Locator.text("INFO GAIN"))
            .toBeAbsent()
            .expect(Locator.text("SUGGESTED NEXT GUESS"))
            .toBeAbsent()
        })
    )

    suite.effect(
      "names an edit's empty exact posterior as ruled out by the model's observations, not contradicting clues",
      () =>
        Effect.gen(function* namesAnEditSEmptyExact() {
          const { wordleExact } = yield* BundledRuns

          const source = bundledModelSource.wordle.replace(
            "  return answer\n",
            "  prob.observe(false)\n  return answer\n"
          )

          const empty: InferenceRun = {
            ...wordleExact,
            edited: true,
            source,
            report: { ...wordleExact.report, posterior: [], support: 0, worlds: 0, survivingMass: 0, marginals: [] },
          }

          const s = yield* appScene({ route: labAt() })
          s.loaded("inference", empty)
            .expect(Locator.className("post-empty"))
            .toHaveText(
              "0% surviving (exact proof): every path was ruled out by the model's observations. Edit the model, cycle " +
                "a tile, or reset."
            )
            .expect(Locator.text("contradict each other"))
            .toBeAbsent()
            .expect(byId("wordle-hint"))
            .toHaveText("Click any tile to cycle absent / misplaced / exact.Tap a tile to cycle its color.")
            .expect(Locator.text("click a word"))
            .toBeAbsent()
            .expect(Locator.text("tap a word"))
            .toBeAbsent()
        })
    )

    suite.effect(
      "names the bundled model's empty exact posterior by its dictionary, true however the clues ruled it out",
      () =>
        Effect.gen(function* namesTheBundledModelSEmpty() {
          const { wordleExact } = yield* BundledRuns

          const empty: InferenceRun = {
            ...wordleExact,
            report: { ...wordleExact.report, posterior: [], support: 0, worlds: 0, survivingMass: 0, marginals: [] },
          }

          const s = yield* appScene({ route: labAt() })
          s.loaded("inference", empty)
            .expect(Locator.className("post-empty"))
            .toHaveText(
              "0% surviving (exact proof): no word in the model's dictionary matches these clues. Cycle a tile or reset."
            )
            .expect(byId("wordle-hint"))
            .toHaveText("Click any tile to cycle absent / misplaced / exact.Tap a tile to cycle its color.")
        })
    )

    suite.effect("gives an edit's five-letter answers outside the lexicon their real information gain", () =>
      Effect.gen(function* givesAnEditSFiveLetter() {
        const { wordleExact } = yield* BundledRuns

        const source = bundledModelSource.wordle.replace(
          "  return answer\n",
          '  return prob.flip(0.5) ? "ZEBRA" : "MOIST"\n'
        )

        const posterior = [
          { key: '"ZEBRA"', value: "ZEBRA", prob: 0.5 },
          { key: '"MOIST"', value: "MOIST", prob: 0.5 },
        ]

        assert.closeTo(infoGain("ZEBRA", posterior), 1, 1e-9)
        assert.closeTo(infoGain("MOIST", posterior), 1, 1e-9)
        const ranked = recommend(posterior, 200)
        assert.closeTo(required(ranked.find((entry) => entry.word === "ZEBRA")).gain, 1, 1e-9)
        assert.isTrue(required(ranked.find((entry) => entry.word === "ZEBRA")).candidate)

        const custom: InferenceRun = {
          ...wordleExact,
          edited: true,
          source,
          report: { ...wordleExact.report, posterior, support: 2, marginals: [] },
        }

        const s = yield* appScene({ route: labAt() })
        s.loaded("inference", custom)
          .expect(Locator.attr("data-word", "ZEBRA"))
          .toHaveText(/1\.00 bits$/u)
          .expect(Locator.attr("data-word", "MOIST"))
          .toHaveText(/1\.00 bits$/u)
          .expect(Locator.attr("data-guess", "ZEBRA"))
          .toExist()
      })
    )

    suite.effect(
      "counts an edit's answers past the posterior list from its support, with each gain over all of them",
      () =>
        Effect.gen(function* countsAnEditSAnswersPast() {
          const { wordleExact } = yield* BundledRuns

          const posterior = Array.from({ length: 128 }, (_, i) => {
            const generatedWord = Array.from({ length: 5 }, (_letter, k) => "ABCD"[Math.floor(i / 4 ** k) % 4]).join("")

            return { key: JSON.stringify(generatedWord), value: generatedWord, prob: 1 / 128 }
          }).toSorted((a, b) => (a.key < b.key ? -1 : 1))

          assert.strictEqual(infoGain("AAAAA", posterior).toFixed(2), "3.43")

          const custom: InferenceRun = {
            ...wordleExact,
            edited: true,
            source: `${bundledModelSource.wordle}\n// mine`,
            report: { ...wordleExact.report, posterior, support: 128, marginals: [] },
          }

          const s = yield* appScene({ route: labAt() })
          s.loaded("inference", custom)
            .expect(Locator.className("post-row"))
            .toHaveCount(8)
            .expect(Locator.className("post-more"))
            .toHaveText("+ 120 smaller answers")
            .expect(Locator.attr("data-word", "AAAAA"))
            .toHaveText(/3\.43 bits$/u)
            .expect(Locator.className("post-gain"))
            .toHaveCount(8)
            .expect(byId("wordle-truncated"))
            .toBeAbsent()
        })
    )

    suite.effect("shows no gain or next guess when the run found more answers than its posterior list holds", () =>
      Effect.gen(function* showsNoGainOrNextGuess() {
        const { wordleExact } = yield* BundledRuns

        const posterior = Array.from({ length: 256 }, (_, i) => {
          const generatedWord = Array.from({ length: 5 }, (_letter, k) => "ABCDE"[Math.floor(i / 5 ** k) % 5]).join("")

          return { key: JSON.stringify(generatedWord), value: generatedWord, prob: 1 / 500 }
        })

        const custom: InferenceRun = {
          ...wordleExact,
          edited: true,
          source: `${bundledModelSource.wordle}\n// mine`,
          report: { ...wordleExact.report, posterior, support: 500, marginals: [] },
        }

        const s = yield* appScene({ route: labAt() })
        s.loaded("inference", custom)
          .expect(Locator.className("post-row"))
          .toHaveCount(8)
          .expect(Locator.className("post-more"))
          .toHaveText("+ 492 smaller answers")
          .expect(byId("wordle-truncated"))
          .toHaveText(
            "Showing top 8 of 500 answers. Info gain needs every answer's probability, so no gain or next guess is shown."
          )
          .expect(Locator.text("INFO GAIN"))
          .toBeAbsent()
          .expect(Locator.className("post-gain"))
          .toHaveCount(0)
          .expect(Locator.attr("data-guess"))
          .toHaveCount(0)
          .expect(Locator.text("SUGGESTED NEXT GUESS"))
          .toBeAbsent()
          .expect(byId("next-guess-note"))
          .toBeAbsent()
      })
    )

    suite.effect(
      "draws an edited Bayes model's own posterior, with neither the bundled prior nor Bayes' theorem over it",
      () =>
        Effect.gen(function* drawsAnEditedBayesModelS() {
          const { bayesExact } = yield* BundledRuns

          const source = bundledModelSource.bayes.replace(
            "return isSick ? OUTCOME_SICK : OUTCOME_HEALTHY",
            'return isSick ? "Ill" : "Well"'
          )

          const custom: InferenceRun = {
            ...bayesExact,
            edited: true,
            source,
            report: {
              ...bayesExact.report,
              posterior: [
                { key: '"Well"', value: "Well", prob: 0.8 },
                { key: '"Ill"', value: "Ill", prob: 0.2 },
              ],
            },
          }

          const s = yield* appScene({ route: labAt({ demo: "bayes" }) })
          const lines = source.split("\n")
          const model = lines.findIndex((line) => line.startsWith("export function model(")) + 1
          s.loaded("inference", custom)
            .expect(Locator.className("bar-prior"))
            .toHaveCount(0)
            .expect(Locator.attr("data-posterior", "Ill"))
            .toHaveText("20.0%")
            .expect(Locator.attr("data-outcome", "Sick"))
            .toBeAbsent()
            .expect(byId("bayes-check"))
            .toHaveText(customBayesNote)
            .expect(Locator.text("FIG. 03 — Custom model posterior"))
            .toExist()
            .expect(Locator.text("FIG. 03 — Base-rate test: prior vs. posterior"))
            .toBeAbsent()
            .expect(Locator.text("Bayes' theorem gives"))
            .toBeAbsent()
            .expect(Locator.inside(byId("bayes-bars"), Locator.text("1.00%")))
            .toBeAbsent()
            .expect(Locator.inside(byId("model-code"), Locator.attr("data-line", String(model))))
            .toHaveText(`${model}export function model(prob: Prob, input: BayesInput) {`)
            .expect(byId("model-edited"))
            .toHaveText("YOUR EDIT")
        })
    )

    suite.effect("labels the bundled Bayes bars as dashed prior against posterior, with a key", () =>
      Effect.gen(function* labelsTheBundledBayesBarsAs() {
        const { bayesExact } = yield* BundledRuns
        const s = yield* appScene({ route: labAt({ demo: "bayes" }) })
        s.loaded("inference", bayesExact)
          .expect(byId("bayes-bars"))
          .toHaveText(/PRIOR \(DASHED\) VS\. POSTERIOR/u)
          .expect(Locator.className("bayes-legend"))
          .toHaveText("prior posterior")
          .expect(Locator.className("bar-prior"))
          .toHaveCount(2)
      })
    )

    suite.effect("keeps the code that produced the figures on screen when the latest run fails, and says so", () =>
      Effect.gen(function* keepsTheCodeThatProducedThe() {
        const { wordleExact } = yield* BundledRuns
        const s = yield* appScene({ route: labAt() })
        s.loaded("inference", wordleExact)
          .click(Locator.attr("aria-label", /^Clue 1, letter 1 /u))
          .loadFailed("inference", new InferenceFailed({ message: "ExecutionFailure: TypeError: boom", line: 4 }))
          .expect(byId("model-failure"))
          .toHaveText(`${failureNote.run} Fix in Edit Model →`)
          .expect(byId("edit-model"))
          .toBeAbsent()
          .expect(byId("model-panel-title"))
          .toHaveText(/^wordle\.model\.ts · lines \d+–\d+ · UNCHANGED UNDER EXACT$/u)
          .expect(byId("model-code"))
          .toHaveText(/prob\.observe\(matches, clue\.guess\)/u)
          .expect(byId("run-status"))
          .toHaveText("Model error")
          .expect(byId("telemetry"))
          .toHaveAttribute("data-status", "failed")
      })
    )

    suite.effect(
      "tells a tree that only weighs its paths from one that prunes, and rings eliminated choices in vermilion",
      () =>
        Effect.gen(function* tellsATreeThatOnlyWeighs() {
          const { sonarExact, wordleExact } = yield* BundledRuns
          const sonar = yield* appScene({ route: labAt({ demo: "sonar" }) })
          sonar
            .loaded("inference", sonarExact)
            .expect(Locator.text("FIG. 02.B — DECISION TREE"))
            .toExist()
            .expect(Locator.text("PRUNING"))
            .toBeAbsent()
            .expect(Locator.className("legend-cut"))
            .toBeAbsent()
            .expect(Locator.className("legend-live"))
            .toHaveText("Thicker blue = higher probability")
            .expect(byId("tree-note"))
            .toHaveText(defaultNoteFor(false))

          const dead = (wordleExact.report.tree ?? []).filter(
            (node) => node.kind !== "root" && node.kind !== "pruned" && !(node.postMass > 0)
          ).length

          assert.isAbove(dead, 0)
          const wordle = yield* appScene({ route: labAt() })
          wordle
            .loaded("inference", wordleExact)
            .expect(Locator.text("FIG. 01.B — SURVIVAL TREE"))
            .toExist()
            .expect(Locator.className("tree-dot-dead"))
            .toHaveCount(dead)
            .expect(Locator.className("legend-cut"))
            .toHaveText("Red = eliminated")
        })
    )
  })

  describe("How it works", () => {
    suite.effect(
      "opens the engine dialog from the footer, explains the solvers in plain words, and counts this run",
      () =>
        Effect.gen(function* opensTheEngineDialogFromThe() {
          const { wordleExact } = yield* BundledRuns
          const s = yield* appScene({ route: labAt() })
          const dialog = HtmlLocator.role("dialog", { name: "How ForkScript runs this model" })
          s.loaded("inference", wordleExact)
            .expect(dialog)
            .toBeAbsent()
            .expect(byId("how-it-works"))
            .toBeAbsent()
            .expect(byId("colophon-how"))
            .toHaveText("How ForkScript runs this →")
            .expect(byId("colophon-how"))
            .toHaveAttribute("aria-expanded", "false")
            .childEmit(Dialog, "engine", DialogEvents.RequestedOpen({ triggerId: "colophon-how" }))
            .expect(dialog)
            .toExist()
            .expect(byId("colophon-how"))
            .toHaveAttribute("aria-expanded", "true")
            .expect(Locator.inside(dialog, Locator.className("how-list")))
            .toHaveText(/^Your model is ordinary code\./u)
            .expect(byId("run-finally"))
            .toHaveText(String(wordleExact.report.finallyRuns))
            .expect(byId("run-catch"))
            .toHaveText("0")
            .expect(Locator.inside(dialog, Locator.className("code")))
            .toHaveCount(7)
            .expect(Locator.inside(dialog, Locator.className("tk-keyword")))
            .toExist()
            .childEmit(Dialog, "engine", DialogEvents.RequestedClose({ reason: "close-press" }))
            .expect(dialog)
            .toBeAbsent()
        })
    )

    suite.effect(
      "keeps an old ?plate=peek link working: the plain-words overview and this run's counts, the code in the dialog",
      () =>
        Effect.gen(function* keepsAnOldPlatePeekLink() {
          const { wordleExact } = yield* BundledRuns
          const s = yield* appScene({ route: labAt({ plate: "peek" }) })
          s.loaded("inference", wordleExact)
            .expect(plateTab("peek"))
            .toHaveAttribute("aria-selected", "true")
            .expect(plateTab("peek"))
            .toHaveText("How It Runs")
            .expect(Locator.className("peek"))
            .toHaveText(/How ForkScript runs this/u)
            .expect(byId("handler-code"))
            .toBeAbsent()
            .expect(byId("inspect-engine"))
            .toHaveText("Inspect Engine Excerpts")
            .expect(byId("peek-finally"))
            .toHaveText(String(wordleExact.report.finallyRuns))
            .expect(byId("peek-catch"))
            .toHaveText("0")
            .click(byId("inspect-engine"))
            .expect(HtmlLocator.role("dialog", { name: "How ForkScript runs this model" }))
            .toExist()
        })
    )
  })

  describe("Explain This contextual guidance", () => {
    suite.effect("starts OFF at rest, toggles the X-ray guide overlay, and dismisses via button or Escape", () =>
      Effect.gen(function* startsOFFAtRestTogglesThe() {
        const { wordleExact } = yield* BundledRuns
        const s = yield* appScene({ route: labAt() })
        s.loaded("inference", wordleExact)
          .expect(byId("explain-toggle"))
          .toHaveAttribute("aria-pressed", "false")
          .expect(byId("explain-guide"))
          .toBeAbsent()
          .expect(byId("explain-popover"))
          .toBeAbsent()
          .click(byId("explain-toggle"))
          .expectMount(ExplainEscape())
          .expect(byId("explain-toggle"))
          .toHaveAttribute("aria-pressed", "true")
          .expect(byId("explain-guide"))
          .toExist()
          .expect(Locator.className("xray-card"))
          .toHaveCount(5)
          .click(Locator.attr("data-xray-detail", "trace"))
          .expectMount(PositionExplainPopover({ topic: "trace" }))
          .expect(byId("explain-popover"))
          .toHaveAttribute("data-explain-topic", "trace")
          .expect(byId("explain-popover"))
          .toHaveText(/WHAT YOU'RE LOOKING AT.*WHAT FORKSCRIPT IS DOING HERE.*TRY THIS/u)
          .mounted(PositionExplainPopover, "escape")
          .expectMount(ExplainEscape())
          .expect(byId("explain-popover"))
          .toBeAbsent()
          .expect(byId("explain-guide"))
          .toExist()
          .mounted(ExplainEscape, "escape")
          .expect(byId("explain-guide"))
          .toBeAbsent()
          .expect(byId("explain-toggle"))
          .toHaveAttribute("aria-pressed", "false")
      })
    )

    suite.effect("opens anchored Details popovers from Guide and closes on backdrop click or close button", () =>
      Effect.gen(function* opensAnchoredDetailsPopoversFromGuide() {
        const { wordleExact, sonarSmc } = yield* BundledRuns
        const wordle = yield* appScene({ route: labAt() })
        wordle
          .loaded("inference", wordleExact)
          .expect(Locator.attr("data-explain-trigger"))
          .toHaveCount(0)
          .expect(byId("explain-toggle"))
          .toHaveCount(1)
          .expect(byId("explain-toggle"))
          .toHaveText("Guide")
          .click(byId("explain-toggle"))
          .expectMount(ExplainEscape())
          .click(Locator.attr("data-xray-detail", "primary"))
          .expectMount(PositionExplainPopover({ topic: "primary" }))
          .expect(byId("explain-guide"))
          .toExist()
          .expect(byId("explain-popover"))
          .toHaveText(/Clue Tiles & Surviving Candidates/u)
          .expect(byId("explain-popover"))
          .toHaveText(/prob\.categorical/u)
          .click(byId("explain-backdrop"))
          .expectMount(ExplainEscape())
          .expect(byId("explain-popover"))
          .toBeAbsent()
          .expect(byId("explain-guide"))
          .toExist()
          .click(Locator.attr("data-xray-detail", "solver"))
          .expectMount(PositionExplainPopover({ topic: "solver" }))
          .expect(byId("explain-popover"))
          .toHaveText(/Fx\.define/u)
          .expect(byId("explain-popover"))
          .toHaveText(/k\.resume/u)
          .click(byId("close-explain-popover"))
          .expectMount(ExplainEscape())
          .expect(byId("explain-popover"))
          .toBeAbsent()

        const sonar = yield* appScene({ route: labAt({ demo: "sonar", engine: "smc" }) })
        sonar
          .loaded("inference", sonarSmc)
          .click(byId("explain-toggle"))
          .expectMount(ExplainEscape())
          .click(Locator.attr("data-xray-detail", "trace"))
          .expectMount(PositionExplainPopover({ topic: "trace" }))
          .expect(byId("explain-popover"))
          .toHaveText(/Resampling Ancestry & ESS/u)
      })
    )

    suite.effect("shows a complete, unclipped scenario question for every preset", () =>
      Effect.gen(function* showsACompleteUnclippedScenarioQuestion() {
        const { wordleExact, sonarExact, bayesExact, trueskillExact } = yield* BundledRuns

        const cases = [
          { route: labAt({ demo: "wordle" }), run: wordleExact, expected: scenarioQuestion("wordle", "medical") },
          { route: labAt({ demo: "sonar" }), run: sonarExact, expected: scenarioQuestion("sonar", "medical") },
          { route: labAt({ demo: "bayes" }), run: bayesExact, expected: scenarioQuestion("bayes", "medical") },
          {
            route: labAt({ demo: "trueskill" }),
            run: trueskillExact,
            expected: scenarioQuestion("trueskill", "medical"),
          },
        ]

        for (const item of cases) {
          const s = yield* appScene({ route: item.route })
          s.loaded("inference", item.run).expect(byId("scenario-lead")).toHaveText(item.expected)
          assert.isFalse(item.expected.includes("..."))
          assert.isFalse(item.expected.endsWith("…"))
        }

        const monty = yield* appScene({ route: labAt({ demo: "bayes" }) })
        monty
          .loaded("inference", bayesExact)
          .childEmit(ToggleGroup, "bayes-kind", ToggleGroupEvents.Toggled({ value: ["monty"] }))
          .expect(byId("scenario-lead"))
          .toHaveText(scenarioQuestion("bayes", "monty"))
          .keepPending("inference")

        for (const topic of ["solver", "telemetry", "primary", "evidence", "trace", "model"] as const) {
          const entry = explainEntryFor(topic, { demo: "wordle", engine: "exact", bayesKind: "medical" })
          assert.isAbove(entry.lookingAt.length, 30)
          assert.isAbove(entry.forkscript.length, 30)
          assert.isAbove(entry.tryThis.length, 20)
          const combined = `${entry.title} ${entry.lookingAt} ${entry.forkscript} ${entry.tryThis}`
          assert.notMatch(combined, /effscript|Web Worker|k\.abort|k\.clone|continuation|copy-on-write|SMC|the VM/u)
        }
      })
    )
  })

  describe("the way back to the gallery", () => {
    suite.effect("loads the gallery on a plain click", () =>
      Effect.gen(function* loadsTheGalleryOnAPlain() {
        const { wordleExact } = yield* BundledRuns
        const s = yield* appScene({ route: labAt() })
        s.loaded("inference", wordleExact)
          .expect(byId("demos-link"))
          .toHaveAttributes({ href: "/", "aria-label": "All 10 Demos" })
          .expect(byId("demos-link"))
          .toHaveText("←All 10 DemosDemos")
          .click(byId("demos-link"))
          .expectExact(Router.Load.make({ href: "/" }))
          .resolve(Router.Load, "navigated")
      })
    )

    suite("leaves a modified or middle click to the browser, so it opens the gallery in a new tab or window", () => {
      const plain = {
        button: 0,
        x: 0,
        y: 0,
        shift: false,
        ctrl: false,
        alt: false,
        meta: false,
        pointerId: 1,
        pointerType: "mouse" as const,
      }

      assert.isTrue(isPlainClick(plain))

      for (const modified of [
        { meta: true },
        { ctrl: true },
        { shift: true },
        { alt: true },
        { button: 1 },
        { button: 2 },
      ]) {
        assert.isFalse(isPlainClick({ ...plain, ...modified }), JSON.stringify(modified))
      }
    })
  })

  suite.effect("renders the not-found page, and runs nothing", () =>
    Effect.gen(function* rendersTheNotFoundPageAnd() {
      const s = yield* appScene({ route: routeAt("/nowhere") })
      s.expect(HtmlLocator.role("heading", { name: "Nothing here" }))
        .toExist()
        .expect(byId("lab"))
        .toBeAbsent()
        .expect(byId("home-link"))
        .toHaveAttribute("href", "/")
        .expect(byId("demos-link"))
        .toHaveAttribute("href", "/")
        .click(byId("demos-link"))
        .expectExact(Router.Load.make({ href: "/" }))
        .resolve(Router.Load, "navigated")
      assert.deepStrictEqual(
        s.queryInfo.map((query) => query.args),
        [undefined, undefined]
      )
    })
  )

  suite.effect("links home under a non-root base path, from any depth", () =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const previous = AppRoute.base()
        AppRoute.setBase("/forkprob/")

        return previous
      }),
      () =>
        Effect.gen(function* linksHomeUnderANonRoot() {
          const route = AppRoute.parse("/forkprob/missing/child")
          assert.isTrue(Option.isSome(route) && Predicate.isTagged(route.value, "NotFound"))
          const s = yield* appScene({ route: Option.getOrThrow(route) })
          s.expect(byId("home-link")).toHaveAttribute("href", "/forkprob/")
        }),
      (previous) =>
        Effect.sync(() => {
          AppRoute.setBase(previous)
        })
    )
  )
})

const editorProps = (overrides: Partial<LiveModelEditorProps> = {}): LiveModelEditorProps => ({
  file: "models/bayes.model.ts",
  bundled: bundledModelSource.bayes,
  initialSource: bundledModelSource.bayes,
  ran: bundledModelSource.bayes,
  failure: null,
  running: false,
  ...overrides,
})

it.effect("the Edit Model plate highlights the model under its field, marks an edit, runs it, and resets", () =>
  Effect.gen(function* theEditModelPlateHighlightsThe() {
    const draft = `${bundledModelSource.bayes}\n// mine`
    const lines = bundledModelSource.bayes.split("\n").length
    const s = yield* HtmlScene.make(LiveModelEditor, editorProps())
    s.expectMount(RestoreDraft({ source: bundledModelSource.bayes }))
      .expectMount(EditorKeys())
      .expect(byId("dirty-badge"))
      .toHaveText("DEFAULT MODEL")
      .expect(byId("reset-model"))
      .toBeDisabled()
      .expect(byId("run-model"))
      .toBeDisabled()
      .expect(Locator.className("editor-num"))
      .toHaveCount(lines)
      .expect(Locator.className("editor-line"))
      .toHaveCount(lines)
      .expect(Locator.className("editor-highlight"))
      .toHaveAttribute("aria-hidden", "true")
      .expect(Locator.inside(Locator.className("editor-highlight"), Locator.className("tk-prob")))
      .toHaveCount(6)
      .expect(Locator.className("editor-note"))
      .toHaveText("Switch between Exact, Importance, and Particles above; this code runs unchanged.")
      .type(byId("model-source"), draft)
      .expectMount(RestoreDraft({ source: draft }))
      .expect(byId("dirty-badge"))
      .toHaveText("EDITED · NOT RUN")
      .expect(Locator.className("editor-num"))
      .toHaveCount(draft.split("\n").length)
      .expect(Locator.className("editor-line"))
      .toHaveCount(draft.split("\n").length)
      .expect(byId("run-model"))
      .toBeDisabled(false)
      .click(byId("run-model"))
      .emitted(LiveModelEditorEvents.RequestedRun({ source: draft }))
      .props((props) => ({ ...props, ran: draft, running: true }))
      .expect(byId("dirty-badge"))
      .toHaveText("EDITED · RUNNING")
      .expect(byId("run-model"))
      .toHaveText("Running…")
      .props((props) => ({ ...props, ran: draft, running: false, failure: null }))
      .expect(byId("dirty-badge"))
      .toHaveText("EDITED · ACTIVE")
      .click(byId("reset-model"))
      .emitted(LiveModelEditorEvents.RequestedReset())
      .expectMount(RestoreDraft({ source: bundledModelSource.bayes }))
      .expect(byId("dirty-badge"))
      .toHaveText("DEFAULT MODEL")
  })
)

it.effect("the Edit Model plate never calls an edit that failed active", () =>
  Effect.gen(function* theEditModelPlateNeverCalls() {
    const draft = `${bundledModelSource.bayes}\n// broken`
    const failure = { message: "ExecutionFailure: TypeError: p.nope is not a function", line: 3 }
    const s = yield* HtmlScene.make(LiveModelEditor, editorProps())
    s.expectMount(RestoreDraft({ source: bundledModelSource.bayes }))
      .expectMount(EditorKeys())
      .type(byId("model-source"), draft)
      .expectMount(RestoreDraft({ source: draft }))
      .click(byId("run-model"))
      .emitted(LiveModelEditorEvents.RequestedRun({ source: draft }))
      .props((props) => ({ ...props, ran: draft, running: false, failure }))
      .expect(byId("dirty-badge"))
      .toHaveText("EDITED · FAILED")
      .expect(byId("dirty-badge"))
      .toHaveAttribute("class", /\bbadge-dirty\b.*\bbadge-failed\b/u)
      .expect(Locator.text("EDITED · ACTIVE"))
      .toBeAbsent()
      .props((props) => ({ ...props, running: true }))
      .expect(byId("dirty-badge"))
      .toHaveText("EDITED · RUNNING")
      .expect(Locator.text("EDITED · ACTIVE"))
      .toBeAbsent()
  })
)

it.effect("the Edit Model plate offers no rerun of a failed draft until it is edited", () =>
  Effect.gen(function* theEditModelPlateOffersNo() {
    const draft = `${bundledModelSource.bayes}\n// broken`
    const fixed = `${draft}!`
    const failure = { message: "ExecutionFailure: TypeError: p.nope is not a function", line: 3 }
    const s = yield* HtmlScene.make(LiveModelEditor, editorProps())
    s.expectMount(RestoreDraft({ source: bundledModelSource.bayes }))
      .expectMount(EditorKeys())
      .type(byId("model-source"), draft)
      .expectMount(RestoreDraft({ source: draft }))
      .click(byId("run-model"))
      .emitted(LiveModelEditorEvents.RequestedRun({ source: draft }))
      .props((props) => ({ ...props, ran: draft, running: false, failure }))
      .expect(byId("dirty-badge"))
      .toHaveText("EDITED · FAILED")
      .expect(byId("run-model"))
      .toBeDisabled()
      .expect(byId("run-model"))
      .toHaveText("Run Model")
      .mounted(EditorKeys, "run")
      .expect(byId("dirty-badge"))
      .toHaveText("EDITED · FAILED")
      .type(byId("model-source"), fixed)
      .expectMount(RestoreDraft({ source: fixed }))
      .expect(byId("dirty-badge"))
      .toHaveText("EDITED · NOT RUN")
      .expect(byId("run-model"))
      .toBeDisabled(false)
      .click(byId("run-model"))
      .emitted(LiveModelEditorEvents.RequestedRun({ source: fixed }))
  })
)

it.effect("the Edit Model plate runs an edited draft on Cmd/Ctrl+Enter, and ignores it on the draft that ran", () =>
  Effect.gen(function* theEditModelPlateRunsAn() {
    const draft = `${bundledModelSource.bayes}\n// mine`
    const s = yield* HtmlScene.make(LiveModelEditor, editorProps())
    s.expectMount(RestoreDraft({ source: bundledModelSource.bayes }))
      .expectMount(EditorKeys())
      .mounted(EditorKeys, "run")
      .expect(byId("run-model"))
      .toBeDisabled()
      .type(byId("model-source"), draft)
      .expectMount(RestoreDraft({ source: draft }))
      .mounted(EditorKeys, "run")
      .emitted(LiveModelEditorEvents.RequestedRun({ source: draft }))
  })
)

it.effect("the Edit Model plate pins a failure to its line, in the gutter and on the highlighted line", () =>
  Effect.gen(function* theEditModelPlatePinsA() {
    const s = yield* HtmlScene.make(
      LiveModelEditor,
      editorProps({ failure: { message: "ExecutionFailure: TypeError: p.nope is not a function", line: 3 } })
    )

    s.expectMount(RestoreDraft({ source: bundledModelSource.bayes }))
      .expectMount(EditorKeys())
      .expect(HtmlLocator.role("alert"))
      .toHaveText("LINE 3 ExecutionFailure: TypeError: p.nope is not a function")
      .expect(Locator.inside(Locator.className("editor-gutter"), Locator.className("is-error")))
      .toHaveText("3")
      .expect(Locator.className("is-error"))
      .toHaveCount(2)
      .type(byId("model-source"), `\n${bundledModelSource.bayes}`)
      .expectMount(RestoreDraft({ source: `\n${bundledModelSource.bayes}` }))
      .expect(Locator.className("is-error"))
      .toHaveCount(0)
      .expect(HtmlLocator.role("alert"))
      .toHaveText("LAST RUN · LINE 3 ExecutionFailure: TypeError: p.nope is not a function")

    const nowhere = yield* HtmlScene.make(
      LiveModelEditor,
      editorProps({ failure: { message: "The model ran past its 25 second budget.", line: null } })
    )

    nowhere
      .expectMount(RestoreDraft({ source: bundledModelSource.bayes }))
      .expectMount(EditorKeys())
      .expect(HtmlLocator.role("alert"))
      .toHaveText("ERROR The model ran past its 25 second budget.")
  })
)

describe("figure geometry", () => {
  it("spreads tied end labels at least 13px apart, inside the plot, each as near its line as it can", () => {
    const ys = spreadLabels([100, 100, 100.5, 40], 13, 30, 224)
    const sorted = [...ys].toSorted((a, b) => a - b)

    for (let i = 1; i < sorted.length; i += 1) {
      assert.isAtLeast(required(sorted[i]) - required(sorted[i - 1]), 13 - 1e-9)
    }

    assert.strictEqual(ys[3], 40)
    assert.strictEqual(ys[0], 100)
    const bottom = spreadLabels([224, 224, 224], 13, 30, 224)
    assert.deepStrictEqual(
      [...bottom].toSorted((a, b) => a - b),
      [198, 211, 224]
    )
  })

  it("keeps the sonar reading's badge inside the grid, flipped left past column E", () => {
    for (let x = 0; x < 8; x += 1) {
      for (let y = 0; y < 8; y += 1) {
        const box = pingNoteBox({ x, y, d: 12.3 }, 1.25)
        assert.isAtLeast(box.x, 34 + 4)
        assert.isAtMost(box.x + box.width, 34 + 400 - 4)
        assert.isAtLeast(box.y, 30 + 4)
        assert.isAtMost(box.y + box.height, 30 + 400 - 4)
        assert.strictEqual(box.left, x >= 5)

        if (box.left) {
          assert.isBelow(box.anchorX, box.cx)
        } else {
          assert.isAbove(box.anchorX, box.cx)
        }
      }
    }
  })

  it("moves the sonar reading clear of particles and other ping markers", () => {
    const ping = { x: 4, y: 4, d: 1.8 }
    const empty = pingNoteBox(ping, 0.8)

    const marks = [
      { cx: empty.x + 10, cy: empty.y + 8, r: 3.2 },
      { cx: empty.x + 34, cy: empty.y + 60, r: 5 },
    ]

    const placed = pingNoteBox(ping, 0.8, marks)

    for (const mark of marks) {
      assert.isTrue(placed.y > mark.cy + mark.r || placed.y + placed.height < mark.cy - mark.r)
    }
  })

  it("names the inspected node by what it is, and measures each row's clearance", () => {
    const nodes = [
      treeNode(0, -1, 0, "root"),
      treeNode(1, 0, 1, "branch"),
      treeNode(2, 0, 1, "world"),
      treeNode(3, 1, 2, "pruned"),
    ]

    assert.strictEqual(nodeHeading(), "READING THE TREE")
    assert.strictEqual(nodeHeading(nodes[0]), "START · EVERY POSSIBILITY")
    assert.strictEqual(nodeHeading(nodes[3]), "ELIMINATED · TEST 1 POSITIVE")
    assert.strictEqual(nodeHeading(nodes[1]), "CHOICE · V1")
    assert.strictEqual(nodeHeading(nodes[2]), "SURVIVING PATH · V2")
    const clearance = rowClearance(layoutTree(nodes).placed)
    assert.strictEqual(clearance.get(0), Infinity)
    assert.isAbove(required(clearance.get(1)), 0)
    assert.strictEqual(clearance.get(1), clearance.get(2))
  })

  it("names each row in its own lane, on its rule, left of every node the tree draws", () => {
    const rowKinds = ["root", "branch", "branch", "world", "world", "world", "world", "pruned"] as const

    const { placed, rows } = layoutTree(
      [
        { id: 0, parent: -1, depth: 0 },
        { id: 1, parent: 0, depth: 1 },
        { id: 2, parent: 0, depth: 1 },
        { id: 3, parent: 1, depth: 2 },
        { id: 4, parent: 1, depth: 2 },
        { id: 5, parent: 2, depth: 2 },
        { id: 6, parent: 2, depth: 2 },
        { id: 7, parent: 6, depth: 3 },
      ].map(({ depth, id, parent }) => ({
        id,
        parent,
        depth,
        op: depth === 0 ? "model(prob, input)" : `prob.categorical("row ${depth}")`,
        label: `v${id}`,
        kind: required(rowKinds[id]),
        priorMass: 0.25,
        postMass: 0.25,
        survivors: 1,
        pruned: 0,
        value: null,
        hiddenCount: 0,
        hiddenPrior: 0,
        hiddenPost: 0,
      }))
    )

    const xs = placed.map((item) => item.x)
    assert.isAtLeast(Math.min(...xs), TREE.from)
    assert.isAtMost(Math.max(...xs), TREE.to)
    assert.isAbove(TREE.from, LANE.to)
    assert.lengthOf(rows, 2)

    for (const row of rows) {
      assert.isAtLeast(row.labelY, row.y)
      assert.isAtMost(row.labelY - row.y, LABEL_FONT.row / 2)
    }

    for (const op of [
      'prob.categorical("answer")',
      'prob.categorical("Laplace")',
      'prob.flip("test 1")',
      'prob.uniformInt("x")',
    ]) {
      assert.strictEqual(rowName(op), op)
      assert.isAtMost(LANE.from + rowNameWidth(op, LABEL_FONT.row), LANE.to, op)
    }

    const answerEnd = LANE.from + rowNameWidth('prob.categorical("answer")', LABEL_FONT.row)
    assert.isAtMost(answerEnd, 170)
    assert.strictEqual(TREE.from + 24, 216)
    assert.isAtLeast(TREE.from + 24 - rowNameWidth("MOIST", LABEL_FONT.leaf) / 2 - answerEnd, 19)
    const long = rowName('prob.categorical("a label far too long for the lane")')
    assert.match(long, /…$/u)
    assert.isAtMost(LANE.from + rowNameWidth(long, LABEL_FONT.row), LANE.to)
    assert.strictEqual(rowPitch(2), ROW)
    assert.strictEqual(rowPitch(3), ROW_DEEP)
  })

  it("says how to read a tree that only weighs its paths, and names a sonar drift by its direction", () => {
    assert.strictEqual(
      defaultNoteFor(false),
      "Select any node to inspect its probability share. Thicker branches carry more probability after weighing every " +
        "observation."
    )
    assert.match(
      defaultNoteFor(true, "observation"),
      /survive every observation; red branches stop the instant an observation/u
    )
    assert.deepStrictEqual(["[0,0]", "[0,-1]", "[1,0]", "[0,1]", "[-1,0]", "MOIST"].map(choiceName), [
      "stay",
      "↑",
      "→",
      "↓",
      "←",
      "MOIST",
    ])
  })

  it("says in plain words how many paths a clue ruled out, in the right number, with no engine jargon", () => {
    assert.strictEqual(
      nodeNote(prunedNode(1)),
      "The clue “test 1 positive” contradicts this path, so it stops here. It held 50.0% of the prior probability, and " +
        "now holds none."
    )
    assert.match(
      nodeNote(prunedNode(3)),
      /^The clue “test 1 positive” contradicts these 3 paths, so they stop here\. Together they held /u
    )
    assert.match(
      nodeNote({ ...prunedNode(2), op: 'prob.factor("gate")', label: "gate" }),
      /^“gate” gives these 2 paths zero probability, so they stop here\./u
    )

    const root = {
      ...prunedNode(0),
      id: 0,
      parent: -1,
      depth: 0,
      op: "model(prob, input)",
      label: "root",
      kind: "root" as const,
    }

    assert.match(
      nodeNote({ ...root, survivors: 1, pruned: 3 }),
      /^Every possibility starts here\. 1 path survived all the evidence and 3 paths were ruled out/u
    )
    assert.match(
      nodeNote({ ...root, survivors: 7, pruned: 1 }),
      /^Every possibility starts here\. 7 paths survived all the evidence and 1 path was ruled out/u
    )

    const branch = {
      ...prunedNode(0),
      kind: "branch" as const,
      op: 'prob.categorical("answer")',
      label: "MOIST",
      postMass: 0.31,
      survivors: 1,
      pruned: 2,
    }

    assert.strictEqual(
      nodeNote(branch),
      'prob.categorical("answer") chose MOIST. Prior 50.0% → posterior 31.0%. Below it, 1 path survives and 2 paths are ruled out.'
    )
    const world = { ...branch, kind: "world" as const, value: "MOIST" }
    assert.match(nodeNote(world), /This path survives every clue and ends with MOIST\.$/u)

    for (const note of [
      defaultNote,
      nodeNote(prunedNode(1)),
      nodeNote(prunedNode(3)),
      nodeNote(branch),
      nodeNote(world),
      nodeNote({ ...root, survivors: 1, pruned: 3 }),
    ]) {
      assert.notMatch(note, /k\.abort|continuation|copy-on-write|finally|catch|world|stump/u, note)
    }
  })

  it("names each convergence trace in a few unique characters, inside the plot's right gutter", () => {
    const skills = [
      { Ada: 4, Bayes: 3, Gauss: 4, Laplace: 3 },
      { Ada: 4, Bayes: 3, Gauss: 4, Laplace: 4 },
      { Ada: 5, Bayes: 3, Gauss: 4, Laplace: 3 },
    ].map((value) => outcomeLabel(JSON.stringify(value)))

    assert.deepStrictEqual(skills, ["A4 B3 G4 L3", "A4 B3 G4 L4", "A5 B3 G4 L3"])
    assert.strictEqual(new Set(skills).size, skills.length)
    assert.strictEqual(outcomeLabel(JSON.stringify({ x: 4, y: 2 })), "E3")
    assert.strictEqual(outcomeLabel(JSON.stringify("MOIST")), "MOIST")
    assert.strictEqual(outcomeLabel(JSON.stringify(true)), "true")
    assert.isAtMost(10 + `${skills[0]} 12.3%`.length * 11 * 0.62, LABEL_GUTTER)
  })

  it("says the particle filter resampled only when it did, that every copy died when they all did, and what the strip covers", () => {
    const smc = {
      particles: 48,
      resamples: 2,
      clones: 9,
      ess: 30,
      checkpointCount: 2,
      checkpoints: [checkpoint(1), checkpoint(2)],
      finals: [],
    }

    assert.strictEqual(
      resamplingNote(smc),
      "48 copies of the model run side by side. When weights grow uneven at a checkpoint, the filter drops weak copies " +
        "and clones strong ones mid-loop without restarting. The ESS bars directly under the chart show the effective " +
        "sample size (out of 48) at each checkpoint."
    )
    assert.match(
      resamplingNote({ ...smc, resamples: 0 }),
      /Here weights stayed balanced enough that no resampling was needed\./u
    )
    assert.notMatch(resamplingNote(smc), /distinct/u)
    const extinct = { ...smc, resamples: 0, checkpoints: [checkpoint(1), checkpoint(2, true)] }
    assert.match(
      resamplingNote(extinct),
      /^48 copies ran side by side, and every copy was ruled out before the end\. /u
    )
    assert.notMatch(resamplingNote(extinct), /balanced/u)
    const long = { ...smc, checkpointCount: 260, checkpoints: Array.from({ length: 64 }, (_, i) => checkpoint(i + 1)) }
    assert.match(resamplingNote(long), / for the first 8 of 260 checkpoints\.$/u)
    const none = { ...smc, resamples: 0, checkpointCount: 0, checkpoints: [] }
    assert.notMatch(resamplingNote(none), /strip/u)
  })

  it("fits the convergence plot's y axis to its estimates, and keys TrueSkill's player-skill labels", () => {
    assert.strictEqual(yCeiling(0.062), 0.08)
    assert.strictEqual(yCeiling(0.07), 0.12)
    assert.strictEqual(yCeiling(0.31), 0.4)
    assert.strictEqual(yCeiling(0.9), 1)
    assert.deepStrictEqual(yTicks(0.12).map(percentTick), ["0%", "3%", "6%", "9%", "12%"])
    assert.deepStrictEqual(yTicks(0.08).map(percentTick), ["0%", "2%", "4%", "6%", "8%"])
    assert.deepStrictEqual(yTicks(1).map(percentTick), ["0%", "25%", "50%", "75%", "100%"])

    const skills = [
      JSON.stringify({ Ada: 4, Bayes: 3, Gauss: 4, Laplace: 3 }),
      JSON.stringify({ Ada: 5, Bayes: 3, Gauss: 4, Laplace: 3 }),
    ]

    assert.strictEqual(traceKey(skills), "Key: Ada · Bayes · Gauss · Laplace skill tier (1–7)")
    assert.isNull(traceKey([JSON.stringify("MOIST")]))
    assert.isNull(traceKey([JSON.stringify({ x: 4, y: 2 })]))
    assert.isNull(traceKey([]))
  })

  it("explains importance sampling without Wordle's clues", () => {
    const importance = { samples: 600, accepted: 600, ess: 400, trace: [] }
    assert.match(convergenceNote(importance), /weights it by how well it fits the evidence/u)
    assert.match(convergenceNote({ ...importance, accepted: 41 }), /paths that fail an observation are discarded/u)

    for (const note of [convergenceNote(importance), convergenceNote({ ...importance, accepted: 41 })]) {
      assert.notMatch(note, /clue/u)
    }
  })

  it("adds the endpoint tick to the convergence axis only where it reads clear of the last power of ten", () => {
    assert.deepStrictEqual(axisTicks(600, xOf), [1, 10, 100, 600])

    assert.isBelow(near(120) - near(100), ENDPOINT_TICK_CLEARANCE)
    assert.deepStrictEqual(axisTicks(120, near), [1, 10, 100])
    assert.deepStrictEqual(
      axisTicks(1000, (n) => n),
      [1, 10, 100, 1000]
    )
  })
})

const play = HtmlPlay.make(App, Router.props(AppRoute))

it.layer(appAt("/"), { buildPerTest: true })("App as a Play", (suite) => {
  suite.effect("goes back and forward through solver and plate changes, as the browser's buttons do", () =>
    Effect.gen(function* goesBackAndForwardThroughSolver() {
      const p = yield* play
      const router = yield* Router.Router
      yield* p.expect(byId("telemetry")).toHaveAttribute("data-status", "ready")
      yield* p.click(plateTab("model"))
      yield* p.mounted(LeavePanel, leftPanel("tree"))
      yield* p.click(engineButton("smc"))
      yield* p.expect(readout("engine")).toHaveText(/^256 · /u)
      assert.strictEqual(router.location().url, "/?engine=smc&plate=model")
      yield* router.back
      yield* p.expect(engineButton("exact")).toHaveAttribute("aria-pressed", "true")
      yield* p.expect(readout("engine")).toHaveText(/^[\d.]+ ms$/u)
      yield* p.expect(plateTab("model")).toHaveAttribute("aria-selected", "true")
      yield* router.back
      yield* p.expect(plateTab("tree")).toHaveAttribute("aria-selected", "true")
      assert.strictEqual(router.location().url, "/")
      yield* router.forward
      yield* p.expect(plateTab("model")).toHaveAttribute("aria-selected", "true")
      yield* router.forward
      yield* p.expect(engineButton("smc")).toHaveAttribute("aria-pressed", "true")
      assert.strictEqual(p.root.head().title, "Wordle · forkprob")
    })
  )

  suite.effect("keeps each demo's draft alive across plates and demos", () =>
    Effect.gen(function* keepsEachDemoSDraftAlive() {
      const p = yield* play
      const draft = `${bundledModelSource.wordle}\n// keep me`
      yield* p.click(plateTab("model"))
      yield* p.mounted(LeavePanel, leftPanel("tree"))
      yield* p.type(byId("model-source"), draft)
      yield* p.expect(byId("dirty-badge")).toHaveText("EDITED · NOT RUN")
      yield* p.click(plateTab("tree"))
      yield* p.mounted(LeavePanel, leftPanel("model"))
      yield* p.expect(byId("model-source")).toBeAbsent()
      yield* p.click(plateTab("model"))
      yield* p.mounted(LeavePanel, leftPanel("tree"))
      yield* p.expect(HtmlLocator.role("textbox", { name: "Model TypeScript source" })).toHaveValue(draft)
      yield* p.click(demoTab("bayes"))
      yield* p.mounted(LeavePanel, leftPanel("wordle"))
      yield* p
        .expect(HtmlLocator.role("textbox", { name: "Model TypeScript source" }))
        .toHaveValue(bundledModelSource.bayes)
      yield* p.expect(byId("dirty-badge")).toHaveText("DEFAULT MODEL")
      yield* p.click(demoTab("wordle"))
      yield* p.mounted(LeavePanel, leftPanel("bayes"))
      yield* p.expect(HtmlLocator.role("textbox", { name: "Model TypeScript source" })).toHaveValue(draft)
      yield* p.expect(byId("dirty-badge")).toHaveText("EDITED · NOT RUN")
    })
  )
})
