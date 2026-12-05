import { Router } from "@effect/ui"
import { Dialog, Tabs, ToggleGroup } from "@effect/ui-kit"
import { HtmlPlay } from "@effect/ui/html/testing"
import { Locator, Story, TestHost } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"

// @vitest-environment happy-dom
/**
 * The page's `update`, message by message, with the `Inference` query's results given by the test: what each control
 * changes, which run it asks for, what the URL records, and what Back restores. Then a whole session as a Play, whose
 * log is the same wherever the renders fall and replays to the same Models in every instance it mounted.
 */
import { LiveModelEditor } from "#components/LiveModelEditor"
import {
  GRID,
  initialBayes,
  initialSonar,
  initialTrueSkill,
  MAX_MATCHES,
  MAX_PINGS,
  MAX_STEPS,
  pingAt,
  stepPingCell,
} from "#domain/Demos"
import { InferenceFailed } from "#domain/Engine"
import { feedback, MarkSchema, nextMark, openingClues } from "#domain/Wordle"

import {
  App,
  AppNoDeps,
  demosHref,
  fallbackOf,
  MAX_CLUES,
  readerMessage,
  requestOf,
  searchOf,
  shownOf,
  shownSourceOf,
  statusOf,
} from "../src/App.ts"
import { AppMessage, BayesSlider } from "../src/AppMessage.ts"
import { AppRoute } from "../src/routes.ts"
import { bundledModelSource, ProbEngine } from "../src/services/ProbEngine.ts"
import { AgentBridge } from "../src/webmcp/agent-bridge.ts"
import { appAt, BundledRuns, infer, labAt, LeavePanel, requestFor, restoredModel } from "./fixtures.ts"

type LabRoute = Extract<AppRoute, { readonly _tag: "Lab" }>

/** The lab's route at `search`. */
const labRoute = (search: Record<string, string> = {}): LabRoute => {
  const route = labAt(search)
  if (route._tag !== "Lab") throw new Error(`Not the lab: ${JSON.stringify(search)}`)
  return route
}

/** What the page issues for a masthead or plate change: the search patched as a new history entry, so Back undoes it. */
const pushSearch = (route: LabRoute, patch: Partial<LabRoute["search"]>) =>
  Router.patchSearch(AppRoute, route, patch, { history: "push" })

/** What the page shows for the demo its route is on. */
const shownIn = (s: Story.Steps<typeof AppNoDeps>) => shownOf(s.queries, searchOf(s.model.route).demo)

/**
 * Sends a message to a page whose run the test answers later: a message that asks for a run the page hasn't had
 * starts it, kept pending until the test loads it. One it has had is in the query's cache already.
 */
const act = (s: Story.Steps<typeof AppNoDeps>, message: AppMessage) => {
  const before = JSON.stringify(requestOf(s.model) ?? null)
  s.send(message)
  const changed = JSON.stringify(requestOf(s.model) ?? null) !== before
  if (changed && shownIn(s).waiting) s.keepPending("inference")
  return s
}

