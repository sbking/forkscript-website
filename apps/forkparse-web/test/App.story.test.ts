import { Router } from "@effect/ui"
import { Dialog, Tabs, ToggleGroup } from "@effect/ui-kit"
import { HtmlPlay } from "@effect/ui/html/testing"
import { Locator, Story } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer } from "effect"

// @vitest-environment happy-dom
/**
 * The page's `update`, message by message, with the `Parses` query's results given by the test: what each control
 * changes, which run it asks for, what the URL records, and what Back restores. Then a whole session as a Play, whose
 * log replays to the same Models in every instance it mounted.
 */
import { LiveGrammarEditor } from "#components/LiveGrammarEditor"
import { ParseFailed } from "#domain/Parse"
import {
  grammarVariants,
  initialStates,
  requestOf as specimenRequest,
  subjectOf,
  telescopeLexicon,
  telescopeSentence,
} from "#domain/Specimens"

import {
  App,
  AppNoDeps,
  AutoStep,
  draftsOf,
  hasPhrase,
  parseCountOf,
  presetOf,
  requestOf,
  searchOf,
  shownOf,
  statusOf,
  tabOf,
  withoutPhrase,
} from "../src/App.ts"
import { AppMessage } from "../src/AppMessage.ts"
import { AppRoute } from "../src/routes.ts"
import { ParseEngine } from "../src/services/ParseEngine.ts"
import { appAt, atlasAt, BundledRuns, LeavePanel, parse, redosWith, restoredModel, telescopeWith } from "./fixtures.ts"

type AtlasRoute = Extract<AppRoute, { readonly _tag: "Atlas" }>

/** The atlas's route at `search`. */
const atlasRoute = (search: Record<string, string> = {}): AtlasRoute => {
  const route = atlasAt(search)
  if (route._tag !== "Atlas") throw new Error(`Not the atlas: ${JSON.stringify(search)}`)
  return route
}

/** What the page issues for a masthead or plate change: the search patched as a new history entry, so Back undoes it. */
const pushSearch = (route: AtlasRoute, patch: Partial<AtlasRoute["search"]>) =>
  Router.patchSearch(AppRoute, route, patch, { history: "push" })

/** What the page shows for the specimen its route is on. */
const shownIn = (s: Story.Steps<typeof AppNoDeps>) => shownOf(s.queries, searchOf(s.model.route).specimen)

/**
 * Sends a message to a page whose run the test answers later: a message that asks for a run the page hasn't had
 * starts it, kept pending until the test loads it. One it has had is in the query's cache already.
 */
const act = (s: Story.Steps<typeof AppNoDeps>, message: AppMessage) => {
  const before = JSON.stringify(requestOf(s.model) ?? null)
  s.send(message)
  const changed = JSON.stringify(requestOf(s.model) ?? null) !== before
  if (changed && shownIn(s).waiting) s.keepPending("parses")
  return s
}

