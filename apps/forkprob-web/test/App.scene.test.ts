import { Router } from "@effect/ui"
import { Dialog, DialogEvents, Tabs, TabsEvents, ToggleGroup, ToggleGroupEvents } from "@effect/ui-kit"
import { HtmlLocator, HtmlPlay, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Option } from "effect"

import { customBayesNote } from "#components/BayesPlate"
import { ExplainEscape, PositionExplainPopover, explainEntryFor, scenarioQuestion } from "#components/Explain"
// @vitest-environment happy-dom
/**
 * The page as it renders: scenes of the root with the kit's Tabs, ToggleGroups, Switch and Dialog live, given a real
 * run; a scene of the Edit Model editor, whose view a scene of the root doesn't draw; and Plays of the whole app on a
 * memory Router, for what only the running tree shows: Back and Forward, and an editor kept alive across tabs.
 */
import {
  EditorKeys,
  LiveModelEditor,
  LiveModelEditorEvents,
  type LiveModelEditorProps,
  RestoreDraft,
} from "#components/LiveModelEditor"
import { failureNote } from "#components/ModelPanel"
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
} from "#components/SamplerPlates"
import { pingNoteBox, sonarHint } from "#components/SonarPlate"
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
} from "#components/SurvivalTree"
import { limitNote } from "#components/WordlePlate"
import { analyticSick, bayesInput, initialBayes } from "#domain/Demos"
import { type EngineMode, InferenceFailed, type InferenceRun } from "#domain/Engine"
import { infoGain, recommend } from "#domain/Wordle"

import { App, AppNoDeps, isPlainClick } from "../src/App.ts"
import { AppRoute } from "../src/routes.ts"
import { bundledModelSource } from "../src/services/ProbEngine.ts"
import { appAt, BundledRuns, labAt, LeavePanel, routeAt } from "./fixtures.ts"

const byId = (id: string) => Locator.attr("id", id)
const engineButton = (engine: string) => Locator.inside(byId("engine"), Locator.attr("data-engine", engine))
const demoTab = (demo: string) => Locator.inside(Locator.className("demo-tabs"), Locator.attr("data-demo", demo))
const plateTab = (plate: string) => Locator.inside(Locator.className("plate-tabs"), Locator.attr("data-plate", plate))
const readout = (id: string) => Locator.inside(Locator.attr("data-readout", id), Locator.className("readout-value"))
/** Text with no bare "0%": a zero percentage not part of a larger number such as 5.00%. */
const noZeroPercent = /^(?![\s\S]*(?<![\d.])0%)/

/** `run` as a run in which no world survived the evidence, under `mode`. */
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