it.layer(Layer.mergeAll(BundledRuns.layer, ProbEngine.layerInline), { timeout: 120_000 })("App story", (it) => {
  /** The page at `search`, with the run its route asks for loaded. */
  const start = (search: Record<string, string> = {}) =>
    Effect.gen(function* () {
      const runs = yield* BundledRuns
      const s = yield* Story.make(AppNoDeps, { route: labAt(search) })
      return { s, runs }
    })

  /**
   * Settles the fallback query, the run of the demo's last good source the page holds while it asks for another
   * source, computed on the in-process engine, unless the query already holds it.
   */
  const settleFallback = (s: Story.Steps<typeof AppNoDeps>) =>
    Effect.gen(function* () {
      const request = fallbackOf(s.model)
      if (request === undefined) return
      const fallback = s.queries.fallback
      if (AsyncResult.isSuccess(fallback) && !fallback.waiting) return
      s.loaded("fallback", yield* infer(request))
    })

  /** Loads the run the page waits for, computed on the in-process engine. */
  const loadCurrent = (s: Story.Steps<typeof AppNoDeps>) =>
    Effect.gen(function* () {
      const request = requestOf(s.model)
      assert.isDefined(request)
      assert.isTrue(shownIn(s).waiting, "the page is waiting for a run")
      if (request !== undefined) s.loaded("inference", yield* infer(request))
    })

  describe("the run", () => {
    it.effect("asks for the bundled Wordle model under exact enumeration, and shows it once it lands", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start()
        assert.deepStrictEqual(requestOf(s.model), requestFor("wordle", "exact"))
        assert.deepStrictEqual(shownIn(s), { run: null, failure: null, waiting: true })
        s.loaded("inference", runs.wordleExact)
        assert.deepStrictEqual(shownIn(s), { run: runs.wordleExact, failure: null, waiting: false })
      })
    )

    it.effect("shows a failed run's message and line", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start({ plate: "model" })
        s.loaded("inference", runs.wordleExact)
        const source = "export function model(p, input) {\n  return p.nope()\n}"
        s.send(AppMessage.RequestedRunEditor({ source }))
        assert.strictEqual(requestOf(s.model)?.source, source)
        yield* settleFallback(s)
        s.loadFailed(
          "inference",
          new InferenceFailed({ message: "ExecutionFailure: TypeError: p.nope is not a function", line: 2 })
        )
        const shown = shownIn(s)
        // The VM's failure tag never reaches the reader.
        assert.deepStrictEqual(shown.failure, { message: "TypeError: p.nope is not a function", line: 2 })
        assert.isFalse(shown.waiting)
        // The telemetry says so: a failed run never reads as ready.
        assert.strictEqual(statusOf(shown), "failed")
      })
    )

    it.effect("shows a particle's error without the SMC driver's k.abort() cleanup note", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start({ plate: "model", engine: "smc" })
        s.loaded("inference", runs.wordleSmc)
        const source = 'export function model(p, input) {\n  p.observe(true)\n  throw new Error("particle failed")\n}'
        s.send(AppMessage.RequestedRunEditor({ source }))
        yield* settleFallback(s)
        const raw =
          "ExecutionFailure: Error: particle failed [SMC aborted 255 parked sibling particles with k.abort(); " +
          "255 finally blocks ran]"
        s.loadFailed("inference", new InferenceFailed({ message: raw, line: 3 }))
        assert.deepStrictEqual(shownIn(s).failure, { message: "Error: particle failed", line: 3 })
        // Every shape the note has taken reads as the model's own error, and an ordinary message is left alone.
        assert.strictEqual(
          readerMessage("Error: boom (SMC aborted 1 parked sibling particle with k.abort())."),
          "Error: boom"
        )
        assert.strictEqual(
          readerMessage(
            "ExecutionFailure: Error: boom [SMC aborted 3 parked sibling particles with k.abort(); 3 finally " +
              "blocks ran; 1 of those aborts threw from a finally block and was suppressed]"
          ),
          "Error: boom"
        )
        assert.strictEqual(readerMessage("TypeError: p.nope is not a function"), "TypeError: p.nope is not a function")
        assert.notInclude(readerMessage("Error: x k.abort()"), "k.abort")
      })
    )

    it.effect("never draws one demo's posterior under another while the new demo's run is pending", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start()
        s.loaded("inference", runs.wordleExact)
          .send(AppMessage.SelectedDemoTab({ value: "bayes" }))
          .expectExact(pushSearch(labRoute(), { demo: "bayes" }))
          .resolve(Router.PatchSearch, "navigated")
          .send(AppMessage.ChangedRoute({ route: labAt({ demo: "bayes" }) }))
        s.keepPending("inference")
        // The query still holds Wordle's run as its previous result, but the Bayes page treats it as loading.
        assert.deepStrictEqual(shownIn(s), { run: null, failure: null, waiting: true })
        assert.strictEqual(shownOf(s.queries, "wordle").run, runs.wordleExact)
        s.loaded("inference", runs.bayesExact)
        assert.strictEqual(shownIn(s).run, runs.bayesExact)
        assert.strictEqual(statusOf(shownIn(s)), "ready")
      })
    )
  })

  describe("the masthead", () => {
    it.effect(
      "leaves for the gallery of all ten demos with a document load of the site's root, changing nothing here",
      () =>
        Effect.gen(function* () {
          const { runs, s } = yield* start({ demo: "bayes", engine: "smc" })
          s.loaded("inference", runs.bayesExact)
          const before = s.model
          s.send(AppMessage.ClickedDemosLink())
            .expectExact(Router.Load.make({ href: demosHref }))
            .resolve(Router.Load, "navigated")
          assert.strictEqual(demosHref, "/")
          assert.deepStrictEqual(s.model, before)
        })
    )

    it.effect(
      "records the demo in the URL as a new history entry, and runs it once the Router hands the route back",
      () =>
        Effect.gen(function* () {
          const { runs, s } = yield* start()
          s.loaded("inference", runs.wordleExact)
            .send(AppMessage.SelectedDemoTab({ value: "wordle" }))
            .expectNone()
            .send(AppMessage.SelectedDemoTab({ value: "sonar" }))
            .expectExact(pushSearch(labRoute(), { demo: "sonar" }))
            .resolve(Router.PatchSearch, "navigated")
            .send(AppMessage.ChangedRoute({ route: labAt({ demo: "sonar" }) }))
          assert.deepStrictEqual(requestOf(s.model), requestFor("sonar", "exact"))
          s.loaded("inference", runs.sonarExact)
          assert.strictEqual(shownIn(s).run, runs.sonarExact)
        })
    )

    it.effect("switches the effect handler, and keeps it when the toggle is pressed off", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start()
        s.loaded("inference", runs.wordleExact)
          .send(AppMessage.ClickedTreeNode({ id: 2 }))
          // A ToggleGroup pressed off reports no value: one handler always runs.
          .send(AppMessage.ToggledEngineSwitch({ value: [] }))
          .expectNone()
          .send(AppMessage.ToggledEngineSwitch({ value: ["smc"] }))
          .expectExact(pushSearch(labRoute(), { engine: "smc" }))
          .resolve(Router.PatchSearch, "navigated")
        // A new run has a new tree: nothing in it is inspected.
        assert.isNull(s.model.inspected)
        s.send(AppMessage.ChangedRoute({ route: labAt({ engine: "smc" }) })).loaded("inference", runs.wordleSmc)
        assert.strictEqual(shownIn(s).run?.report.mode, "smc")
      })
    )

    it.effect("records the companion plate without running anything again", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start()
        s.loaded("inference", runs.wordleExact)
          .send(AppMessage.SelectedPlateTab({ value: "nowhere" }))
          .expectNone()
          .send(AppMessage.SelectedPlateTab({ value: "peek" }))
          .expectExact(pushSearch(labRoute(), { plate: "peek" }))
          .resolve(Router.PatchSearch, "navigated")
          .send(AppMessage.ChangedRoute({ route: labAt({ plate: "peek" }) }))
        // The same request: the query keeps its result.
        assert.strictEqual(shownIn(s).run, runs.wordleExact)
        assert.isFalse(shownIn(s).waiting)
      })
    )

    it.effect("keeps the inspected node across a plate change, and drops it when Back changes the demo", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start()
        s.loaded("inference", runs.wordleExact).send(AppMessage.ClickedTreeNode({ id: 3 }))
        assert.strictEqual(s.model.inspected, 3)
        s.send(AppMessage.ChangedRoute({ route: labAt({ plate: "peek" }) }))
        assert.strictEqual(s.model.inspected, 3)
        s.send(AppMessage.ClickedTreeNode({ id: 3 }))
        assert.isNull(s.model.inspected)
        s.send(AppMessage.ClickedTreeNode({ id: 4 }))
          .send(AppMessage.ChangedRoute({ route: labAt({ demo: "bayes" }) }))
          .loaded("inference", runs.bayesExact)
        assert.isNull(s.model.inspected)
      })
    )
  })

  describe("01 Wordle", () => {
    it.effect("adds a typed guess as a clue row scored against the hidden answer, and runs the new clues", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start()
        s.loaded("inference", runs.wordleExact)
        act(s, AppMessage.UpdatedGuess({ text: "jo1u!st-x" }))
        assert.strictEqual(s.model.guess, "JOUST")
        act(s, AppMessage.SubmittedGuess())
        assert.strictEqual(s.model.guess, "")
        assert.deepStrictEqual(s.model.states.wordle.clues.at(-1), {
          guess: "JOUST",
          marks: feedback("JOUST", "MOIST"),
        })
        yield* loadCurrent(s)
        // JOUST scores FOIST exactly as it scores MOIST: two answers are left.
        assert.sameMembers(shownIn(s).run?.report.posterior.map((entry) => entry.value) ?? [], ["MOIST", "FOIST"])
      })
    )

    it.effect("ignores a guess that isn't five letters, and stops at six clue rows", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start()
        s.loaded("inference", runs.wordleExact)
        act(s, AppMessage.UpdatedGuess({ text: "MOI" }))
        act(s, AppMessage.SubmittedGuess())
        assert.deepStrictEqual(s.model.states.wordle.clues, openingClues)
        // A clicked word is checked too: a malformed one never becomes a clue row.
        for (const word of ["", "MOI", "MOISTY", "MO1ST", "<b>X"]) act(s, AppMessage.ClickedGuessWord({ word }))
        assert.deepStrictEqual(s.model.states.wordle.clues, openingClues)
        act(s, AppMessage.ClickedGuessWord({ word: " posit " }))
        assert.strictEqual(s.model.states.wordle.clues.at(-1)?.guess, "POSIT")
        for (const word of ["JOIST", "FOIST", "JOUST", "TOMBS"]) act(s, AppMessage.ClickedGuessWord({ word }))
        assert.lengthOf(s.model.states.wordle.clues, MAX_CLUES)
        assert.strictEqual(s.model.states.wordle.clues.at(-1)?.guess, "JOUST")
        yield* loadCurrent(s)
      })
    )

    it.effect("clears and resets the clues", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start()
        s.loaded("inference", runs.wordleExact)
        act(s, AppMessage.ClickedClearClues())
        assert.deepStrictEqual(s.model.states.wordle.clues, [])
        act(s, AppMessage.ClickedResetClues())
        assert.deepStrictEqual(s.model.states.wordle.clues, openingClues)
        assert.deepStrictEqual(requestOf(s.model), requestFor("wordle", "exact"))
        // A run the page has had comes from the query's cache.
        assert.deepStrictEqual(shownIn(s), { run: runs.wordleExact, failure: null, waiting: false })
      })
    )

    it.effect(
      "re-scores existing and new clues against a chosen secret word, handles duplicates, and narrows to 100% solved",
      () =>
        Effect.gen(function* () {
          const { runs, s } = yield* start()
          s.loaded("inference", runs.wordleExact)
          assert.strictEqual(s.model.wordleSecret, "MOIST")
          // Pick a secret word with duplicate letters: BOOST immediately re-scores CRANE and SLOTH.
          act(s, AppMessage.SelectedSecretWord({ word: "BOOST" }))
          assert.strictEqual(s.model.wordleSecret, "BOOST")
          assert.deepStrictEqual(
            s.model.states.wordle.clues.map((clue) => clue.marks),
            [feedback("CRANE", "BOOST"), feedback("SLOTH", "BOOST")]
          )
          yield* loadCurrent(s)
          assert.include(shownIn(s).run?.report.posterior.map((entry) => entry.value) ?? [], "BOOST")
          // Adding a guess with duplicate O's (TOOTH vs BOOST) auto-scores with exact Wordle duplicate rules.
          act(s, AppMessage.ClickedGuessWord({ word: "TOOTH" }))
          assert.deepStrictEqual(s.model.states.wordle.clues.at(-1), {
            guess: "TOOTH",
            marks: feedback("TOOTH", "BOOST"),
          })
          // Guessing the secret word produces five exact tiles and narrows the exact posterior to 100%.
          act(s, AppMessage.ClickedGuessWord({ word: "BOOST" }))
          assert.deepStrictEqual(s.model.states.wordle.clues.at(-1), {
            guess: "BOOST",
            marks: ["exact", "exact", "exact", "exact", "exact"],
          })
          yield* loadCurrent(s)
          assert.deepStrictEqual(shownIn(s).run?.report.posterior, [{ key: '"BOOST"', value: "BOOST", prob: 1 }])
        })
    )

    it.effect(
      "switches to manual colors on tile click, scores manual guesses as absent, and supports Random + Hide/Reveal",
      () =>
        Effect.gen(function* () {
          const { runs, s } = yield* start()
          s.loaded("inference", runs.wordleExact)
          // Hide & Random keeps the word masked while dealing a fresh secret word.
          act(s, AppMessage.ToggledSecretVisibility())
          assert.isTrue(s.model.wordleSecretHidden)
          assert.strictEqual(shownIn(s).run, runs.wordleExact)
          act(s, AppMessage.ClickedRandomSecretWord())
          assert.isNotNull(s.model.wordleSecret)
          assert.notStrictEqual(s.model.wordleSecret, "MOIST")
          assert.isTrue(s.model.wordleSecretHidden)
          const randomWord = s.model.wordleSecret!
          assert.deepStrictEqual(
            s.model.states.wordle.clues.map((clue) => clue.marks),
            [feedback("CRANE", randomWord), feedback("SLOTH", randomWord)]
          )
          // Clear keeps the chosen secret word so the reader can solve it from scratch.
          act(s, AppMessage.ClickedClearClues())
          assert.deepStrictEqual(s.model.states.wordle.clues, [])
          assert.strictEqual(s.model.wordleSecret, randomWord)
          // Reset restores the opening clues and default visible secret word.
          act(s, AppMessage.ClickedResetClues())
          assert.strictEqual(s.model.wordleSecret, "MOIST")
          assert.isFalse(s.model.wordleSecretHidden)
          // Clicking a tile switches cleanly into Manual colors and unmasks.
          act(s, AppMessage.ClickedTile({ row: 0, col: 0 }))
          assert.isNull(s.model.wordleSecret)
          assert.isTrue(s.model.wordleManualNote)
          // In Manual colors, newly added guesses start neutral gray (all absent) for manual cycling.
          act(s, AppMessage.ClickedGuessWord({ word: "JOUST" }))
          assert.deepStrictEqual(s.model.states.wordle.clues.at(-1), {
            guess: "JOUST",
            marks: ["absent", "absent", "absent", "absent", "absent"],
          })
          // Choosing Manual explicitly from the dropdown clears the secret without disturbing clues.
          act(s, AppMessage.SelectedSecretWord({ word: "FOIST" }))
          assert.strictEqual(s.model.wordleSecret, "FOIST")
          assert.isFalse(s.model.wordleManualNote)
          act(s, AppMessage.SelectedSecretWord({ word: "" }))
          assert.isNull(s.model.wordleSecret)
        })
    )
  })

  it.prop(
    "cycles a clue tile absent, present, exact, once per click, and touches no other tile",
    {
      taps: Schema.Array(
        Schema.Struct({
          row: Schema.Literals([0, 1]),
          col: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 })),
        })
      ),
    },
    ({ taps }) => {
      const s = Story.start(AppNoDeps, { route: labAt() }).keepPending("inference")
      for (const tap of taps) act(s, AppMessage.ClickedTile(tap))
      openingClues.forEach((clue, row) =>
        clue.marks.forEach((mark, col) => {
          const times = taps.filter((tap) => tap.row === row && tap.col === col).length
          let expected = mark
          for (let i = 0; i < times; i++) expected = nextMark(expected)
          assert.strictEqual(s.model.states.wordle.clues[row]?.marks[col], expected)
          assert.isTrue(Schema.is(MarkSchema)(expected))
        })
      )
      assert.deepStrictEqual(requestOf(s.model)?.input, { _tag: "wordle", state: s.model.states.wordle })
    }
  )

  describe("02 Sonar", () => {
    it.effect(
      "pings a clicked cell at the current time step, ignores cells off the grid, and stops at nine pings",
      () =>
        Effect.gen(function* () {
          const { runs, s } = yield* start({ demo: "sonar" })
          s.loaded("inference", runs.sonarExact)
          act(s, AppMessage.ClickedCell({ x: GRID, y: 0 }))
          assert.deepStrictEqual(s.model.states.sonar, initialSonar)
          act(s, AppMessage.ClickedCell({ x: 3, y: 6 }))
          assert.deepStrictEqual(s.model.states.sonar.pings.at(-1), pingAt(initialSonar, 3, 6))
          for (let i = 0; i < 12; i++) act(s, AppMessage.ClickedCell({ x: i % GRID, y: 2 }))
          assert.lengthOf(s.model.states.sonar.pings, MAX_PINGS)
          yield* loadCurrent(s)
        })
    )

    it.effect("moves the submarine a step and pings where it moved, at most three times", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start({ demo: "sonar" })
        s.loaded("inference", runs.sonarExact)
        act(s, AppMessage.ClickedStepSubmarine())
        const moved = { ...initialSonar, steps: initialSonar.steps + 1 }
        const [x, y] = stepPingCell(moved)
        assert.strictEqual(s.model.states.sonar.steps, 2)
        assert.deepStrictEqual(s.model.states.sonar.pings.at(-1), pingAt(moved, x, y))
        for (let i = 0; i < 5; i++) act(s, AppMessage.ClickedStepSubmarine())
        assert.strictEqual(s.model.states.sonar.steps, MAX_STEPS)
        yield* loadCurrent(s)
        assert.strictEqual(shownIn(s).run?.report.mode, "exact")
      })
    )

    it.effect("clamps the noise slider, ignores what isn't a number, and reveals the submarine without a run", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start({ demo: "sonar" })
        s.loaded("inference", runs.sonarExact)
        act(s, AppMessage.ToggledRevealSub({ checked: true }))
        assert.isTrue(s.model.reveal)
        assert.strictEqual(shownIn(s).run, runs.sonarExact)
        act(s, AppMessage.MovedNoiseSlider({ value: "abc" }))
        assert.strictEqual(s.model.states.sonar.sigma, initialSonar.sigma)
        act(s, AppMessage.MovedNoiseSlider({ value: "9" }))
        assert.strictEqual(s.model.states.sonar.sigma, 1.6)
        act(s, AppMessage.ClickedClearPings())
        assert.deepStrictEqual(s.model.states.sonar.pings, [])
        assert.strictEqual(s.model.states.sonar.steps, 0)
        yield* loadCurrent(s)
      })
    )
  })

  describe("03 Bayes & Monty Hall", () => {
    it.effect("switches to Monty Hall, and keeps the pick on a door that exists", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start({ demo: "bayes" })
        s.loaded("inference", runs.bayesExact)
        act(s, AppMessage.ToggledBayesKind({ value: ["monty"] }))
        act(s, AppMessage.ToggledDoors({ value: ["4"] }))
        act(s, AppMessage.ToggledPick({ value: ["3"] }))
        assert.strictEqual(s.model.states.bayes.pick, 3)
        act(s, AppMessage.ToggledDoors({ value: ["3"] }))
        assert.strictEqual(s.model.states.bayes.pick, 2)
        // Nothing pressed, or a door that isn't there, changes nothing.
        act(s, AppMessage.ToggledPick({ value: [] }))
        act(s, AppMessage.ToggledPick({ value: ["5"] }))
        assert.strictEqual(s.model.states.bayes.pick, 2)
        act(s, AppMessage.ToggledPositives({ value: ["3"] }))
        assert.strictEqual(s.model.states.bayes.positives, initialBayes.positives)
        yield* loadCurrent(s)
        // Three doors, one opened: two left with mass, and the opened one with none.
        const posterior = shownIn(s).run?.report.posterior ?? []
        assert.strictEqual(posterior.filter((entry) => entry.prob > 0).length, 2)
      })
    )
  })

  it.prop(
    "keeps every Bayes slider inside its range, whatever it reports",
    // A range input reports a number as text; anything else stands for a value that isn't one.
    { field: BayesSlider, number: Schema.Finite, text: Schema.String, numeric: Schema.Boolean },
    ({ field, number, numeric, text }) => {
      const value = numeric ? String(number) : text
      const s = Story.start(AppNoDeps, { route: labAt({ demo: "bayes" }) }).keepPending("inference")
      act(s, AppMessage.MovedBayesSlider({ field, value }))
      const limits = {
        prevalence: [0.001, 0.2],
        sensitivity: [0.5, 0.999],
        falsePositive: [0.005, 0.2],
        hostBias: [0, 1],
      } as const
      const [min, max] = limits[field]
      const moved = s.model.states.bayes[field]
      assert.isTrue(moved >= min && moved <= max, `${field} ${moved}`)
      const parsed = Number(value)
      if (value.trim() === "" || !Number.isFinite(parsed)) assert.strictEqual(moved, initialBayes[field])
      else assert.strictEqual(moved, Math.min(max, Math.max(min, parsed)))
    }
  )

  describe("04 TrueSkill", () => {
    it.effect("flips a result, toggles its margin, adds matches up to seven, and resets", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start({ demo: "trueskill" })
        const first = initialTrueSkill.matches[0]!
        s.loaded("inference", runs.trueskillExact)
        act(s, AppMessage.ClickedFlipWinner({ index: 0 }))
        assert.deepStrictEqual(s.model.states.trueskill.matches[0], {
          ...first,
          winner: first.loser,
          loser: first.winner,
        })
        act(s, AppMessage.ClickedMargin({ index: 0 }))
        assert.strictEqual(s.model.states.trueskill.matches[0]?.decisive, !first.decisive)
        for (let i = 0; i < 10; i++) act(s, AppMessage.ClickedAddMatch())
        assert.lengthOf(s.model.states.trueskill.matches, MAX_MATCHES)
        act(s, AppMessage.ClickedResetMatches())
        assert.deepStrictEqual(s.model.states.trueskill, initialTrueSkill)
        assert.deepStrictEqual(requestOf(s.model), requestFor("trueskill", "exact"))
        assert.strictEqual(shownIn(s).run, runs.trueskillExact)
      })
    )
  })

  describe("Edit Model", () => {
    it.effect("runs the user's draft as the demo's source, and the bundled model again on Reset", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start({ plate: "model" })
        s.loaded("inference", runs.wordleExact)
        const source = bundledModelSource.wordle.replace('"answer"', '"the answer"')
        act(s, AppMessage.RequestedRunEditor({ source }))
        assert.strictEqual(s.model.edits.wordle, source)
        assert.strictEqual(requestOf(s.model)?.source, source)
        yield* settleFallback(s)
        yield* loadCurrent(s)
        assert.isTrue(shownIn(s).run?.edited)
        // Another demo still runs its bundled model.
        act(s, AppMessage.ChangedRoute({ route: labAt({ plate: "model", demo: "bayes" }) }))
        assert.isNull(requestOf(s.model)?.source)
        s.loaded("inference", runs.bayesExact)
        act(s, AppMessage.ChangedRoute({ route: labAt({ plate: "model" }) }))
        // Back on Wordle: the edit is the source again.
        assert.strictEqual(requestOf(s.model)?.source, source)
        if (shownIn(s).waiting) yield* loadCurrent(s)
        assert.isTrue(shownIn(s).run?.edited)
        act(s, AppMessage.RequestedResetEditor())
        assert.isNull(s.model.edits.wordle)
        assert.deepStrictEqual(requestOf(s.model), requestFor("wordle", "exact"))
        if (shownIn(s).waiting) s.loaded("inference", runs.wordleExact)
        assert.strictEqual(shownIn(s).run, runs.wordleExact)
      })
    )

    it.effect("shows the code that produced the figures: a failed edit never takes the last good run's place", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start({ plate: "model" })
        s.loaded("inference", runs.wordleExact)
        assert.strictEqual(shownSourceOf(s.model, shownIn(s), "wordle"), bundledModelSource.wordle)
        const good = bundledModelSource.wordle.replace('"answer"', '"the answer"')
        act(s, AppMessage.RequestedRunEditor({ source: good }))
        yield* settleFallback(s)
        yield* loadCurrent(s)
        // The run carries the code it ran.
        assert.strictEqual(shownIn(s).run?.source, good)
        assert.strictEqual(shownSourceOf(s.model, shownIn(s), "wordle"), good)
        const broken = "export function model(p, input) {\n  return p.nope()\n}"
        s.send(AppMessage.RequestedRunEditor({ source: broken }))
        // The page remembers the edit that last ran, and holds its run while it asks for the new one.
        assert.strictEqual(s.model.lastGood.wordle, good)
        assert.strictEqual(fallbackOf(s.model)?.source, good)
        yield* settleFallback(s)
        s.loadFailed(
          "inference",
          new InferenceFailed({ message: "ExecutionFailure: TypeError: p.nope is not a function", line: 2 })
        )
        assert.strictEqual(s.model.edits.wordle, broken)
        assert.isNotNull(shownIn(s).failure)
        // The rejected edit is what the page asked for, never what it shows: the figures keep the last good run.
        assert.strictEqual(shownIn(s).run?.source, good)
        assert.strictEqual(shownSourceOf(s.model, shownIn(s), "wordle"), good)
        // Reset makes the bundled model the good one again, with no fallback.
        act(s, AppMessage.RequestedResetEditor())
        assert.isUndefined(fallbackOf(s.model))
        if (shownIn(s).waiting) s.loaded("inference", runs.wordleExact)
      })
    )

    it.effect("treats running the bundled text as running the bundled model", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start({ plate: "model" })
        s.loaded("inference", runs.wordleExact)
        act(s, AppMessage.RequestedRunEditor({ source: bundledModelSource.wordle }))
        assert.isNull(s.model.edits.wordle)
        assert.strictEqual(shownIn(s).run, runs.wordleExact)
      })
    )
  })

  describe("restore", () => {
    it.effect("keeps the user's work and drops what was open or half-typed", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start({ plate: "peek" })
        s.loaded("inference", runs.wordleExact)
        act(s, AppMessage.ClickedTile({ row: 0, col: 0 }))
        act(s, AppMessage.UpdatedGuess({ text: "POS" }))
        act(s, AppMessage.ClickedTreeNode({ id: 1 }))
        act(s, AppMessage.RequestedOpenEngineDialog())
        yield* loadCurrent(s)
        const model = s.model
        assert.isTrue(model.engineOpen)
        assert.deepStrictEqual(restoredModel(model, { route: model.route }), {
          ...model,
          guess: "",
          inspected: null,
          engineOpen: false,
        })
      })
    )
  })
})