it.layer(Layer.mergeAll(BundledRuns.layer, ParseEngine.layerInline), { timeout: 120_000 })("App story", (it) => {
  /** The page at `search`, with the run its route asks for loaded. */
  const start = (search: Record<string, string> = {}) =>
    Effect.gen(function* () {
      const runs = yield* BundledRuns
      const s = yield* Story.make(AppNoDeps, { route: atlasAt(search) })
      return { s, runs }
    })

  /** Loads the run the page waits for, computed on the in-process engine. */
  const loadCurrent = (s: Story.Steps<typeof AppNoDeps>) =>
    Effect.gen(function* () {
      const request = requestOf(s.model)
      assert.isDefined(request)
      assert.isTrue(shownIn(s).waiting, "the page is waiting for a run")
      if (request !== undefined) s.loaded("parses", yield* parse(request))
    })

  describe("the run", () => {
    it.effect("asks for the telescope sentence under the default cap, and shows it once it lands", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start()
        assert.deepStrictEqual(requestOf(s.model), specimenRequest("telescope", initialStates))
        assert.deepStrictEqual(shownIn(s), { run: null, failure: null, waiting: true })
        assert.strictEqual(statusOf(shownIn(s)), "RUNNING")
        s.loaded("parses", runs.telescope)
        assert.deepStrictEqual(shownIn(s), { run: runs.telescope, failure: null, waiting: false })
        assert.strictEqual(statusOf(shownIn(s)), "SETTLED")
      })
    )

    it.effect("says CAPPED for a run that hit the branch cap, and FAILED for a grammar that doesn't read", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start({ specimen: "redos" })
        s.loaded("parses", runs.redos)
        assert.strictEqual(statusOf(shownIn(s)), "CAPPED")
        const broken = yield* start({ specimen: "precedence" })
        broken.s.loaded("parses", broken.runs.precedence)
        act(broken.s, AppMessage.RequestedRunEditor({ source: "E -> E + |" }))
        broken.s.loadFailed(
          "parses",
          new ParseFailed({ message: "Empty alternative for E (ε isn't supported)", line: 1 })
        )
        assert.deepStrictEqual(shownIn(broken.s).failure, {
          message: "Empty alternative for E (ε isn't supported)",
          line: 1,
        })
        assert.strictEqual(statusOf(shownIn(broken.s)), "FAILED")
      })
    )

    it.effect("never draws one specimen's run under another while the new specimen's run is pending", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start()
        s.loaded("parses", runs.telescope)
          .send(AppMessage.SelectedSpecimenTab({ value: "redos" }))
          .expectExact(pushSearch(atlasRoute(), { specimen: "redos" }))
          .resolve(Router.PatchSearch, "navigated")
          .send(AppMessage.ChangedRoute({ route: atlasAt({ specimen: "redos" }) }))
        s.keepPending("parses")
        assert.deepStrictEqual(shownIn(s), { run: null, failure: null, waiting: true })
        assert.strictEqual(shownOf(s.queries, "telescope").run, runs.telescope)
        s.loaded("parses", runs.redos)
        assert.strictEqual(shownIn(s).run, runs.redos)
      })
    )
  })

  describe("the masthead and plates", () => {
    it.effect("records the specimen and the plate in the URL as new history entries, and ignores what isn't one", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start()
        s.loaded("parses", runs.telescope)
          .send(AppMessage.SelectedSpecimenTab({ value: "telescope" }))
          .expectNone()
          .send(AppMessage.SelectedSpecimenTab({ value: "nowhere" }))
          .expectNone()
          .send(AppMessage.SelectedPlateTab({ value: "engine" }))
          .expectNone()
          .send(AppMessage.SelectedPlateTab({ value: "code" }))
          .expectNone()
          .send(AppMessage.SelectedPlateTab({ value: "grammar" }))
          .expectExact(pushSearch(atlasRoute(), { plate: "grammar" }))
          .resolve(Router.PatchSearch, "navigated")
          .send(AppMessage.ChangedRoute({ route: atlasAt({ plate: "grammar" }) }))
        // The same request: the query keeps its result.
        assert.strictEqual(shownIn(s).run, runs.telescope)
        assert.isFalse(shownIn(s).waiting)
      })
    )

    it.effect("still opens an old ?plate=engine link, on the readings", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start({ plate: "engine" })
        s.loaded("parses", runs.telescope)
        assert.strictEqual(searchOf(s.model.route).plate, "engine")
        assert.strictEqual(tabOf(searchOf(s.model.route).plate), "readings")
        // Every plate pins its code below the tabs: an old ?plate=code link lands on the readings (ReDoS's trace) too.
        assert.strictEqual(tabOf("code"), "readings")
        // Readings is the tab already shown: choosing it is no new history entry.
        s.send(AppMessage.SelectedPlateTab({ value: "readings" }))
          .expectNone()
          .send(AppMessage.SelectedPlateTab({ value: "grammar" }))
          .expectExact(pushSearch(atlasRoute({ plate: "engine" }), { plate: "grammar" }))
          .resolve(Router.PatchSearch, "navigated")
      })
    )

    it.effect("shows and hides each reading's brackets", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start()
        s.loaded("parses", runs.telescope)
        assert.isFalse(s.model.brackets)
        act(s, AppMessage.ClickedShowBrackets())
        assert.isTrue(s.model.brackets)
        act(s, AppMessage.ClickedShowBrackets())
        assert.isFalse(s.model.brackets)
      })
    )

    it.effect("opens and closes the engine dialog", () =>
      Effect.gen(function* () {
        const { s } = yield* start()
        s.keepPending("parses").send(AppMessage.RequestedOpenEngineDialog())
        assert.isTrue(s.model.engineOpen)
        s.send(AppMessage.RequestedCloseEngineDialog())
        assert.isFalse(s.model.engineOpen)
      })
    )

    it.effect("toggles global ? Explain guide and inline popovers with layered Escape dismissal", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start()
        s.loaded("parses", runs.telescope)
        assert.isFalse(s.model.explainOpen)
        assert.isNull(s.model.explainTopic)

        // Toggle global guide ON.
        s.send(AppMessage.ToggledExplainGuide())
        assert.isTrue(s.model.explainOpen)
        assert.isNull(s.model.explainTopic)

        // Open an inline popover on top of guide mode.
        s.send(AppMessage.ToggledExplainTopic({ topic: "visual" }))
        assert.isTrue(s.model.explainOpen)
        assert.strictEqual(s.model.explainTopic, "visual")

        // Clicking a different ? switches directly to that topic; clicking the same one closes it.
        s.send(AppMessage.ToggledExplainTopic({ topic: "code" }))
        assert.strictEqual(s.model.explainTopic, "code")
        s.send(AppMessage.ToggledExplainTopic({ topic: "code" }))
        assert.isNull(s.model.explainTopic)
        assert.isTrue(s.model.explainOpen)

        // Layered Escape/ClosedExplain closes popover first, then guide mode on second press.
        s.send(AppMessage.ToggledExplainTopic({ topic: "telemetry" }))
        assert.strictEqual(s.model.explainTopic, "telemetry")
        s.send(AppMessage.ClosedExplain())
        assert.isNull(s.model.explainTopic)
        assert.isTrue(s.model.explainOpen)
        s.send(AppMessage.ClosedExplain())
        assert.isFalse(s.model.explainOpen)
      })
    )

    it.effect(
      "resets per-view UI toggles, popovers, and applied fixes cleanly when switching specimens or presets",
      () =>
        Effect.gen(function* () {
          const { runs, s } = yield* start({ specimen: "redos" })
          s.loaded("parses", runs.redos)
          // Apply Fix Evil Regex → a+$ and open an inline explainer.
          act(s, AppMessage.ClickedFixRegex())
          s.loaded("parses", runs.redosLinear)
          assert.strictEqual(s.model.states.redos.pattern, "a+$")
          s.send(AppMessage.ToggledExplainTopic({ topic: "visual" }))
          assert.strictEqual(s.model.explainTopic, "visual")

          // Switching to another ReDoS preset cleanly clears the fixed pattern and open popover.
          act(s, AppMessage.ToggledRegexPreset({ value: ["overlap"] }))
          assert.strictEqual(s.model.states.redos.pattern, "(a|aa)+$")
          assert.strictEqual(s.model.redosBase, "overlap")
          assert.strictEqual(s.model.step, AutoStep)
          assert.isNull(s.model.explainTopic)

          // Switching specimens clears brackets, compare, reading, step, engine dialog, and open popover,
          // and never carries a fixed state into Precedence.
          s.send(AppMessage.ClickedShowBrackets())
          s.send(AppMessage.ClickedCompareReadings())
          s.send(AppMessage.ToggledExplainTopic({ topic: "telemetry" }))
          s.send(AppMessage.ChangedRoute({ route: atlasAt({ specimen: "precedence" }) }))
          s.keepPending("parses")
          assert.isFalse(s.model.brackets)
          assert.isFalse(s.model.compare)
          assert.strictEqual(s.model.reading, 0)
          assert.strictEqual(s.model.step, AutoStep)
          assert.isNull(s.model.explainTopic)
          assert.isFalse(s.model.engineOpen)
          assert.strictEqual(s.model.states.precedence.variant, "ambiguous")

          // Applying Fixed Precedence then switching to Dangling-Else cleanly resets variant, grammar, and input.
          s.loaded("parses", runs.precedence)
          act(s, AppMessage.ToggledGrammarVariant({ value: ["fixed"] }))
          assert.strictEqual(s.model.states.precedence.variant, "fixed")
          act(s, AppMessage.ToggledGrammarVariant({ value: ["dangling"] }))
          assert.strictEqual(s.model.states.precedence.variant, "dangling")
          assert.strictEqual(s.model.states.precedence.input, "if a then if b then s1 else s2")
        })
    )
  })

  describe("01 telescope", () => {
    it.effect("appends each phrase once, walks the readings, and resets", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start()
        s.loaded("parses", runs.telescope)
        act(s, AppMessage.ClickedNextReading())
        assert.strictEqual(s.model.reading, 1)
        act(s, AppMessage.ClickedNextReading())
        assert.strictEqual(s.model.reading, 0, "wraps")
        act(s, AppMessage.ClickedPreviousReading())
        assert.strictEqual(s.model.reading, 1)
        act(s, AppMessage.ClickedCompareReadings())
        assert.isTrue(s.model.compare)
        act(s, AppMessage.ClickedAppendPhrase({ phrase: "in the park" }))
        assert.deepStrictEqual(requestOf(s.model), telescopeWith("in the park"))
        // A new run starts at its first reading, without comparison.
        assert.strictEqual(s.model.reading, 0)
        assert.isFalse(s.model.compare)
        assert.strictEqual(s.model.drafts.telescope, `${telescopeSentence} in the park`)
        s.loaded("parses", runs.telescopePark)
        act(s, AppMessage.ClickedAppendPhrase({ phrase: "in the park" }))
        assert.deepStrictEqual(requestOf(s.model), telescopeWith(), "an applied phrase toggles back out")
        act(s, AppMessage.ClickedAppendPhrase({ phrase: "in the park" }))
        assert.deepStrictEqual(requestOf(s.model), telescopeWith("in the park"), "and in again, once")
        assert.strictEqual(shownIn(s).run, runs.telescopePark, "a run already made is the query's")
        act(s, AppMessage.ClickedAppendPhrase({ phrase: "a phrase of my own" }))
        assert.deepStrictEqual(requestOf(s.model), telescopeWith("in the park"), "only the plate's phrases append")
        act(s, AppMessage.ClickedReading({ index: 4 }))
        assert.strictEqual(s.model.reading, 4)
        act(s, AppMessage.ClickedReading({ index: 5 }))
        assert.strictEqual(s.model.reading, 4, "there is no sixth reading")
        act(s, AppMessage.ClickedResetSentence())
        assert.deepStrictEqual(requestOf(s.model), telescopeWith())
        if (shownIn(s).waiting) s.loaded("parses", runs.telescope)
        assert.strictEqual(shownIn(s).run, runs.telescope)
      })
    )

    it.effect("matches a phrase chip only as whole words: “in the park” is not in “in the parking lot”", () =>
      Effect.gen(function* () {
        const parking = "I saw the man in the parking lot"
        assert.isFalse(hasPhrase(parking, "in the park"))
        assert.isTrue(hasPhrase(`${parking} in the park`, "in the park"))
        assert.isTrue(hasPhrase("in the park I saw the man", "in the park"))
        assert.strictEqual(withoutPhrase(parking, "in the park"), parking, "never cuts into a longer word")
        assert.strictEqual(withoutPhrase(`${parking} in the park`, "in the park"), parking)
        assert.strictEqual(
          withoutPhrase("I saw the man in the park with a hat", "in the park"),
          "I saw the man with a hat"
        )
        const { runs, s } = yield* start()
        s.loaded("parses", runs.telescope)
        act(s, AppMessage.UpdatedDraft({ text: parking }))
        act(s, AppMessage.SubmittedDraft())
        assert.strictEqual(s.model.states.telescope.sentence, parking)
        // Not applied, so a click adds it, whole, and leaves "parking" alone.
        act(s, AppMessage.ClickedAppendPhrase({ phrase: "in the park" }))
        assert.strictEqual(s.model.states.telescope.sentence, `${parking} in the park`)
        // Applied now: a second click takes out exactly the phrase it added.
        act(s, AppMessage.ClickedAppendPhrase({ phrase: "in the park" }))
        assert.strictEqual(s.model.states.telescope.sentence, parking)
      })
    )

    it.effect("qualifies a capped count as a lower bound, never as every valid parse", () =>
      Effect.gen(function* () {
        const runs = yield* BundledRuns
        const report = runs.telescope.report
        const capped = { ...report, telemetry: { ...report.telemetry, parses: 363, capped: true } }
        assert.deepStrictEqual(parseCountOf(capped), { value: "363+", label: "parses (cap hit)" })
        const none = { ...report, telemetry: { ...report.telemetry, parses: 0, capped: true } }
        assert.deepStrictEqual(parseCountOf(none), { value: "0", label: "parses before the cap" })
        assert.deepStrictEqual(parseCountOf(report), { value: "2", label: "valid parses" })
      })
    )

    it.effect("parses a typed sentence on submit, trimmed, and nothing for an empty one", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start()
        s.loaded("parses", runs.telescope)
        act(s, AppMessage.UpdatedDraft({ text: "   " }))
        act(s, AppMessage.SubmittedDraft())
        assert.deepStrictEqual(requestOf(s.model), telescopeWith())
        act(s, AppMessage.UpdatedDraft({ text: "  I saw the dog   near the man " }))
        assert.deepStrictEqual(requestOf(s.model), telescopeWith(), "typing runs nothing")
        act(s, AppMessage.SubmittedDraft())
        assert.deepStrictEqual(requestOf(s.model)?.input, {
          _tag: "telescope",
          sentence: "I saw the dog near the man",
          lexicon: telescopeLexicon,
        })
        yield* loadCurrent(s)
        assert.strictEqual(shownIn(s).run?.report.telemetry.parses, 2)
        assert.deepStrictEqual(parseCountOf(shownIn(s).run!.report), { value: "2", label: "valid parses" })
      })
    )
  })

  describe("02 time flies", () => {
    it.effect("switches to a preset, and only to a preset", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start({ specimen: "timeflies" })
        s.loaded("parses", runs.timeflies)
        act(s, AppMessage.ClickedPresetSentence({ sentence: "anything at all" }))
        assert.strictEqual(s.model.states.timeflies.sentence, initialStates.timeflies.sentence)
        act(s, AppMessage.ClickedPresetSentence({ sentence: "fruit flies like a banana" }))
        assert.strictEqual(s.model.states.timeflies.sentence, "fruit flies like a banana")
        yield* loadCurrent(s)
        assert.strictEqual(shownIn(s).run?.report.telemetry.parses, 2)
      })
    )
  })

  describe("03 precedence", () => {
    it.effect("switches grammars with their inputs, and runs an edited grammar as a custom one", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start({ specimen: "precedence" })
        s.loaded("parses", runs.precedence)
        act(s, AppMessage.ToggledGrammarVariant({ value: [] }))
        assert.strictEqual(s.model.states.precedence.variant, "ambiguous", "a pressed-off toggle keeps the grammar")
        act(s, AppMessage.ToggledGrammarVariant({ value: ["custom"] }))
        assert.strictEqual(s.model.states.precedence.variant, "ambiguous", "custom isn't a bundled grammar")
        act(s, AppMessage.ToggledGrammarVariant({ value: ["dangling"] }))
        const dangling = grammarVariants.find((variant) => variant.value === "dangling")!
        assert.deepStrictEqual(s.model.states.precedence, {
          variant: "dangling",
          grammar: dangling.grammar,
          input: dangling.input,
        })
        assert.strictEqual(s.model.drafts.precedence, dangling.input)
        yield* loadCurrent(s)
        assert.strictEqual(shownIn(s).run?.report.telemetry.parses, 2)
        act(s, AppMessage.RequestedRunEditor({ source: "S -> if C then S | s1\nC -> a" }))
        assert.strictEqual(s.model.states.precedence.variant, "custom")
        // Reset after running a custom edit restores the selected built-in preset (Dangling-Else), not the first preset.
        act(s, AppMessage.RequestedResetEditor())
        assert.strictEqual(s.model.states.precedence.variant, "dangling")
        assert.strictEqual(s.model.states.precedence.grammar, dangling.grammar)
        act(s, AppMessage.RequestedRunEditor({ source: grammarVariants[1]!.grammar }))
        assert.strictEqual(
          s.model.states.precedence.variant,
          "fixed",
          "running a bundled grammar's text is that grammar"
        )
        act(s, AppMessage.RequestedResetEditor())
        assert.strictEqual(s.model.states.precedence.grammar, grammarVariants[1]!.grammar)
      })
    )
  })

  describe("04 ReDoS", () => {
    it.effect("fixes the regex, picks lengths and presets, and scrubs the log", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start({ specimen: "redos" })
        s.loaded("parses", runs.redos)
        act(s, AppMessage.MovedStepScrubber({ value: "17" }))
        assert.strictEqual(s.model.step, 17)
        act(s, AppMessage.MovedStepScrubber({ value: "-3" }))
        assert.strictEqual(s.model.step, 17, "the scrubber's value is checked")
        act(s, AppMessage.ClickedFixRegex())
        assert.deepStrictEqual(requestOf(s.model), redosWith("a+$", subjectOf(12)))
        assert.strictEqual(s.model.step, AutoStep, "a new run's inspector lands on its first k.abort()")
        s.loaded("parses", runs.redosLinear)
        assert.strictEqual(presetOf(s.model.states.redos.pattern), "fixed")
        act(s, AppMessage.ToggledSubjectLength({ value: ["8"] }))
        assert.strictEqual(s.model.states.redos.input, subjectOf(8))
        act(s, AppMessage.ToggledSubjectLength({ value: ["9"] }))
        assert.strictEqual(s.model.states.redos.input, subjectOf(8), "only the selector's lengths")
        act(s, AppMessage.ToggledRegexPreset({ value: ["overlap"] }))
        assert.strictEqual(s.model.states.redos.pattern, "(a|aa)+$")
        yield* loadCurrent(s)
        assert.strictEqual(shownIn(s).run?.report.telemetry.branches, 176)
        act(s, AppMessage.RequestedRunEditor({ source: " (a*)*$ \n" }))
        assert.strictEqual(s.model.states.redos.pattern, " (a*)*$ ", "a pattern runs verbatim, spaces included")
        assert.isNull(presetOf(s.model.states.redos.pattern))
        act(s, AppMessage.RequestedResetEditor())
        assert.strictEqual(
          s.model.states.redos.pattern,
          "(a|aa)+$",
          "Reset returns to the selected preset after custom edits"
        )
        act(s, AppMessage.ToggledRegexPreset({ value: ["fixed"] }))
        act(s, AppMessage.RequestedRunEditor({ source: "a+b$" }))
        act(s, AppMessage.RequestedResetEditor())
        assert.strictEqual(s.model.states.redos.pattern, "a+$", "Reset restores Fixed after running a custom edit")
      })
    )
  })

  describe("04 ReDoS: verbatim subjects", () => {
    it.effect("matches a subject as typed: runs of spaces are characters, and the empty string is a subject", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start({ specimen: "redos" })
        s.loaded("parses", runs.redos)
        act(s, AppMessage.RequestedRunEditor({ source: "^a  b$" }))
        act(s, AppMessage.UpdatedDraft({ text: "a  b" }))
        act(s, AppMessage.SubmittedDraft())
        assert.deepStrictEqual(requestOf(s.model), redosWith("^a  b$", "a  b"), "two spaces stay two spaces")
        yield* loadCurrent(s)
        assert.isTrue(shownIn(s).run?.report.regex?.matched)
        assert.strictEqual(shownIn(s).run?.report.regex?.matchEnd, 4)
        act(s, AppMessage.RequestedRunEditor({ source: "a*" }))
        act(s, AppMessage.UpdatedDraft({ text: "" }))
        act(s, AppMessage.SubmittedDraft())
        assert.deepStrictEqual(requestOf(s.model), redosWith("a*", ""), "an empty subject runs")
        yield* loadCurrent(s)
        assert.isTrue(shownIn(s).run?.report.regex?.matched)
        assert.strictEqual(shownIn(s).run?.report.regex?.matchEnd, 0)
        // A sentence is still words: its spacing is normalized, and an empty one runs nothing.
        const english = yield* start()
        english.s.loaded("parses", english.runs.telescope)
        act(english.s, AppMessage.UpdatedDraft({ text: "" }))
        act(english.s, AppMessage.SubmittedDraft())
        assert.deepStrictEqual(requestOf(english.s.model), telescopeWith())
      })
    )
  })

  describe("restore", () => {
    it.effect("keeps the user's work and drops what was open, half-typed or scrubbed", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start()
        s.loaded("parses", runs.telescope)
        act(s, AppMessage.ClickedAppendPhrase({ phrase: "in the park" }))
        s.loaded("parses", runs.telescopePark)
        act(s, AppMessage.ClickedNextReading())
        act(s, AppMessage.ClickedCompareReadings())
        act(s, AppMessage.UpdatedDraft({ text: "half a sente" }))
        act(s, AppMessage.MovedStepScrubber({ value: "3" }))
        act(s, AppMessage.RequestedOpenEngineDialog())
        act(s, AppMessage.ClickedShowBrackets())
        const model = s.model
        assert.isTrue(model.engineOpen)
        assert.deepStrictEqual(restoredModel(model, { route: model.route }), {
          ...model,
          drafts: draftsOf(model.states),
          engineOpen: false,
          compare: false,
          step: AutoStep,
        })
        assert.strictEqual(restoredModel(model, { route: model.route }).reading, 1, "the reading the user chose stays")
        assert.isTrue(restoredModel(model, { route: model.route }).brackets, "and so do the brackets they asked for")
      })
    )
  })
})