it.layer(BundledRuns.layer, { timeout: 120_000 })("App scene", (it) => {
  describe("the masthead and telemetry", () => {
    it.effect(
      "reads the run's telemetry in plain words, silent once current, and says Updating… while a run is on its way",
      () =>
        Effect.gen(function* () {
          const { wordleExact } = yield* BundledRuns
          const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
          s.expect(byId("run-status"))
            .toHaveText("Updating…")
            .expect(byId("telemetry"))
            .toHaveAttribute("data-status", "updating")
            .expect(readout("pruned"))
            .toHaveText("—")
            .loaded("inference", wordleExact)
            // A current run needs no status word: the figures are the news.
            .expect(byId("run-status"))
            .toHaveText("")
            .expect(byId("telemetry"))
            .toHaveAttribute("data-status", "ready")
            .expect(byId("telemetry"))
            .toHaveAttribute("data-waiting", "false")
            .expect(byId("telemetry"))
            .toHaveText(/^SURVIVING PROBABILITY.*PRUNED PATHS.*UNCERTAINTY.*RUN TIME/)
            // The switch names the solver; the telemetry never repeats it.
            .expect(byId("telemetry"))
            .toHaveText(/^(?![\s\S]*(SOLVER|Exact))/)
            .expect(Locator.text("EFFECT OPS"))
            .toBeAbsent()
            .expect(readout("pruned"))
            .toHaveText(String(wordleExact.report.prunedWorlds))
            .expect(readout("engine"))
            .toHaveText(/^[\d.]+ ms$/)
            .expect(Locator.attr("data-readout"))
            .toHaveCount(4)
            .expect(engineButton("exact"))
            .toHaveAttribute("aria-pressed", "true")
            .expect(byId("engine-label"))
            .toHaveText("SOLVER")
            .expect(byId("engine"))
            .toHaveText("ExactImportanceParticles")
            // A new clue is a new run: the last one stays on screen, marked updating.
            .click(Locator.attr("aria-label", /^Clue 1, letter 1 /))
            .expect(byId("run-status"))
            .toHaveText("Updating…")
            .expect(readout("pruned"))
            .toHaveText(String(wordleExact.report.prunedWorlds))
            .keepPending("inference")
        })
    )

    it.effect("says Model error, in vermilion, with a way to the Edit Model plate", () =>
      Effect.gen(function* () {
        const route = labAt()
        if (route._tag !== "Lab") return assert.fail("not the lab")
        const s = yield* HtmlScene.make(AppNoDeps, { route })
        s.loadFailed("inference", new InferenceFailed({ message: "ExecutionFailure: TypeError: boom", line: 4 }))
          .expect(byId("run-status"))
          .toHaveText("Model error")
          .expect(byId("open-failure"))
          .toHaveText("Open Edit Model →")
          .expect(byId("run-status"))
          .toHaveAttribute("class", /\bis-failed\b/)
          .expect(byId("telemetry"))
          .toHaveAttribute("data-status", "failed")
          .click(byId("open-failure"))
          .expectExact(Router.patchSearch(AppRoute, route, { plate: "model" }, { history: "push" }))
          .resolve(Router.PatchSearch, "navigated")
      })
    )

    it.effect("pushes the handler, the plate and the demo into the URL from the kit's own events", () =>
      Effect.gen(function* () {
        const { wordleExact } = yield* BundledRuns
        const route = labAt()
        if (route._tag !== "Lab") return assert.fail("not the lab")
        const s = yield* HtmlScene.make(AppNoDeps, { route })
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
    it.effect("draws the clue tiles, the surviving answers, and the next guesses, and adds one as a clue", () =>
      Effect.gen(function* () {
        const { wordleExact } = yield* BundledRuns
        const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
        s.loaded("inference", wordleExact)
          .expect(Locator.className("tile"))
          .toHaveCount(10)
          .expect(Locator.className("post-row"))
          .toHaveCount(7)
          .expect(Locator.attr("data-word", "MOIST"))
          .toHaveText(/^MOIST.*31\.0%/)
          .expect(Locator.attr("data-guess"))
          .toHaveCount(6)
          .click(Locator.attr("data-word", "JOUST"))
          .expect(Locator.className("tile"))
          .toHaveCount(15)
          .keepPending("inference")
      })
    )

    it.effect("offers Reset and Clear only when each would change the board", () =>
      Effect.gen(function* () {
        const { wordleExact } = yield* BundledRuns
        const opening = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
        opening
          .loaded("inference", wordleExact)
          // The opening board: Reset would do nothing.
          .expect(byId("reset-clues"))
          .toBeDisabled()
          .expect(byId("clear-clues"))
          .toBeDisabled(false)
          // A cycled tile is a change Reset undoes.
          .click(Locator.attr("aria-label", /^Clue 1, letter 1 C/))
          .keepPending("inference")
          .expect(byId("reset-clues"))
          .toBeDisabled(false)
        const cleared = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
        cleared
          .loaded("inference", wordleExact)
          .click(byId("clear-clues"))
          .keepPending("inference")
          // An empty board: Clear would do nothing; Reset brings the opening clues back.
          .expect(Locator.className("tile"))
          .toHaveCount(0)
          .expect(byId("clear-clues"))
          .toBeDisabled()
          .expect(byId("reset-clues"))
          .toBeDisabled(false)
      })
    )

    it.effect("cycles a tile's feedback in place", () =>
      Effect.gen(function* () {
        const { wordleExact } = yield* BundledRuns
        const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
        const tile = Locator.attr("aria-label", /^Clue 1, letter 1 C/)
        s.loaded("inference", wordleExact)
          .expect(tile)
          .toHaveAttribute("data-mark", "absent")
          .click(tile)
          .expect(tile)
          .toHaveAttribute("data-mark", "present")
          .keepPending("inference")
      })
    )

    it.effect(
      "selects a secret word to auto-score clues, celebrates solving in N guesses, toggles Hide/Reveal, and switches to manual on tile click",
      () =>
        Effect.gen(function* () {
          const { wordleExact } = yield* BundledRuns
          const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
          s.loaded("inference", wordleExact)
            .expect(byId("wordle-secret-bar"))
            .toHaveAttribute("data-secret-mode", "auto")
            .expect(byId("secret-word-select"))
            .toExist()
            .expect(byId("wordle-solved-badge"))
            .toBeAbsent()
            // Switch secret word to GHOST: existing SLOTH row re-scores immediately (H becomes present, O exact).
            .change(byId("secret-word-select"), "GHOST")
            .keepPending("inference")
            .expect(Locator.attr("aria-label", /^Clue 2, letter 3 O/))
            .toHaveAttribute("data-mark", "exact")
            .expect(Locator.attr("aria-label", /^Clue 2, letter 5 H/))
            .toHaveAttribute("data-mark", "present")
            // Hide / Reveal masks the selector without dropping the secret word.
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
            // Typing the secret word and adding it produces 5 green tiles and the celebratory badge.
            .type(byId("guess-input"), "GHOST")
            .click(byId("add-guess"))
            .keepPending("inference")
            .expect(byId("wordle-solved-badge"))
            .toHaveText("✓Solved in 3 guesses")
            // Clicking any tile cleanly switches back to Manual colors and shows the subtle note.
            .click(Locator.attr("aria-label", /^Clue 1, letter 1 C/))
            .keepPending("inference")
            .expect(byId("wordle-secret-bar"))
            .toHaveAttribute("data-secret-mode", "manual")
            .expect(byId("secret-manual-note"))
            .toHaveText(/^Switched to manual colors/)
            .expect(byId("toggle-secret-visibility"))
            .toBeAbsent()
            // Random picks a fresh dictionary word and clears the manual note.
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
    it.effect("draws pruned branches, and explains the node a reader clicks", () =>
      Effect.gen(function* () {
        const { wordleExact } = yield* BundledRuns
        const pruned = wordleExact.report.tree?.find((node) => node.kind === "pruned")
        const world = wordleExact.report.tree?.find((node) => node.kind === "world")
        assert.isDefined(pruned)
        assert.isDefined(world)
        if (pruned === undefined || world === undefined) return
        const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
        s.loaded("inference", wordleExact)
          .expect(byId("survival-tree"))
          .toExist()
          .expect(byId("tree-heading"))
          .toHaveText("READING THE TREE")
          .expect(byId("tree-note"))
          .toHaveText(defaultNote)
          .expect(byId("survival-tree"))
          .toHaveText(/× eliminated/)
          .expect(byId("survival-tree"))
          .toHaveText(/^(?![\s\S]*k\.abort)/)
          .click(Locator.attr("data-node", String(pruned.id)))
          .expect(byId("tree-note"))
          .toHaveText(
            /^The clue “[A-Z]+” contradicts (this path|these [\d,]+ paths), so (it stops|they stop) here\. .* of the prior probability, and now holds? none\.$/
          )
          .click(Locator.attr("data-node", String(world.id)))
          .expect(byId("tree-note"))
          .toHaveText(new RegExp(world.value ?? "world"))
          // A second click on the same node puts the marginalia back.
          .click(Locator.attr("data-node", String(world.id)))
          .expect(byId("tree-note"))
          .toHaveText(/^Select any node/)
      })
    )
  })

  describe("02 Sonar", () => {
    it.effect("pings a clicked cell, and shows the submarine only when revealed", () =>
      Effect.gen(function* () {
        const { sonarExact } = yield* BundledRuns
        const s = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "sonar" }) })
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

    it.effect("stops offering cells as buttons once every ping is used, and says how to start a new hunt", () =>
      Effect.gen(function* () {
        const { sonarExact } = yield* BundledRuns
        const s = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "sonar" }) })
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
          .toHaveAttribute("aria-label", /^Cell H8: posterior .+ \(ping limit reached\)$/)
          .expect(Locator.attr("data-cell", "H8"))
          .toHaveAttribute("class", /\bis-at-limit\b/)
          .expect(byId("sonar-hint"))
          .toHaveText("Maximum 9 pings reached — click Clear Pings to start a new hunt.")
          // No cell handles a click any more: HtmlScene refuses a click that nothing handles.
          .expect(byId("clear-pings"))
          .toBeDisabled(false)
      })
    )

    it.effect("sums an edit's outcomes that share a cell: {x, y, flag} reads as one cell holding all of it", () =>
      Effect.gen(function* () {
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
            // A report without cell sums: the plate sums the posterior list it has.
            cells: [],
          },
        }
        const s = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "sonar" }) })
        s.loaded("inference", custom)
          .expect(Locator.attr("data-cell", "A1"))
          .toHaveAttribute("aria-label", "Ping A1: probability 100.0%")
          .expect(byId("sonar-best"))
          .toHaveText("A1 · 100.0%")
          .expect(byId("sonar-grid"))
          .toHaveAttribute("aria-label", /^Sonar grid\. Most likely position A1\./)
      })
    )

    it.effect("reads a cell from the engine's sums over the whole support, not the cut posterior list", () =>
      Effect.gen(function* () {
        const { sonarExact } = yield* BundledRuns
        // `{ x: 0, y: 0, tag: p.uniformInt(0, 511) }`: 512 outcomes in one cell, more than the posterior list keeps.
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
        const s = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "sonar" }) })
        s.loaded("inference", custom)
          .expect(Locator.attr("data-cell", "A1"))
          .toHaveAttribute("aria-label", "Ping A1: probability 100.0%")
          .expect(Locator.attr("data-cell", "B1"))
          .toHaveAttribute("aria-label", "Ping B1: probability 0%")
          .expect(byId("sonar-best"))
          .toHaveText("A1 · 100.0%")
      })
    )

    it.effect(
      "describes pings and drift for the bundled model only: an edit's figure says it is the custom model's",
      () =>
        Effect.gen(function* () {
          const { sonarExact } = yield* BundledRuns
          const bundled = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "sonar" }) })
          bundled
            .loaded("inference", sonarExact)
            .expect(Locator.text("Each ping weighs candidate positions by how closely"))
            .toHaveCount(1)
            .expect(Locator.text("from your custom model"))
            .toBeAbsent()
          const custom: InferenceRun = { ...sonarExact, edited: true, source: `${bundledModelSource.sonar}\n// mine` }
          const edited = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "sonar" }) })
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
    it.effect("checks the exact posterior against Bayes' theorem on the page", () =>
      Effect.gen(function* () {
        const { bayesExact } = yield* BundledRuns
        const s = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "bayes" }) })
        const analytic = `${(analyticSick(initialBayes) * 100).toFixed(1)}%`
        s.loaded("inference", bayesExact)
          .expect(byId("bayes-check"))
          .toHaveText(new RegExp(analytic.replace(".", "\\.")))
          .expect(byId("bayes-bars"))
          .toExist()
          .type(byId("slider-prevalence"), "0.05")
          .keepPending("inference")
      })
    )

    it.effect("keeps the controls and the prior while the first run is pending, with no 0% posterior", () =>
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "bayes" }) })
        s.expect(byId("slider-prevalence"))
          .toExist()
          .expect(byId("bayes-check"))
          .toHaveAttribute("data-posterior-state", "pending")
          .expect(byId("bayes-check"))
          .toHaveText(/Computing posterior…$/)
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

    it.effect("says the first run failed, rather than that it is still computing, when there is no posterior", () =>
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "bayes" }) })
        s.loadFailed(
          "inference",
          new InferenceFailed({ message: "ExecutionFailure: RangeError: p.factor got NaN", line: 3 })
        )
          .expect(byId("run-status"))
          .toHaveText("Model error")
          .expect(byId("bayes-check"))
          .toHaveAttribute("data-posterior-state", "failed")
          .expect(byId("bayes-check"))
          .toHaveText(/The model hit an error\. Open Edit Model to see where\.$/)
          .expect(byId("bayes-check"))
          .toHaveText(/^(?![\s\S]*Computing posterior)/)
          .expect(byId("bayes-bars"))
          .toHaveText(noZeroPercent)
          .expect(Locator.className("bar-post"))
          .toHaveCount(0)
      })
    )

    it.effect("says the sampler is exhausted, or the evidence impossible, instead of a 0% posterior", () =>
      Effect.gen(function* () {
        const { bayesExact } = yield* BundledRuns
        const sampled = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "bayes", engine: "importance" }) })
        sampled
          .loaded("inference", exhaustedRun(bayesExact, "importance"))
          .expect(byId("slider-prevalence"))
          .toExist()
          .expect(byId("bayes-check"))
          .toHaveAttribute("data-posterior-state", "exhausted")
          .expect(byId("bayes-check"))
          .toHaveText(/0 \/ 600 samples matched the evidence: the sampler came up empty/)
          // An empty posterior has no entropy: a dash, never 0.00 bits (which would claim certainty).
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
        const exact = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "bayes" }) })
        exact
          .loaded("inference", exhaustedRun(bayesExact, "exact"))
          .expect(byId("bayes-check"))
          .toHaveText(/0 surviving probability \(exact proof\): this evidence is impossible under the model/)
          .expect(readout("entropy"))
          .toHaveText("—")
          .expect(byId("bayes-bars"))
          .toHaveText(noZeroPercent)
          .expect(Locator.text("Identical"))
          .toBeAbsent()
      })
    )

    it.effect(
      "withholds stale Bayes posteriors and exhaustion notes whenever controls change until the matching run lands",
      () =>
        Effect.gen(function* () {
          const { bayesExact } = yield* BundledRuns
          // 1. Changing Medical controls (2 positive tests, or moving a slider) never pairs the new analytic check with
          // the previous exact posterior or stale telemetry while inference is pending.
          const medical = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "bayes" }) })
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
            .toHaveText(/Computing posterior…$/)
            .expect(byId("bayes-check"))
            .toHaveText(/^(?![\s\S]*exact solver gives)/)
            .expect(Locator.attr("data-posterior", "Sick"))
            .toHaveText("—")
            .expect(Locator.className("bar-post"))
            .toHaveCount(0)
            .keepPending("inference")

          // 2. Switching from an exhausted Medical importance run to Monty Hall withholds the exhausted Medical note
          // and telemetry readout.
          const toMonty = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "bayes", engine: "importance" }) })
          toMonty
            .loaded("inference", exhaustedRun(bayesExact, "importance"))
            .childEmit(ToggleGroup, "bayes-kind", ToggleGroupEvents.Toggled({ value: ["monty"] }))
            .expect(readout("surviving"))
            .toHaveText("—")
            .expect(byId("bayes-check"))
            .toHaveAttribute("data-posterior-state", "pending")
            .expect(byId("bayes-check"))
            .toHaveText(/Computing posterior…$/)
            .expect(byId("bayes-check"))
            .toHaveText(/^(?![\s\S]*0 \/ 600 samples)/)
            .expect(byId("bayes-bars"))
            .toHaveText(noZeroPercent)
            .keepPending("inference")

          // 3. Switching from an impossible 4-door Monty run back to Medical withholds the impossible Monty proof
          // across both the figure and telemetry.
          const montyExhausted: InferenceRun = {
            ...exhaustedRun(bayesExact, "exact"),
            inputKey: JSON.stringify(bayesInput({ ...initialBayes, kind: "monty", doors: 4, pick: 0 })),
          }
          const toMedical = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "bayes" }) })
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
            .toHaveText(/Computing posterior…$/)
            .expect(byId("bayes-check"))
            .toHaveText(/^(?![\s\S]*exact proof)/)
            .keepPending("inference")

          // 4. Changing Monty Pick 1 -> Pick 3 never flashes "Staying with Door 3 wins 0%" from Pick 1's report.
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
          const pickShift = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "bayes" }) })
          pickShift
            .loaded("inference", bayesExact)
            .childEmit(ToggleGroup, "bayes-kind", ToggleGroupEvents.Toggled({ value: ["monty"] }))
            .loaded("inference", montyPick1)
            .expect(byId("bayes-check"))
            .toHaveText(/Staying with Door 1 wins 33\.3%/)
            .childEmit(ToggleGroup, "pick", ToggleGroupEvents.Toggled({ value: ["2"] }))
            .expect(byId("bayes-check"))
            .toHaveAttribute("data-posterior-state", "pending")
            .expect(byId("bayes-check"))
            .toHaveText(/Computing posterior…$/)
            .expect(byId("bayes-check"))
            .toHaveText(noZeroPercent)
            .expect(Locator.attr("data-posterior", "Door 3"))
            .toHaveText("—")
            .keepPending("inference")
        })
    )
  })

  describe("04 TrueSkill", () => {
    it.effect("adds a match to the ledger, and ranks the four players", () =>
      Effect.gen(function* () {
        const { trueskillExact } = yield* BundledRuns
        const s = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "trueskill" }) })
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

    it.effect("draws the prior alone while the first run is pending, never 0.00 ± 0.00", () =>
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "trueskill" }) })
        s.expect(Locator.attr("data-flip"))
          .toHaveCount(3)
          .expect(byId("add-match"))
          .toExist()
          .expect(byId("trueskill-status"))
          .toHaveAttribute("data-posterior-state", "pending")
          .expect(byId("trueskill-status"))
          .toHaveText(/^Computing posterior…/)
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

    it.effect("says the first run failed, rather than that it is still computing, and ranks nobody", () =>
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "trueskill" }) })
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

    it.effect(
      "describes match weights for the bundled model only: an edit's figure says it is the custom model's",
      () =>
        Effect.gen(function* () {
          const { trueskillExact } = yield* BundledRuns
          const bundled = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "trueskill" }) })
          bundled
            .loaded("inference", trueskillExact)
            .expect(Locator.text("Each match weighs skill pairings by how likely that win and margin are."))
            .toHaveCount(1)
            .expect(Locator.text("from your custom model"))
            .toBeAbsent()
            // The bundled figure keeps its dashed prior and its legend.
            .expect(Locator.className("skill-prior"))
            .toHaveCount(4)
            .expect(Locator.className("legend-prior"))
            .toHaveText("prior")
          const custom: InferenceRun = {
            ...trueskillExact,
            edited: true,
            source: `${bundledModelSource.trueskill}\n// mine`,
          }
          const edited = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "trueskill" }) })
          edited
            .loaded("inference", custom)
            // The edit's posterior still has a tier per player, so the plate ranks them under the custom-model note.
            .expect(Locator.attr("data-rank"))
            .toHaveCount(4)
            .expect(Locator.className("legend"))
            .toHaveText("posterior Showing skill posteriors from your custom model.")
            .expect(Locator.text("Each match weighs"))
            .toBeAbsent()
            // The dashed prior is the bundled model's: an edit's curves are drawn without it.
            .expect(Locator.className("skill-post"))
            .toHaveCount(4)
            .expect(Locator.className("skill-prior"))
            .toHaveCount(0)
            .expect(Locator.className("legend-prior"))
            .toBeAbsent()
        })
    )

    it.effect(
      "summarizes an edited model that returns no tier per player, instead of ranking four players on zeros",
      () =>
        Effect.gen(function* () {
          const { trueskillExact } = yield* BundledRuns
          // An edited model that returns one scalar, the match's favourite, has surviving worlds but no player marginals.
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
          const s = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "trueskill" }) })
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
            // No cards of a prior the edit may not have, and no legend for curves that aren't drawn: the status speaks.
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

    it.effect("summarizes an edited model whose tiers fall outside 1..7, instead of ranking them on zeros", () =>
      Effect.gen(function* () {
        const { trueskillExact } = yield* BundledRuns
        // One numeric tier per player, but every one is an 8 the plate has no column for.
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
        const s = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "trueskill" }) })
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

    it.effect("names an exhausted sampler or impossible evidence, and ranks nobody on zeros", () =>
      Effect.gen(function* () {
        const { trueskillExact } = yield* BundledRuns
        const sampled = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "trueskill", engine: "smc" }) })
        sampled
          .loaded("inference", exhaustedRun(trueskillExact, "smc"))
          .expect(byId("trueskill-status"))
          .toHaveAttribute("data-posterior-state", "exhausted")
          .expect(byId("trueskill-status"))
          .toHaveText(/^0 \/ 48 particles survived: the filter came up empty/)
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
        const exact = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "trueskill" }) })
        exact
          .loaded("inference", exhaustedRun(trueskillExact, "exact"))
          .expect(byId("trueskill-status"))
          .toHaveText(/^0 surviving probability \(exact proof\): this evidence is impossible/)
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

    it.effect("draws an edit that observes false with its status alone: no bundled prior, no posterior legend", () =>
      Effect.gen(function* () {
        const { trueskillExact } = yield* BundledRuns
        const source = bundledModelSource.trueskill.replace(
          "  return skillByPlayer\n",
          "  prob.observe(false)\n  return skillByPlayer\n"
        )
        assert.notStrictEqual(source, bundledModelSource.trueskill)
        const impossible: InferenceRun = { ...exhaustedRun(trueskillExact, "exact"), edited: true, source }
        const s = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "trueskill" }) })
        s.loaded("inference", impossible)
          .expect(byId("trueskill-status"))
          .toHaveAttribute("data-posterior-state", "exhausted")
          .expect(byId("trueskill-status"))
          .toHaveText(/^0 surviving probability \(exact proof\)/)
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
    it.effect("shows the model's own code, highlighted, with the solver it runs under and the way to the editor", () =>
      Effect.gen(function* () {
        const { wordleExact } = yield* BundledRuns
        const route = labAt()
        if (route._tag !== "Lab") return assert.fail("not the lab")
        const s = yield* HtmlScene.make(AppNoDeps, { route })
        const wordleLines = bundledModelSource.wordle.split("\n")
        const first = wordleLines.findIndex((line) => line.startsWith("export function model("))
        const last = wordleLines.indexOf("}", first)
        s.loaded("inference", wordleExact)
          .expect(plateTab("tree"))
          .toHaveText("Decision Tree")
          .expect(plateTab("model"))
          .toHaveText("Edit Model")
          .expect(plateTab("peek"))
          .toBeAbsent()
          // The file and the lines shown, so a listing that starts at line 3 reads as a cut.
          .expect(byId("model-panel-title"))
          .toHaveText(`wordle.model.ts · lines ${first + 1}–${last + 1} · UNCHANGED UNDER EXACT`)
          .expect(byId("model-pill"))
          .toBeAbsent()
          .expect(byId("model-failure"))
          .toBeAbsent()
          // The model function itself, numbered as in its file: no import ceremony on its first line.
          .expect(Locator.inside(byId("model-code"), Locator.className("code-num")))
          .toHaveCount(last - first + 1)
          .expect(Locator.inside(byId("model-code"), Locator.attr("data-line", String(last + 1))))
          .toHaveText(`${last + 1}}`)
          .expect(Locator.inside(byId("model-code"), Locator.attr("data-line", String(first + 1))))
          .toHaveText(`${first + 1}export function model(prob: Prob, input: WordleInput) {`)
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
          .toHaveText(/^(?![\s\S]*import type)/)
          .click(byId("edit-model"))
          .expectExact(Router.patchSearch(AppRoute, route, { plate: "model" }, { history: "push" }))
          .resolve(Router.PatchSearch, "navigated")
      })
    )

    it.effect("names the solver and the figure it draws, and shows the Bayes problem on screen", () =>
      Effect.gen(function* () {
        const { bayesExact, wordleImportance, wordleSmc } = yield* BundledRuns
        const importance = yield* HtmlScene.make(AppNoDeps, { route: labAt({ engine: "importance" }) })
        importance
          .loaded("inference", wordleImportance)
          .expect(plateTab("tree"))
          .toHaveText("Convergence")
          .expect(byId("model-panel-title"))
          .toHaveText(/^wordle\.model\.ts · lines \d+–\d+ · UNCHANGED UNDER IMPORTANCE$/)
          .expect(Locator.inside(Locator.attr("data-readout", "engine"), Locator.className("readout-label")))
          .toHaveText("SAMPLES")
          .expect(readout("engine"))
          .toHaveText(/^600 · [\d.]+ ms$/)
          .expect(Locator.text("IMPORTANCE SAMPLING · CONVERGENCE"))
          .toExist()
          .expect(Locator.text("EFFECTIVE SAMPLES"))
          .toExist()
        const particles = yield* HtmlScene.make(AppNoDeps, { route: labAt({ engine: "smc" }) })
        particles
          .loaded("inference", wordleSmc)
          .expect(plateTab("tree"))
          .toHaveText("Particle Filter")
          .expect(byId("model-panel-title"))
          .toHaveText(/^wordle\.model\.ts · lines \d+–\d+ · UNCHANGED UNDER PARTICLES$/)
          .expect(Locator.inside(Locator.attr("data-readout", "engine"), Locator.className("readout-label")))
          .toHaveText("PARTICLES")
          // The run's own population: Wordle's filter runs 256 particles.
          .expect(readout("engine"))
          .toHaveText(/^256 · [\d.]+ ms$/)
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
        const bayes = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "bayes" }) })
        bayes
          .loaded("inference", bayesExact)
          .expect(firstLine(medical))
          .toHaveText(`${medical}function medical(prob: Prob, input: MedicalInput) {`)
          .expect(firstLine(monty))
          .toBeAbsent()
          .expect(byId("bayes-check"))
          .toHaveText(/ForkScript's exact solver gives 15\.4%\. Identical\.$/)
          .childEmit(ToggleGroup, "bayes-kind", ToggleGroupEvents.Toggled({ value: ["monty"] }))
          .expect(firstLine(monty))
          .toHaveText(`${monty}function monty(prob: Prob, input: MontyInput) {`)
          // While Monty Hall is still computing, withhold the stale Medical posterior instead of flashing 0% per door.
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
    it.effect("disables Add clue until the guess is a five-letter word", () =>
      Effect.gen(function* () {
        const { wordleExact } = yield* BundledRuns
        const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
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

    it.effect("disables every control that would add a clue at the sixth row, and says why", () =>
      Effect.gen(function* () {
        const { wordleExact } = yield* BundledRuns
        const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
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
          // No dead suggestion chips: one line says why there is no next guess.
          .expect(Locator.attr("data-guess"))
          .toHaveCount(0)
          .expect(byId("next-guess-note"))
          .toHaveText("6 clues used — reset or clear to try another sequence.")
          .expect(byId("wordle-hint"))
          .toHaveText(limitNote(6))
          // Reset and Clear stay live: they are the way out.
          .expect(byId("reset-clues"))
          .toBeDisabled(false)
          .expect(byId("clear-clues"))
          .toBeDisabled(false)
      })
    )

    it.effect(
      "draws a custom Wordle model's non-word outcomes as they are, with no Wordle reading laid over them",
      () =>
        Effect.gen(function* () {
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
          const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
          s.loaded("inference", custom)
            .expect(byId("wordle-custom"))
            .toHaveText(/^Custom model output/)
            .expect(Locator.className("post-row"))
            .toHaveCount(2)
            .expect(Locator.attr("data-outcome", "1"))
            .toHaveText(/^1.*62\.5%$/)
            .expect(Locator.attr("data-outcome", '{"a":1}'))
            .toExist()
            .expect(Locator.attr("data-word"))
            .toHaveCount(0)
            .expect(Locator.attr("data-guess"))
            .toHaveCount(0)
            // Its outcomes aren't guess rows, so the hint promises only the tiles.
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
            // The panel shows the code that ran: the user's edit, named as such.
            .expect(byId("model-edited"))
            .toHaveText("YOUR EDIT")
            .expect(byId("model-code"))
            .toHaveText(/return answer\.length/)
        })
    )

    it.effect("says the board is solved instead of offering 0.00-bit guesses when one candidate remains", () =>
      Effect.gen(function* () {
        const { wordleExact } = yield* BundledRuns
        const solved: InferenceRun = {
          ...wordleExact,
          report: { ...wordleExact.report, posterior: [{ key: '"MOIST"', value: "MOIST", prob: 1 }], support: 1 },
        }
        const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
        s.loaded("inference", solved)
          .expect(Locator.attr("data-guess"))
          .toHaveCount(0)
          .expect(byId("next-guess-note"))
          .toHaveText("Solved — only one candidate remains.")
          .expect(Locator.text("SUGGESTED NEXT GUESS"))
          .toBeAbsent()
      })
    )

    it.effect('keeps "solved" for Exact: a sampler that drew one answer says so and points to Exact', () =>
      Effect.gen(function* () {
        const { wordleImportance, wordleSmc } = yield* BundledRuns
        for (const [engine, run] of [
          ["importance", wordleImportance],
          ["smc", wordleSmc],
        ] as const) {
          const sampled: InferenceRun = {
            ...run,
            report: { ...run.report, posterior: [{ key: '"MOIST"', value: "MOIST", prob: 1 }], support: 1 },
          }
          const s = yield* HtmlScene.make(AppNoDeps, { route: labAt({ engine }) })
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

    it.effect("names an edited model's empty clue list as such, not as every dictionary word still possible", () =>
      Effect.gen(function* () {
        const { wordleExact } = yield* BundledRuns
        const source = bundledModelSource.wordle.replace("  return answer\n", "  return answer.length\n")
        const custom: InferenceRun = {
          ...wordleExact,
          edited: true,
          source,
          report: { ...wordleExact.report, posterior: [{ key: "5", value: 5, prob: 1 }], support: 1, marginals: [] },
        }
        const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
        s.loaded("inference", custom)
          .click(byId("clear-clues"))
          .keepPending("inference")
          .keepPending("fallback")
          .expect(Locator.className("tile-empty"))
          .toHaveText("No clues entered — running your custom model with an empty clue list.")
      })
    )

    it.effect(
      "reads an edit's string outcomes that aren't five-letter answers as custom output, not Wordle guesses",
      () =>
        Effect.gen(function* () {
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
          const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
          s.loaded("inference", custom)
            .expect(byId("wordle-custom"))
            .toHaveText(/^Custom model output/)
            .expect(Locator.attr("data-outcome", "Heads"))
            .toHaveText(/^Heads.*75\.0%$/)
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

    it.effect(
      "names an edit's empty exact posterior as ruled out by the model's observations, not contradicting clues",
      () =>
        Effect.gen(function* () {
          const { wordleExact } = yield* BundledRuns
          const source = bundledModelSource.wordle.replace("  return answer\n", "  p.observe(false)\n  return answer\n")
          const empty: InferenceRun = {
            ...wordleExact,
            edited: true,
            source,
            report: { ...wordleExact.report, posterior: [], support: 0, worlds: 0, survivingMass: 0, marginals: [] },
          }
          const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
          s.loaded("inference", empty)
            .expect(Locator.className("post-empty"))
            .toHaveText(
              "0% surviving (exact proof): every path was ruled out by the model's observations. Edit the model, cycle " +
                "a tile, or reset."
            )
            .expect(Locator.text("contradict each other"))
            .toBeAbsent()
            // No word is on the page to click, so the hint promises only the tiles.
            .expect(byId("wordle-hint"))
            .toHaveText("Click any tile to cycle absent / misplaced / exact.Tap a tile to cycle its color.")
            .expect(Locator.text("click a word"))
            .toBeAbsent()
            .expect(Locator.text("tap a word"))
            .toBeAbsent()
        })
    )

    it.effect(
      "names the bundled model's empty exact posterior by its dictionary, true however the clues ruled it out",
      () =>
        Effect.gen(function* () {
          const { wordleExact } = yield* BundledRuns
          const empty: InferenceRun = {
            ...wordleExact,
            report: { ...wordleExact.report, posterior: [], support: 0, worlds: 0, survivingMass: 0, marginals: [] },
          }
          const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
          s.loaded("inference", empty)
            .expect(Locator.className("post-empty"))
            .toHaveText(
              "0% surviving (exact proof): no word in the model's dictionary matches these clues. Cycle a tile or reset."
            )
            .expect(byId("wordle-hint"))
            .toHaveText("Click any tile to cycle absent / misplaced / exact.Tap a tile to cycle its color.")
        })
    )

    it.effect("gives an edit's five-letter answers outside the lexicon their real information gain", () =>
      Effect.gen(function* () {
        const { wordleExact } = yield* BundledRuns
        const source = bundledModelSource.wordle.replace(
          "  return answer\n",
          '  return p.flip(0.5) ? "ZEBRA" : "MOIST"\n'
        )
        const posterior = [
          { key: '"ZEBRA"', value: "ZEBRA", prob: 0.5 },
          { key: '"MOIST"', value: "MOIST", prob: 0.5 },
        ]
        // Guessing either word splits an even pair in two: one bit, ZEBRA's as much as MOIST's.
        assert.closeTo(infoGain("ZEBRA", posterior), 1, 1e-9)
        assert.closeTo(infoGain("MOIST", posterior), 1, 1e-9)
        const ranked = recommend(posterior, 200)
        assert.closeTo(ranked.find((entry) => entry.word === "ZEBRA")!.gain, 1, 1e-9)
        assert.isTrue(ranked.find((entry) => entry.word === "ZEBRA")!.candidate)
        const custom: InferenceRun = {
          ...wordleExact,
          edited: true,
          source,
          report: { ...wordleExact.report, posterior, support: 2, marginals: [] },
        }
        const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
        s.loaded("inference", custom)
          .expect(Locator.attr("data-word", "ZEBRA"))
          .toHaveText(/1\.00 bits$/)
          .expect(Locator.attr("data-word", "MOIST"))
          .toHaveText(/1\.00 bits$/)
          .expect(Locator.attr("data-guess", "ZEBRA"))
          .toExist()
      })
    )

    it.effect(
      "counts an edit's answers past the posterior list from its support, with each gain over all of them",
      () =>
        Effect.gen(function* () {
          const { wordleExact } = yield* BundledRuns
          // 128 equally likely answers: i in 0..127 written in base 4 over ABCD, least significant letter first.
          const posterior = Array.from({ length: 128 }, (_, i) => {
            const word = Array.from({ length: 5 }, (_, k) => "ABCD"[Math.floor(i / 4 ** k) % 4]).join("")
            return { key: JSON.stringify(word), value: word, prob: 1 / 128 }
          }).sort((a, b) => (a.key < b.key ? -1 : 1))
          assert.strictEqual(infoGain("AAAAA", posterior).toFixed(2), "3.43")
          const custom: InferenceRun = {
            ...wordleExact,
            edited: true,
            source: `${bundledModelSource.wordle}\n// mine`,
            report: { ...wordleExact.report, posterior, support: 128, marginals: [] },
          }
          const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
          s.loaded("inference", custom)
            .expect(Locator.className("post-row"))
            .toHaveCount(8)
            .expect(Locator.className("post-more"))
            .toHaveText("+ 120 smaller answers")
            .expect(Locator.attr("data-word", "AAAAA"))
            .toHaveText(/3\.43 bits$/)
            .expect(Locator.className("post-gain"))
            .toHaveCount(8)
            .expect(byId("wordle-truncated"))
            .toBeAbsent()
        })
    )

    it.effect("shows no gain or next guess when the run found more answers than its posterior list holds", () =>
      Effect.gen(function* () {
        const { wordleExact } = yield* BundledRuns
        const posterior = Array.from({ length: 256 }, (_, i) => {
          const word = Array.from({ length: 5 }, (_, k) => "ABCDE"[Math.floor(i / 5 ** k) % 5]).join("")
          return { key: JSON.stringify(word), value: word, prob: 1 / 500 }
        })
        const custom: InferenceRun = {
          ...wordleExact,
          edited: true,
          source: `${bundledModelSource.wordle}\n// mine`,
          report: { ...wordleExact.report, posterior, support: 500, marginals: [] },
        }
        const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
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

    it.effect(
      "draws an edited Bayes model's own posterior, with neither the bundled prior nor Bayes' theorem over it",
      () =>
        Effect.gen(function* () {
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
          const s = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "bayes" }) })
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
            // Its caption claims no bundled problem or prior: it is the custom model's posterior.
            .expect(Locator.text("FIG. 03 — CUSTOM MODEL POSTERIOR"))
            .toExist()
            .expect(Locator.text("FIG. 03 — BASE-RATE TEST: PRIOR VS. POSTERIOR"))
            .toBeAbsent()
            .expect(Locator.text("Bayes' theorem gives"))
            .toBeAbsent()
            // The bundled prior (1.00% sick) draws no bar under a custom model's posterior.
            .expect(Locator.inside(byId("bayes-bars"), Locator.text("1.00%")))
            .toBeAbsent()
            // An edited source is shown from its own model, never the bundled medical() it may no longer have.
            .expect(Locator.inside(byId("model-code"), Locator.attr("data-line", String(model))))
            .toHaveText(`${model}export function model(prob: Prob, input: BayesInput) {`)
            .expect(byId("model-edited"))
            .toHaveText("YOUR EDIT")
        })
    )

    it.effect("labels the bundled Bayes bars as dashed prior against posterior, with a key", () =>
      Effect.gen(function* () {
        const { bayesExact } = yield* BundledRuns
        const s = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "bayes" }) })
        s.loaded("inference", bayesExact)
          .expect(byId("bayes-bars"))
          .toHaveText(/PRIOR \(DASHED\) VS\. POSTERIOR/)
          .expect(Locator.className("bayes-legend"))
          .toHaveText("prior posterior")
          .expect(Locator.className("bar-prior"))
          .toHaveCount(2)
      })
    )

    it.effect("keeps the code that produced the figures on screen when the latest run fails, and says so", () =>
      Effect.gen(function* () {
        const { wordleExact } = yield* BundledRuns
        const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
        s.loaded("inference", wordleExact)
          .click(Locator.attr("aria-label", /^Clue 1, letter 1 /))
          .loadFailed("inference", new InferenceFailed({ message: "ExecutionFailure: TypeError: boom", line: 4 }))
          .expect(byId("model-failure"))
          .toHaveText(`${failureNote.run} Fix in Edit Model →`)
          // The banner's own link is the way to the editor: the header's Edit Model gives way to it.
          .expect(byId("edit-model"))
          .toBeAbsent()
          .expect(byId("model-panel-title"))
          .toHaveText(/^wordle\.model\.ts · lines \d+–\d+ · UNCHANGED UNDER EXACT$/)
          .expect(byId("model-code"))
          .toHaveText(/prob\.observe\(matches, clue\.guess\)/)
          // No earlier run of these clues is on screen, so the status claims none.
          .expect(byId("run-status"))
          .toHaveText("Model error")
          .expect(byId("telemetry"))
          .toHaveAttribute("data-status", "failed")
      })
    )

    it.effect(
      "tells a tree that only weighs its paths from one that prunes, and rings eliminated choices in vermilion",
      () =>
        Effect.gen(function* () {
          const { sonarExact, wordleExact } = yield* BundledRuns
          const sonar = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "sonar" }) })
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
          const wordle = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
          wordle
            .loaded("inference", wordleExact)
            .expect(Locator.text("FIG. 01.B — DECISION & PRUNING TREE"))
            .toExist()
            .expect(Locator.className("tree-dot-dead"))
            .toHaveCount(dead)
            .expect(Locator.className("legend-cut"))
            .toHaveText("Red = eliminated")
        })
    )
  })

  describe("How it works", () => {
    it.effect(
      "opens the engine dialog from the tab bar, explains the solvers in plain words, and counts this run",
      () =>
        Effect.gen(function* () {
          const { wordleExact } = yield* BundledRuns
          const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
          const dialog = HtmlLocator.role("dialog", { name: "How ForkScript runs this model" })
          s.loaded("inference", wordleExact)
            .expect(dialog)
            .toBeAbsent()
            .expect(byId("how-it-works"))
            .toHaveText("?How it works")
            .expect(byId("how-it-works"))
            .toHaveAttribute("aria-expanded", "false")
            .childEmit(Dialog, "engine", DialogEvents.RequestedOpen({ triggerId: "how-it-works" }))
            .expect(dialog)
            .toExist()
            .expect(byId("how-it-works"))
            .toHaveAttribute("aria-expanded", "true")
            .expect(Locator.inside(dialog, Locator.className("how-list")))
            .toHaveText(/^Your model is ordinary code\./)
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
            // The footer and a phone's masthead open the same dialog.
            .click(byId("colophon-how"))
            .expect(dialog)
            .toExist()
            .childEmit(Dialog, "engine", DialogEvents.RequestedClose({ reason: "close-press" }))
            .click(byId("how-it-works-top"))
            .expect(dialog)
            .toExist()
        })
    )

    it.effect(
      "keeps an old ?plate=peek link working: the plain-words overview and this run's counts, the code in the dialog",
      () =>
        Effect.gen(function* () {
          const { wordleExact } = yield* BundledRuns
          const s = yield* HtmlScene.make(AppNoDeps, { route: labAt({ plate: "peek" }) })
          s.loaded("inference", wordleExact)
            .expect(plateTab("peek"))
            .toHaveAttribute("aria-selected", "true")
            .expect(plateTab("peek"))
            .toHaveText("How It Runs")
            .expect(Locator.className("peek"))
            .toHaveText(/How ForkScript runs this/)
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
    it.effect("starts OFF at rest, toggles the X-ray guide overlay, and dismisses via button or Escape", () =>
      Effect.gen(function* () {
        const { wordleExact } = yield* BundledRuns
        const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
        s.loaded("inference", wordleExact)
          .expect(byId("explain-toggle"))
          .toHaveAttribute("aria-pressed", "false")
          .expect(byId("explain-guide"))
          .toBeAbsent()
          .expect(byId("explain-popover"))
          .toBeAbsent()
          // Activating `? Explain` illuminates all 5 non-overlapping X-ray callouts.
          .click(byId("explain-toggle"))
          .expectMount(ExplainEscape())
          .expect(byId("explain-toggle"))
          .toHaveAttribute("aria-pressed", "true")
          .expect(byId("explain-guide"))
          .toExist()
          .expect(Locator.className("xray-card"))
          .toHaveCount(5)
          // Clicking Details on an X-ray card opens its anchored popover; Escape closes the popover first, then the guide.
          .click(Locator.attr("data-xray-detail", "trace"))
          .expectMount(PositionExplainPopover({ topic: "trace" }))
          .expect(byId("explain-popover"))
          .toHaveAttribute("data-explain-topic", "trace")
          .expect(byId("explain-popover"))
          .toHaveText(/WHAT YOU'RE LOOKING AT.*WHAT FORKSCRIPT IS DOING HERE.*TRY THIS/)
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

    it.effect("opens anchored inline `?` popovers on major panes and closes on backdrop click or close button", () =>
      Effect.gen(function* () {
        const { wordleExact, sonarSmc } = yield* BundledRuns
        const wordle = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
        wordle
          .loaded("inference", wordleExact)
          // All 6 inline `?` triggers are present on the default Wordle view.
          .expect(Locator.attr("data-explain-trigger"))
          .toHaveCount(6)
          .click(Locator.attr("data-explain-trigger", "primary"))
          .expectMount(PositionExplainPopover({ topic: "primary" }))
          .expect(Locator.attr("data-explain-trigger", "primary"))
          .toHaveAttribute("aria-expanded", "true")
          .expect(byId("explain-popover"))
          .toHaveText(/Clue Tiles & Surviving Candidates/)
          .expect(byId("explain-popover"))
          .toHaveText(/p\.categorical/)
          // Clicking the backdrop outside the popover closes it cleanly.
          .click(byId("explain-backdrop"))
          .expect(byId("explain-popover"))
          .toBeAbsent()
          .expect(Locator.attr("data-explain-trigger", "primary"))
          .toHaveAttribute("aria-expanded", "false")
          // Opening the solver popover and closing via × button.
          .click(Locator.attr("data-explain-trigger", "solver"))
          .expectMount(PositionExplainPopover({ topic: "solver" }))
          .expect(byId("explain-popover"))
          .toHaveText(/Fx\.define/)
          .expect(byId("explain-popover"))
          .toHaveText(/k\.resume/)
          .click(byId("close-explain-popover"))
          .expect(byId("explain-popover"))
          .toBeAbsent()

        // Adapts dynamically to Sonar under Particles.
        const sonar = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "sonar", engine: "smc" }) })
        sonar
          .loaded("inference", sonarSmc)
          .click(Locator.attr("data-explain-trigger", "trace"))
          .expectMount(PositionExplainPopover({ topic: "trace" }))
          .expect(byId("explain-popover"))
          .toHaveText(/Resampling Ancestry & ESS/)
      })
    )

    it.effect("shows a complete, unclipped scenario question for every preset", () =>
      Effect.gen(function* () {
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
          const s = yield* HtmlScene.make(AppNoDeps, { route: item.route })
          s.loaded("inference", item.run).expect(byId("scenario-lead")).toHaveText(item.expected)
          assert.isFalse(item.expected.includes("..."))
          assert.isFalse(item.expected.endsWith("…"))
        }
        // Monty Hall also displays its own unclipped scenario question.
        const monty = yield* HtmlScene.make(AppNoDeps, { route: labAt({ demo: "bayes" }) })
        monty
          .loaded("inference", bayesExact)
          .childEmit(ToggleGroup, "bayes-kind", ToggleGroupEvents.Toggled({ value: ["monty"] }))
          .expect(byId("scenario-lead"))
          .toHaveText(scenarioQuestion("bayes", "monty"))
          .keepPending("inference")
        // Sanity-check every topic entry carries all three prose sections without banned internal jargon.
        for (const topic of ["solver", "telemetry", "primary", "evidence", "trace", "model"] as const) {
          const entry = explainEntryFor(topic, { demo: "wordle", engine: "exact", bayesKind: "medical" })
          assert.isAbove(entry.lookingAt.length, 30)
          assert.isAbove(entry.forkscript.length, 30)
          assert.isAbove(entry.tryThis.length, 20)
          const combined = `${entry.title} ${entry.lookingAt} ${entry.forkscript} ${entry.tryThis}`
          assert.notMatch(combined, /effscript|Web Worker|k\.abort|k\.clone|continuation|copy-on-write|SMC|the VM/)
        }
      })
    )
  })

  describe("the way back to the gallery", () => {
    it.effect("loads the gallery on a plain click", () =>
      Effect.gen(function* () {
        const { wordleExact } = yield* BundledRuns
        const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
        s.loaded("inference", wordleExact)
          .expect(byId("demos-link"))
          .toHaveAttributes({ href: "/", "aria-label": "All 10 Demos" })
          .expect(byId("demos-link"))
          .toHaveText("←All 10 DemosDemos")
          // A plain click leaves the app: a full document load of the site's root, not a route of this one.
          .click(byId("demos-link"))
          .expectExact(Router.Load.make({ href: "/" }))
          .resolve(Router.Load, "navigated")
      })
    )

    it("leaves a modified or middle click to the browser, so it opens the gallery in a new tab or window", () => {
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

  it.effect("renders the not-found page, and runs nothing", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt("/nowhere") })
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
      // Both queries are off: neither the run nor its fallback has args to run with.
      assert.deepStrictEqual(
        s.queryInfo.map((query) => query.args),
        [undefined, undefined]
      )
    })
  )

  it.effect("links home under a non-root base path, from any depth", () =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const previous = AppRoute.base()
        AppRoute.setBase("/forkprob/")
        return previous
      }),
      () =>
        Effect.gen(function* () {
          const route = AppRoute.parse("/forkprob/missing/child")
          assert.isTrue(Option.isSome(route) && route.value._tag === "NotFound")
          const s = yield* HtmlScene.make(AppNoDeps, { route: Option.getOrThrow(route) })
          s.expect(byId("home-link")).toHaveAttribute("href", "/forkprob/")
        }),
      (previous) => Effect.sync(() => AppRoute.setBase(previous))
    )
  )
})