// ---------------------------------------------------------------------------
// The log: the same session wherever the renders fall, and each instance replays from it
// ---------------------------------------------------------------------------

const byId = (id: string) => Locator.attr("id", id)
const engineButton = (engine: string) => Locator.inside(byId("engine"), Locator.attr("data-engine", engine))
const demoTab = (demo: string) => Locator.inside(Locator.className("demo-tabs"), Locator.attr("data-demo", demo))
const plateTab = (plate: string) => Locator.inside(Locator.className("plate-tabs"), Locator.attr("data-plate", plate))

/** A session: a solver switch, a draft in Edit Model, a trip to another demo and back, and Back. */
const session = (flush: TestHost.Flush) =>
  Effect.gen(function* () {
    const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
    yield* p.expect(byId("telemetry")).toHaveAttribute("data-status", "ready")
    yield* p.click(engineButton("smc"))
    yield* p.expect(Locator.attr("data-readout", "engine")).toHaveText(/^PARTICLES256 · /)
    yield* p.click(plateTab("model"))
    yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "tree" })
    yield* p.type(byId("model-source"), `${bundledModelSource.wordle}\n// a note`)
    yield* p.expect(byId("dirty-badge")).toHaveText("EDITED · NOT RUN")
    yield* p.click(demoTab("sonar"))
    yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "wordle" })
    yield* p.expect(byId("dirty-badge")).toHaveText("DEFAULT MODEL")
    const router = yield* Router.Router
    yield* router.back
    yield* p.expect(byId("dirty-badge")).toHaveText("EDITED · NOT RUN")
    const log = p.root.log()
    // Entry numbers follow the order entries were logged in, which a render that ran earlier or later changes.
    return { log, timeline: TestHost.formatTimeline(log).replace(/#\d+/g, "#") }
  }).pipe(Effect.scoped, Effect.provide(appAt("/", { flush })))