// ---------------------------------------------------------------------------
// The log: each instance replays from it
// ---------------------------------------------------------------------------

const byId = (id: string) => Locator.attr("id", id)
const specimenTab = (specimen: string) =>
  Locator.inside(Locator.className("specimen-tabs"), Locator.attr("data-specimen", specimen))
const plateTab = (plate: string) => Locator.inside(Locator.className("plate-tabs"), Locator.attr("data-plate", plate))

it.effect(
  "replays every instance's messages from a session's log to the same Models, Commands and events",
  () =>
    Effect.gen(function* () {
      const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
      yield* p.expect(byId("run-status")).toHaveAttribute("data-status", "settled")
      yield* p.click(Locator.attr("data-phrase", "in the park"))
      yield* p.expect(byId("parse-count")).toHaveText("5 valid parses")
      yield* p.click(plateTab("grammar"))
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "readings" })
      yield* p.type(byId("grammar-source"), `${telescopeLexicon}\nzeppelin: NN`)
      yield* p.expect(byId("dirty-badge")).toHaveText("Edited · not run")
      yield* p.click(specimenTab("redos"))
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "telescope" })
      yield* p.expect(byId("run-status")).toHaveAttribute("data-status", "capped")
      const router = yield* Router.Router
      yield* router.back
      yield* p.expect(byId("dirty-badge")).toHaveText("Edited · not run")
      const log = p.root.log()
      const mounted = log.filter((entry) => entry._tag === "Mounted")
      const pathsOf = (component: unknown) =>
        mounted.filter((entry) => entry.component === component).map((entry) => entry.path)
      const replays = [
        ...pathsOf(App).map((path) => Story.fromLog(App, log, { path })),
        ...pathsOf(LiveGrammarEditor).map((path) => Story.fromLog(LiveGrammarEditor, log, { path })),
        ...pathsOf(Tabs).map((path) => Story.fromLog(Tabs, log, { path })),
        ...pathsOf(ToggleGroup).map((path) => Story.fromLog(ToggleGroup, log, { path })),
        ...pathsOf(Dialog).map((path) => Story.fromLog(Dialog, log, { path })),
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
      assert.isAbove(pathsOf(LiveGrammarEditor).length, 0)
      assert.isAbove(pathsOf(Tabs).length, 1)
      for (const replay of replays) assert.isUndefined(replay.divergence, replay.path)
    }).pipe(Effect.scoped, Effect.provide(appAt("/"))),
  { timeout: 120_000 }
)