// ---------------------------------------------------------------------------
// The Edit Model editor
// ---------------------------------------------------------------------------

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
  Effect.gen(function* () {
    const draft = `${bundledModelSource.bayes}\n// mine`
    const lines = bundledModelSource.bayes.split("\n").length
    const s = yield* HtmlScene.make(LiveModelEditor, editorProps())
    s.expectMount(RestoreDraft({ source: bundledModelSource.bayes }))
      .expectMount(EditorKeys())
      .expect(byId("dirty-badge"))
      .toHaveText("DEFAULT MODEL")
      .expect(byId("reset-model"))
      .toBeDisabled()
      // The opening model is what is running: nothing to run until the draft changes.
      .expect(byId("run-model"))
      .toBeDisabled()
      .expect(Locator.className("editor-num"))
      .toHaveCount(lines)
      // The highlighted copy behind the field: one line per source line, hidden from assistive technology.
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
  Effect.gen(function* () {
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
      .toHaveAttribute("class", /\bbadge-dirty\b.*\bbadge-failed\b/)
      .expect(Locator.text("EDITED · ACTIVE"))
      .toBeAbsent()
      // The same edit, run again: it reads as running until it settles, never active before succeeding.
      .props((props) => ({ ...props, running: true }))
      .expect(byId("dirty-badge"))
      .toHaveText("EDITED · RUNNING")
      .expect(Locator.text("EDITED · ACTIVE"))
      .toBeAbsent()
  })
)

it.effect("the Edit Model plate offers no rerun of a failed draft until it is edited", () =>
  Effect.gen(function* () {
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
      // Running the failed draft as it stands would ask the same question again: the button waits for an edit.
      .expect(byId("run-model"))
      .toBeDisabled()
      .expect(byId("run-model"))
      .toHaveText("Run Model")
      // Cmd/Ctrl+Enter waits too: no event follows, or the next step would refuse an unacknowledged one.
      .mounted(EditorKeys, "run")
      .expect(byId("dirty-badge"))
      .toHaveText("EDITED · FAILED")
      // One keystroke toward a fix, and the draft can run.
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
  Effect.gen(function* () {
    const draft = `${bundledModelSource.bayes}\n// mine`
    const s = yield* HtmlScene.make(LiveModelEditor, editorProps())
    s.expectMount(RestoreDraft({ source: bundledModelSource.bayes }))
      .expectMount(EditorKeys())
      // The opening model is what ran: the shortcut emits nothing, or the next step would refuse an unacknowledged event.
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
  Effect.gen(function* () {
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
      // Editing shifts lines: clear the stale line highlight and mark the banner as belonging to the last run.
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

// ---------------------------------------------------------------------------
// The figures' geometry
// ---------------------------------------------------------------------------

describe("figure geometry", () => {
  it("spreads tied end labels at least 13px apart, inside the plot, each as near its line as it can", () => {
    const ys = spreadLabels([100, 100, 100.5, 40], 13, 30, 224)
    const sorted = [...ys].sort((a, b) => a - b)
    for (let i = 1; i < sorted.length; i++) assert.isAtLeast(sorted[i]! - sorted[i - 1]!, 13 - 1e-9)
    assert.strictEqual(ys[3], 40)
    assert.strictEqual(ys[0], 100)
    // Labels crowded at the bottom are pulled back in, still apart.
    const bottom = spreadLabels([224, 224, 224], 13, 30, 224)
    assert.deepStrictEqual(
      [...bottom].sort((a, b) => a - b),
      [198, 211, 224]
    )
  })

  it("keeps the sonar reading's badge inside the grid, flipped left past column E", () => {
    for (let x = 0; x < 8; x++) {
      for (let y = 0; y < 8; y++) {
        const box = pingNoteBox({ x, y, d: 12.3 }, 1.25)
        assert.isAtLeast(box.x, 34 + 4)
        assert.isAtMost(box.x + box.width, 34 + 400 - 4)
        assert.isAtLeast(box.y, 30 + 4)
        assert.isAtMost(box.y + box.height, 30 + 400 - 4)
        assert.strictEqual(box.left, x >= 5)
        // The leader leaves the ping toward the badge's near edge.
        if (box.left) assert.isBelow(box.anchorX, box.cx)
        else assert.isAbove(box.anchorX, box.cx)
      }
    }
  })

  it("names the inspected node by what it is, and measures each row's clearance", () => {
    const node = (id: number, parent: number, depth: number, kind: "root" | "branch" | "world" | "pruned") => ({
      id,
      parent,
      depth,
      op: depth === 0 ? "model(p, input)" : 'p.flip("sick")',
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
    const nodes = [node(0, -1, 0, "root"), node(1, 0, 1, "branch"), node(2, 0, 1, "world"), node(3, 1, 2, "pruned")]
    assert.strictEqual(nodeHeading(undefined), "READING THE TREE")
    assert.strictEqual(nodeHeading(nodes[0]), "START · EVERY POSSIBILITY")
    assert.strictEqual(nodeHeading(nodes[3]), "ELIMINATED · TEST 1 POSITIVE")
    assert.strictEqual(nodeHeading(nodes[1]), "CHOICE · V1")
    assert.strictEqual(nodeHeading(nodes[2]), "SURVIVING PATH · V2")
    const clearance = rowClearance(layoutTree(nodes).placed)
    assert.strictEqual(clearance.get(0), Infinity)
    assert.isAbove(clearance.get(1)!, 0)
    assert.strictEqual(clearance.get(1), clearance.get(2))
  })

  it("names each row in its own lane, on its rule, left of every node the tree draws", () => {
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
        op: depth === 0 ? "model(p, input)" : `p.categorical("row ${depth}")`,
        label: `v${id}`,
        kind:
          id === 0
            ? ("root" as const)
            : id === 7
              ? ("pruned" as const)
              : depth === 2
                ? ("world" as const)
                : ("branch" as const),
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
    // Every node sits right of the lane, inside the tree's span: no edge between two of them can reach the lane.
    assert.isAtLeast(Math.min(...xs), TREE.from)
    assert.isAtMost(Math.max(...xs), TREE.to)
    assert.isAbove(TREE.from, LANE.to)
    assert.lengthOf(rows, 2)
    for (const row of rows) {
      // On the row's rule: the baseline just below it, the name's body across it.
      assert.isAtLeast(row.labelY, row.y)
      assert.isAtMost(row.labelY - row.y, LABEL_FONT.row / 2)
    }
    // Every name is one unbroken line that ends inside the lane, at every width: never wrapped, never into the tree.
    for (const op of ['p.categorical("answer")', 'p.categorical("Laplace")', 'p.flip("test 1")', 'p.uniformInt("x")']) {
      assert.strictEqual(rowName(op), op)
      assert.isAtMost(LANE.from + rowNameWidth(op, LABEL_FONT.row), LANE.to, op)
    }
    // Wordle's name ends at x = 151, and the first leaf's name (MOIST, centred on x = 196 at its phone size) starts
    // at 170: at least 19 units of clear paper between them.
    const answerEnd = LANE.from + rowNameWidth('p.categorical("answer")', LABEL_FONT.row)
    assert.isAtMost(answerEnd, 151)
    assert.strictEqual(TREE.from + 24, 196)
    assert.isAtLeast(TREE.from + 24 - rowNameWidth("MOIST", LABEL_FONT.leaf) / 2 - answerEnd, 19)
    // An edited call longer than the lane is cut with an ellipsis, still one line.
    const long = rowName('p.categorical("a label far too long for the lane")')
    assert.match(long, /…$/)
    assert.isAtMost(LANE.from + rowNameWidth(long, LABEL_FONT.row), LANE.to)
    // A tree three or more rows deep gets the taller pitch its centred labels and badges need.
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
      /survive every observation; red branches stop the instant an observation/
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
    const pruned = (count: number) => ({
      id: 3,
      parent: 1,
      depth: 2,
      op: 'p.observe("test 1 positive")',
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
    assert.strictEqual(
      nodeNote(pruned(1)),
      "The clue “test 1 positive” contradicts this path, so it stops here. It held 50.0% of the prior probability, and " +
        "now holds none."
    )
    assert.match(
      nodeNote(pruned(3)),
      /^The clue “test 1 positive” contradicts these 3 paths, so they stop here\. Together they held /
    )
    // A zero-weight factor makes its paths impossible rather than contradicting them.
    assert.match(
      nodeNote({ ...pruned(2), op: 'p.factor("gate")', label: "gate" }),
      /^“gate” gives these 2 paths zero probability, so they stop here\./
    )
    const root = {
      ...pruned(0),
      id: 0,
      parent: -1,
      depth: 0,
      op: "model(p, input)",
      label: "root",
      kind: "root" as const,
    }
    assert.match(
      nodeNote({ ...root, survivors: 1, pruned: 3 }),
      /^Every possibility starts here\. 1 path survived all the evidence and 3 paths were ruled out/
    )
    assert.match(
      nodeNote({ ...root, survivors: 7, pruned: 1 }),
      /^Every possibility starts here\. 7 paths survived all the evidence and 1 path was ruled out/
    )
    const branch = {
      ...pruned(0),
      kind: "branch" as const,
      op: 'p.categorical("answer")',
      label: "MOIST",
      postMass: 0.31,
      survivors: 1,
      pruned: 2,
    }
    assert.strictEqual(
      nodeNote(branch),
      'p.categorical("answer") chose MOIST. Prior 50.0% → posterior 31.0%. Below it, 1 path survives and 2 paths are ruled out.'
    )
    const world = { ...branch, kind: "world" as const, value: "MOIST" }
    assert.match(nodeNote(world), /This path survives every clue and ends with MOIST\.$/)
    // No note on any node speaks the engine's language.
    for (const note of [
      defaultNote,
      nodeNote(pruned(1)),
      nodeNote(pruned(3)),
      nodeNote(branch),
      nodeNote(world),
      nodeNote({ ...root, survivors: 1, pruned: 3 }),
    ]) {
      assert.notMatch(note, /k\.abort|continuation|copy-on-write|finally|catch|world|stump/, note)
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
    // The widest label and its share, 11px monospace, fit the gutter after the 10-unit gap.
    assert.isAtMost(10 + `${skills[0]} 12.3%`.length * 11 * 0.62, LABEL_GUTTER)
  })

  it("says the particle filter resampled only when it did, that every copy died when they all did, and what the strip covers", () => {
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
      /Here weights stayed balanced enough that no resampling was needed\./
    )
    assert.notMatch(resamplingNote(smc), /distinct/)
    // Extinction is never "balanced": every copy was ruled out.
    const extinct = { ...smc, resamples: 0, checkpoints: [checkpoint(1), checkpoint(2, true)] }
    assert.match(resamplingNote(extinct), /^48 copies ran side by side, and every copy was ruled out before the end\. /)
    assert.notMatch(resamplingNote(extinct), /balanced/)
    // More checkpoints than the figure draws: the strip says which it covers.
    const long = { ...smc, checkpointCount: 260, checkpoints: Array.from({ length: 64 }, (_, i) => checkpoint(i + 1)) }
    assert.match(resamplingNote(long), / for the first 8 of 260 checkpoints\.$/)
    // No checkpoints, no strip to explain.
    const none = { ...smc, resamples: 0, checkpointCount: 0, checkpoints: [] }
    assert.notMatch(resamplingNote(none), /strip/)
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
    assert.match(convergenceNote(importance), /weights it by how well it fits the evidence/)
    assert.match(convergenceNote({ ...importance, accepted: 41 }), /paths that fail an observation are discarded/)
    for (const note of [convergenceNote(importance), convergenceNote({ ...importance, accepted: 41 })]) {
      assert.notMatch(note, /clue/)
    }
  })

  it("adds the endpoint tick to the convergence axis only where it reads clear of the last power of ten", () => {
    const xOf = (n: number) => 44 + (Math.log(n) / Math.log(600)) * 378
    assert.deepStrictEqual(axisTicks(600, xOf), [1, 10, 100, 600])
    const near = (n: number) => 44 + (Math.log(n) / Math.log(120)) * 378
    assert.isBelow(near(120) - near(100), ENDPOINT_TICK_CLEARANCE)
    assert.deepStrictEqual(axisTicks(120, near), [1, 10, 100])
    assert.deepStrictEqual(
      axisTicks(1000, (n) => n),
      [1, 10, 100, 1000]
    )
  })
})

// ---------------------------------------------------------------------------
// Plays of the whole app
// ---------------------------------------------------------------------------

const play = HtmlPlay.make(App, Router.props(AppRoute))

it.layer(appAt("/"), { buildPerTest: true, timeout: 120_000 })("App as a Play", (it) => {
  it.effect("goes back and forward through solver and plate changes, as the browser's buttons do", () =>
    Effect.gen(function* () {
      const p = yield* play
      const router = yield* Router.Router
      yield* p.expect(byId("telemetry")).toHaveAttribute("data-status", "ready")
      yield* p.click(plateTab("model"))
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "tree" })
      yield* p.click(engineButton("smc"))
      yield* p.expect(readout("engine")).toHaveText(/^256 · /)
      assert.strictEqual(router.location().url, "/?engine=smc&plate=model")
      yield* router.back
      yield* p.expect(engineButton("exact")).toHaveAttribute("aria-pressed", "true")
      yield* p.expect(readout("engine")).toHaveText(/^[\d.]+ ms$/)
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

  it.effect("keeps each demo's draft alive across plates and demos", () =>
    Effect.gen(function* () {
      const p = yield* play
      const draft = `${bundledModelSource.wordle}\n// keep me`
      yield* p.click(plateTab("model"))
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "tree" })
      yield* p.type(byId("model-source"), draft)
      yield* p.expect(byId("dirty-badge")).toHaveText("EDITED · NOT RUN")
      yield* p.click(plateTab("tree"))
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "model" })
      yield* p.expect(byId("model-source")).toBeAbsent()
      yield* p.click(plateTab("model"))
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "tree" })
      yield* p.expect(HtmlLocator.role("textbox", { name: "Model TypeScript source" })).toHaveValue(draft)
      // Another demo has its own editor, on its own bundled model.
      yield* p.click(demoTab("bayes"))
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "wordle" })
      yield* p
        .expect(HtmlLocator.role("textbox", { name: "Model TypeScript source" }))
        .toHaveValue(bundledModelSource.bayes)
      yield* p.expect(byId("dirty-badge")).toHaveText("DEFAULT MODEL")
      yield* p.click(demoTab("wordle"))
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "bayes" })
      yield* p.expect(HtmlLocator.role("textbox", { name: "Model TypeScript source" })).toHaveValue(draft)
      yield* p.expect(byId("dirty-badge")).toHaveText("EDITED · NOT RUN")
    })
  )
})