it.effect(
  "logs the same timeline wherever the render runs",
  () =>
    Effect.gen(function* () {
      const { timeline } = yield* session("queued")
      assert.match(timeline, /\(dom click\)/)
      for (const flush of ["first", "last", { seed: 1 }, { seed: 2 }] as const) {
        assert.strictEqual((yield* session(flush)).timeline, timeline, JSON.stringify(flush))
      }
    }),
  { timeout: 120_000 }
)

it.effect(
  "replays every instance's messages from the log to the same Models, Commands and events",
  () =>
    Effect.gen(function* () {
      const { log } = yield* session("last")
      const mounted = log.filter((entry) => entry._tag === "Mounted")
      const pathsOf = (component: unknown) =>
        mounted.filter((entry) => entry.component === component).map((entry) => entry.path)
      const replays = [
        ...pathsOf(App).map((path) => Story.fromLog(App, log, { path })),
        ...pathsOf(LiveModelEditor).map((path) => Story.fromLog(LiveModelEditor, log, { path })),
        ...pathsOf(Tabs).map((path) => Story.fromLog(Tabs, log, { path })),
        ...pathsOf(ToggleGroup).map((path) => Story.fromLog(ToggleGroup, log, { path })),
        ...pathsOf(Dialog).map((path) => Story.fromLog(Dialog, log, { path })),
        ...pathsOf(AgentBridge).map((path) => Story.fromLog(AgentBridge, log, { path })),
      ]
      // Every instance the session mounted is one of these.
      assert.sameMembers(
        replays.map((replay) => replay.path),
        mounted.map((entry) => entry.path)
      )
      assert.include(
        replays.map((replay) => replay.path),
        "/App"
      )
      assert.include(
        replays.map((replay) => replay.path),
        "/App/AgentBridge[webmcp]"
      )
      assert.isAbove(pathsOf(LiveModelEditor).length, 0)
      assert.isAbove(pathsOf(Tabs).length, 1)
      for (const replay of replays) assert.isUndefined(replay.divergence, replay.path)
    }),
  { timeout: 120_000 }
)
