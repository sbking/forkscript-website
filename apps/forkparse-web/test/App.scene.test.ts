import { Router } from "@effect/ui"
import { Dialog, DialogEvents, Tabs, TabsEvents, ToggleGroup, ToggleGroupEvents } from "@effect/ui-kit"
import { HtmlCommand } from "@effect/ui/html"
import { HtmlLocator, HtmlPlay, HtmlScene } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Option } from "effect"
import { AsyncResult } from "effect/reactivity"

// @vitest-environment happy-dom
/**
 * The page as it renders: scenes of the root with the kit's Tabs, ToggleGroups and Dialog live, given a real run; a
 * scene of the Live Grammar editor, whose view a scene of the root doesn't draw; the plates' geometry; and Plays of the
 * whole app on a memory Router, for what only the running tree shows: Back and Forward, an editor kept alive across
 * tabs, and a log that is the same wherever the renders fall.
 */
import {
  firstAbortStep,
  flameGeometry,
  FollowCurrentStep,
  pathForFrame,
  resolveStep,
  TRACE_FIT_ROWS,
  traceOp,
} from "#components/Backtracking"
import { readingExcerpts, readingForks } from "#components/EngineCode"
import { ExplainEscape, PositionExplainPopover } from "#components/Explain"
import {
  LiveGrammarEditor,
  LiveGrammarEditorEvents,
  placeCaret,
  type LiveGrammarEditorProps,
  RestoreDraft,
} from "#components/LiveGrammarEditor"
import {
  barYOf,
  bracketsOf,
  columnsOf,
  compareArcs,
  compareChange,
  compareNote,
  forkBadges,
  layoutTree,
  nodeKey,
  sharedKeys,
  stemsOf,
} from "#components/SyntaxTree"
import { type Frame, ParseFailed, type ParseRun } from "#domain/Parse"
import { grammarVariants, initialStates, telescopeLexicon, timefliesLexicon } from "#domain/Specimens"

import {
  App,
  AppNoDeps,
  AutoStep,
  canSubmit,
  draftsOf,
  fixRegexAction,
  FollowLedgerOverflow,
  matrixCaption,
  webMcpSnapshotOf,
} from "../src/App.ts"
import { count, formatValue } from "../src/components/Plate.ts"
import { AppRoute } from "../src/routes.ts"
import { ParseEngine } from "../src/services/ParseEngine.ts"
import { ForkparseWebMcp } from "../src/webmcp/forkparse-webmcp.ts"
import {
  appAt,
  atlasAt,
  BundledRuns,
  grammarWith,
  LeavePanel,
  parse,
  redosWith,
  requestWith,
  routeAt,
} from "./fixtures.ts"

const openingAgent = (route: AppRoute) =>
  ForkparseWebMcp({
    snapshot: webMcpSnapshotOf(
      {
        route,
        states: initialStates,
        precedenceBase: "ambiguous",
        precedenceEpoch: 0,
        redosBase: "evil",
        redosEpoch: 0,
        lexiconEpoch: 0,
        drafts: draftsOf(initialStates),
        reading: 0,
        compare: false,
        brackets: false,
        step: AutoStep,
        engineOpen: false,
        explainOpen: false,
        explainTopic: null,
      },
      { parses: AsyncResult.initial(true) }
    ),
  })

const atlasScene = (route: AppRoute) =>
  Effect.map(HtmlScene.make(AppNoDeps, { route }), (scene) => scene.expectMount(openingAgent(route)))

const byId = (id: string) => Locator.attr("id", id)
const specimenTab = (specimen: string) =>
  Locator.inside(Locator.className("specimen-tabs"), Locator.attr("data-specimen", specimen))
const plateTab = (plate: string) => Locator.inside(Locator.className("plate-tabs"), Locator.attr("data-plate", plate))
const stat = (id: string) => Locator.inside(Locator.attr("data-stat", id), Locator.className("stat-value"))
const status = (value: string) => Locator.inside(byId("telemetry"), Locator.attr("data-status", value))
/** The Rewind Trace's scroll-follow mount, as a ReDoS run's trace opens on its first dead end. */
const following = (run: ParseRun) =>
  FollowCurrentStep({ step: firstAbortStep(run.report.regex!.frames), rows: run.report.regex!.frames.length })
/** The lit lines of the readings' parser: the choose() behind the shown reading's forks. */
const litCode = Locator.inside(byId("parser-code"), Locator.className("is-active"))

it.layer(BundledRuns.layer, { timeout: 120_000 })("App scene", (it) => {
  describe("01 telescope", () => {
    it.effect("draws the sentence, the tree with its fork, the gloss and one quiet line of what the run did", () =>
      Effect.gen(function* () {
        const { telescope } = yield* BundledRuns
        const t = telescope.report.telemetry
        const s = yield* atlasScene(atlasAt())
        s.expect(byId("run-status"))
          .toHaveText("Running…")
          .expect(byId("run-status"))
          .toHaveAttribute("data-status", "running")
          .expect(stat("parses"))
          .toBeAbsent()
          .loaded("parses", telescope)
          .expect(byId("run-status"))
          .toHaveAttribute("data-status", "settled")
          .expect(byId("run-status"))
          .toHaveText("")
          .expect(status("settled"))
          .toExist()
          .expect(byId("parse-count"))
          .toHaveText("2 valid parses")
          .expect(Locator.className("parse-num"))
          .toHaveText("2")
          .expect(byId("telemetry"))
          .toHaveText(`2 valid parses·${t.forks} forks·${t.branches - t.parses} dead ends`)
          // Three choose() calls: the stat names forks, not the resumes they made.
          .expect(stat("forks"))
          .toHaveText("3")
          .expect(byId("thesis"))
          .toHaveText(
            "A recursive-descent parser in ForkScript. Each choose() forks the live call stack and collects every valid parse tree."
          )
          .expect(stat("forks"))
          .toHaveText(String(t.forks))
          .expect(stat("dead-ends"))
          .toHaveText(String(t.branches - t.parses))
          // One editable sentence above the chips; no token strip or second sentence box on this plate.
          .expect(byId("sentence-input"))
          .toHaveValue("I saw the man with the telescope")
          .expect(byId("token-strip"))
          .toBeAbsent()
          .expect(Locator.className("is-edited"))
          .toBeAbsent()
          .expect(byId("reset-sentence"))
          .toBeAbsent()
          .expect(byId("syntax-tree"))
          .toExist()
          .expect(Locator.className("leaf"))
          .toHaveCount(7)
          .expect(Locator.inside(byId("syntax-tree"), Locator.className("is-fork")))
          .toHaveCount(1)
          .expect(Locator.className("fork-note"))
          .toHaveText("choose()")
          .expect(Locator.className("scroll-hint"))
          .toBeAbsent()
          .expect(byId("gloss"))
          .toHaveText("01 I used the telescope to see the man")
          .expect(byId("reading-index"))
          .toHaveText("1 / 2")
          .expect(Locator.className("ledger-row"))
          .toHaveCount(2)
          .expect(Locator.className("ledger-bracket"))
          .toBeAbsent()
          // The parser behind the readings, highlighted, its forks on cobalt lines.
          .expect(Locator.inside(byId("parser-code"), Locator.className("tok-fork")))
          .toExist()
          .expect(Locator.inside(byId("parser-code"), Locator.className("is-fork")))
          .toExist()
          .expect(Locator.inside(byId("parser-code"), Locator.className("tok-keyword")))
          .toExist()
          .expect(Locator.inside(byId("parser-code"), Locator.className("tok-string")))
          .toExist()
          .expect(byId("parser-code"))
          .toHaveText(/function parseNounPhrase\(\)/)
          .expect(byId("parser-code"))
          .toHaveText(/function parseVerbPhrase\(\)/)
          // Reading 01 attaches the PP to the VP: that choose() is the one lit.
          .expect(Locator.inside(byId("parser-code"), Locator.className("is-active")))
          .toHaveCount(1)
          .expect(Locator.inside(byId("parser-code"), Locator.className("is-active")))
          .toHaveText(/"attach PP to VP"/)
          .expect(Locator.className("key-divergent"))
          .toHaveText("Differs from other readings")
          .expect(Locator.className("key-leaf"))
          .toHaveText("Matched words")
          .click(byId("toggle-brackets"))
          .expect(byId("toggle-brackets"))
          .toHaveAttribute("aria-pressed", "true")
          .expect(Locator.className("ledger-bracket"))
          .toHaveCount(2)
          .click(byId("next-reading"))
          .expect(byId("gloss"))
          .toHaveText("02 The man had the telescope")
          .expect(Locator.inside(byId("parser-code"), Locator.className("is-active")))
          .toHaveText(/"attach PP to NP"/)
          .click(byId("compare-readings"))
          .expect(byId("compare-readings"))
          .toHaveAttribute("aria-pressed", "true")
          .expect(Locator.className("compare-arc"))
          .toHaveCount(1)
          // A phrase is a new run: the last one stays on screen, marked running.
          .click(Locator.attr("data-phrase", "in the park"))
          .expect(byId("run-status"))
          .toHaveText("Running…")
          .expect(byId("parse-count"))
          .toHaveText("2 valid parses")
          .expect(byId("reset-sentence"))
          .toExist()
          .keepPending("parses")
      })
    )

    it.effect("lights the Parse button once the sentence is edited", () =>
      Effect.gen(function* () {
        const { telescope } = yield* BundledRuns
        const s = yield* atlasScene(atlasAt())
        s.loaded("parses", telescope)
          // Cold start: Parse would rerun what already ran, so it is a disabled outline, not ink.
          .expect(byId("sentence-input-submit"))
          .toBeDisabled()
          .expect(Locator.className("btn-ink"))
          .toBeAbsent()
          // Extra spaces normalize to the committed sentence: still nothing new to run.
          .type(byId("sentence-input"), "  I saw the man   with the telescope ")
          .expect(byId("sentence-input-submit"))
          .toBeDisabled()
          .type(byId("sentence-input"), "I saw the dog")
          .expect(byId("sentence-input-submit"))
          .toBeDisabled(false)
          .expect(byId("sentence-input-submit"))
          .toHaveAttribute("class", /\bbtn-ink\b/)
          .expect(Locator.inside(byId("sentence-input-form"), Locator.className("is-edited")))
          .toExist()
          .expect(Locator.className("is-edited"))
          .toHaveCount(2)
          .expect(byId("sentence-input"))
          .toHaveValue("I saw the dog")
      })
    )

    it.effect(
      "disables the applied phrase that is the whole sentence: taking it out would leave nothing to parse",
      () =>
        Effect.gen(function* () {
          const { telescope } = yield* BundledRuns
          const s = yield* atlasScene(atlasAt())
          s.loaded("parses", telescope)
            .type(byId("sentence-input"), "in the park")
            .click(byId("sentence-input-submit"))
            .expect(Locator.attr("data-phrase", "in the park"))
            .toHaveText("✓ in the park")
            .expect(Locator.attr("data-phrase", "in the park"))
            .toHaveAttribute("aria-pressed", "true")
            .expect(Locator.attr("data-phrase", "in the park"))
            .toBeDisabled()
            .expect(Locator.attr("data-phrase", "with a hat"))
            .toBeDisabled(false)
            .keepPending("parses")
        })
    )

    it.effect("walks to fourteen readings, each listed in the ledger", () =>
      Effect.gen(function* () {
        const { telescopeHat } = yield* BundledRuns
        const s = yield* atlasScene(atlasAt())
        s.keepPending("parses")
          .click(Locator.attr("data-phrase", "in the park"))
          .keepPending("parses")
          .click(Locator.attr("data-phrase", "with a hat"))
          .loaded("parses", telescopeHat)
          .expectMount(FollowLedgerOverflow({ rows: 14 }))
          .expect(byId("parse-count"))
          .toHaveText("14 valid parses")
          .expect(Locator.className("ledger-row"))
          .toHaveCount(14)
          // Past five rows the ledger scrolls, and says so, until the page measures the list's end.
          .expect(byId("ledger-cue"))
          .toHaveText("14 readings · scroll for more")
          .expect(Locator.className("ledger-frame"))
          .toHaveAttribute("data-overflow", "true")
          .expect(Locator.className("ledger-frame"))
          .toHaveAttribute("data-scrolls", "true")
          // An applied phrase is a pressed toggle, not a disabled button: clicking it again takes it out.
          .expect(Locator.attr("data-phrase", "in the park"))
          .toHaveAttribute("aria-pressed", "true")
          .expect(Locator.attr("data-phrase", "in the park"))
          .toHaveText("✓ in the park")
          .expect(Locator.attr("data-phrase", "on the hill"))
          .toHaveText("+ on the hill")
          .click(Locator.attr("data-reading", "13"))
          .expect(byId("reading-index"))
          .toHaveText("14 / 14")
          // Past seven tokens the tree keeps its words readable and scrolls on a phone.
          .expect(Locator.className("scroll-hint"))
          .toExist()
      })
    )

    it.effect("pushes the specimen and the plate into the URL from the kit's own events", () =>
      Effect.gen(function* () {
        const { telescope } = yield* BundledRuns
        const route = atlasAt()
        if (route._tag !== "Atlas") return assert.fail("not the atlas")
        const s = yield* atlasScene(route)
        s.loaded("parses", telescope)
          .childEmit(Tabs, "plates", TabsEvents.Selected({ value: "grammar", activationDirection: "right" }))
          .expectExact(Router.patchSearch(AppRoute, route, { plate: "grammar" }, { history: "push" }))
          .resolve(Router.PatchSearch, "navigated")
          .childEmit(Tabs, "specimens", TabsEvents.Selected({ value: "redos", activationDirection: "right" }))
          .expectExact(Router.patchSearch(AppRoute, route, { specimen: "redos" }, { history: "push" }))
          .resolve(Router.PatchSearch, "navigated")
      })
    )

    it.effect(
      "opens How it works in the kit's Dialog: the idea, the run's proof, and five excerpts cut from the bundle",
      () =>
        Effect.gen(function* () {
          const { telescope } = yield* BundledRuns
          const t = telescope.report.telemetry
          const s = yield* atlasScene(atlasAt())
          const dialog = HtmlLocator.role("dialog", { name: "How ForkParse works" })
          s.loaded("parses", telescope)
            .expect(dialog)
            .toBeAbsent()
            // One way in from the masthead; the companion tabs hold only the readings and the live grammar.
            .expect(byId("inspect-engine"))
            .toHaveText("How it works")
            .expect(byId("inspect-engine"))
            .toHaveAttribute("aria-expanded", "false")
            .expect(Locator.className("plate-tabs"))
            .toHaveText("ReadingsLive Lexicon")
            .expect(plateTab("engine"))
            .toBeAbsent()
            .expect(Locator.attr("href", "/"))
            .toHaveText("← All 10 Demos")
            .expect(Locator.className("colophon"))
            .toBeAbsent()
            .expect(Locator.className("plates-label"))
            .toBeAbsent()
            .childEmit(Dialog, "engine", DialogEvents.RequestedOpen({ triggerId: "inspect-engine" }))
            .expect(dialog)
            .toExist()
            .expect(byId("proof-resumes"))
            .toHaveText(String(t.resumes))
            .expect(byId("proof-aborts"))
            .toHaveText(String(t.aborts))
            .expect(byId("proof-finally"))
            .toHaveText(String(t.finallyRuns))
            .expect(byId("proof-catch"))
            .toHaveText("0")
            .expect(byId("proof-branches"))
            .toHaveText(`${t.branches} / 2,048`)
            .expect(byId("proof-elapsed"))
            .toHaveText(/^\d+ ms$/)
            // aborts counts every unwound continuation (dead ends, cap cuts, first-match exits), and paths never
            // read as a second "branches" beside "Branches resumed".
            .expect(Locator.inside(byId("run-proof"), Locator.text("Branches unwound")))
            .toExist()
            .expect(Locator.inside(byId("run-proof"), Locator.text("Paths / cap")))
            .toExist()
            .expect(Locator.text("Dead ends unwound"))
            .toBeAbsent()
            .expect(Locator.className("dialog-note"))
            .toHaveText(
              "“Cleanups run” counts every branch's finally block (dead ends included). “Errors caught” stays at 0: a pruned branch is unwound, never thrown."
            )
            .expect(Locator.inside(dialog, Locator.className("code")))
            .toHaveCount(5)
            // Every block is highlighted: forks cobalt, aborts crimson, the handler's machinery bold carbon.
            .expect(Locator.inside(dialog, Locator.className("tok-abort")))
            .toExist()
            .expect(Locator.inside(dialog, Locator.className("tok-fork")))
            .toExist()
            .expect(Locator.inside(dialog, Locator.className("tok-core")))
            .toExist()
            .expect(Locator.inside(dialog, Locator.className("tok-comment")))
            .toExist()
            .expect(Locator.inside(dialog, Locator.className("dialog-jump")))
            .toHaveCount(5)
            .childEmit(Dialog, "engine", DialogEvents.RequestedClose({ reason: "close-press" }))
            .expect(dialog)
            .toBeAbsent()
            // The readings' code opens the same dialog.
            .click(byId("open-engine"))
            .expect(dialog)
            .toExist()
        })
    )

    it.effect("shows and lights tagWord's choose() when an edited lexicon forks a word on its part of speech", () =>
      Effect.gen(function* () {
        // The bundled lexicon gives every word one tag: its readings differ only in where a PP attaches.
        assert.deepStrictEqual(
          readingExcerpts("telescope", new Set(["attach PP to NP"])).map((code) => code.title),
          ["parseNounPhrase", "parseVerbPhrase"]
        )
        const lexicon = `${telescopeLexicon}\nwatch: Noun | Verb\nflies: Noun | Verb`
        const run = yield* parse(requestWith({ _tag: "telescope", sentence: "watch flies", lexicon })).pipe(
          Effect.provide(ParseEngine.layerInline)
        )
        const readings = run.report.readings
        assert.isAtLeast(readings.length, 2)
        const forks = readingForks("telescope", readings[0]!, readings)
        assert.isTrue(
          [...forks].some((fork) => fork.startsWith("POS ")),
          "the first reading took a part-of-speech fork"
        )
        const s = yield* atlasScene(atlasAt())
        s.loaded("parses", run)
          .expect(byId("parser-code"))
          .toHaveAttribute("aria-label", "Parser excerpt: tagWord, parseNounPhrase, parseVerbPhrase")
          .expect(byId("parser-code"))
          .toHaveText(/function tagWord\(index\)[\s\S]*function parseNounPhrase\(\)/)
          // Both words' tag forks are one choose(): tagWord's, lit.
          .expect(litCode)
          .toHaveCount(1)
          .expect(litCode)
          .toHaveText(/choose\(options\.length, label, index\)/)
      })
    )

    it.effect("illuminates global ? Explain callouts and opens/closes anchored inline ? popovers", () =>
      Effect.gen(function* () {
        const { telescope } = yield* BundledRuns
        const s = yield* atlasScene(atlasAt())
        s.loaded("parses", telescope)
          // Global ? Explain starts OFF with no guide banner or popover visible.
          .expect(byId("explain-toggle"))
          .toHaveAttribute("aria-pressed", "false")
          .expect(byId("explain-guide"))
          .toBeAbsent()
          .expect(byId("explain-popover"))
          .toBeAbsent()
          // Inline ? triggers sit on every major region.
          .expect(Locator.attr("data-explain-trigger", "specimen"))
          .toExist()
          .expect(Locator.attr("data-explain-trigger", "visual"))
          .toExist()
          .expect(Locator.attr("data-explain-trigger", "telemetry"))
          .toExist()
          .expect(Locator.attr("data-explain-trigger", "readings"))
          .toExist()
          .expect(Locator.attr("data-explain-trigger", "code"))
          .toExist()
          // Turning ON global ? Explain illuminates the guide bar and 4 non-overlapping X-ray callouts.
          .click(byId("explain-toggle"))
          .expectMount(ExplainEscape())
          .expect(byId("explain-toggle"))
          .toHaveAttribute("aria-pressed", "true")
          .expect(byId("explain-guide"))
          .toExist()
          .expect(Locator.className("xray-card"))
          .toHaveCount(4)
          // Clicking Details → inside an X-ray card opens the 3-section anchored popover on top.
          .click(Locator.attr("data-xray-detail", "code"))
          .expectMount(PositionExplainPopover({ topic: "code" }))
          .expect(byId("explain-popover"))
          .toExist()
          .expect(byId("explain-popover"))
          .toHaveAttribute("data-explain-topic", "code")
          .expect(byId("explain-popover"))
          .toHaveText(/WHAT YOU'RE LOOKING AT[\s\S]*WHAT FORKSCRIPT IS DOING HERE[\s\S]*TRY THIS/)
          .expect(byId("explain-popover"))
          .toHaveText(/Fx\.define[\s\S]*k\.resume/)
          // Clicking the backdrop closes the popover while leaving guide mode open.
          .click(byId("explain-backdrop"))
          .expectMount(ExplainEscape())
          .expect(byId("explain-popover"))
          .toBeAbsent()
          .expect(byId("explain-guide"))
          .toExist()
          // Pressing Escape dismisses global guide mode cleanly.
          .mounted(ExplainEscape(), "escape")
          .expect(byId("explain-guide"))
          .toBeAbsent()
          .expect(byId("explain-toggle"))
          .toHaveAttribute("aria-pressed", "false")
          // Clicking an inline ? button opens its contextual popover directly and Escape closes it.
          .click(Locator.attr("data-explain-trigger", "visual"))
          .expectMount(PositionExplainPopover({ topic: "visual" }))
          .expect(byId("explain-popover"))
          .toHaveAttribute("data-explain-topic", "visual")
          .expect(byId("explain-popover-title"))
          .toHaveText("What the Colors, Nodes & Compare Arcs Mean")
          .mounted(PositionExplainPopover({ topic: "visual" }), "escape")
          .expect(byId("explain-popover"))
          .toBeAbsent()
      })
    )

    it.effect("explains ReDoS flame-strip & scaling chart and resets Fix Evil Regex when switching presets", () =>
      Effect.gen(function* () {
        const { redos, redosLinear } = yield* BundledRuns
        const s = yield* atlasScene(atlasAt({ specimen: "redos" }))
        s.loaded("parses", redos)
          .expectMount(following(redos))
          .expect(Locator.attr("data-explain-trigger", "visual"))
          .toExist()
          .expect(Locator.attr("data-explain-trigger", "scaling"))
          .toExist()
          .expect(Locator.attr("data-explain-trigger", "readings"))
          .toExist()
          .click(Locator.attr("data-explain-trigger", "scaling"))
          .expectMount(PositionExplainPopover({ topic: "scaling" }))
          .expect(byId("explain-popover-title"))
          .toHaveText("Branch Count Growth on aⁿ!")
          .expect(byId("explain-popover"))
          .toHaveText(/Parse\.choose\(\)[\s\S]*k\.resume/)
          // Applying Fix Evil Regex closes the popover and switches to linear a+$.
          .click(byId("fix-regex"))
          .loaded("parses", redosLinear)
          .expectMount(following(redosLinear))
          .expect(byId("explain-popover"))
          .toBeAbsent()
          .expect(byId("fix-regex"))
          .toHaveText("Linear: a+$")
          .expect(byId("fix-regex"))
          .toBeDisabled()
          // Switching preset back to Evil cleanly re-enables the Fix action.
          .childEmit(ToggleGroup, "preset", ToggleGroupEvents.Toggled({ value: ["evil"] }))
          .expect(byId("fix-regex"))
          .toHaveText("Fix Evil Regex → a+$")
          .expect(byId("fix-regex"))
          .toBeDisabled(false)
          .expect(byId("pattern-display"))
          .toHaveText("/(a+)+$/")
          .keepPending("parses")
      })
    )
  })

  describe("02 time flies", () => {
    it.effect("lays every reading's tags side by side, cobalt where the readings disagree", () =>
      Effect.gen(function* () {
        const { timeflies } = yield* BundledRuns
        const s = yield* atlasScene(atlasAt({ specimen: "timeflies" }))
        s.loaded("parses", timeflies)
          .expect(byId("parse-count"))
          .toHaveText("4 valid parses")
          .expect(byId("parser-code"))
          .toHaveText(/function tagWord\(index\)/)
          .expect(Locator.inside(byId("pos-matrix"), Locator.attr("data-reading")))
          .toHaveCount(4)
          // time, flies and like change category across the readings; an and arrow never do.
          .expect(Locator.inside(byId("token-strip"), Locator.className("is-shift")))
          .toHaveCount(3)
          .expect(Locator.attr("data-preset", "time flies like an arrow"))
          .toHaveAttribute("aria-pressed", "true")
          // One plain-English vocabulary: the token strip and the matrix speak the lexicon's own tags.
          .expect(Locator.inside(byId("token-strip"), Locator.text("Prep")))
          .toExist()
          .expect(Locator.inside(byId("pos-matrix"), Locator.text("Gerund")))
          .toBeAbsent()
          .expect(Locator.inside(byId("pos-matrix"), Locator.text("Det")))
          .toExist()
          .expect(Locator.inside(byId("pos-matrix"), Locator.text("VBZ")))
          .toBeAbsent()
          .expect(byId("pos-matrix-caption"))
          .toHaveText("EVERY READING · SIDE BY SIDE")
          .click(Locator.attr("data-preset", "fruit flies like a banana"))
          .expect(byId("run-status"))
          .toHaveAttribute("data-status", "running")
          .keepPending("parses")
      })
    )

    it.effect("pairs the part-of-speech fork with the attachment fork each reading took, both lit", () =>
      Effect.gen(function* () {
        const { timeflies } = yield* BundledRuns
        const readings = timeflies.report.readings
        // 03 and 04 are the two imperatives: "like an arrow" on the verb phrase, then on "flies".
        assert.strictEqual(readings[2]!.attachments[0]?.host, "VP")
        assert.strictEqual(readings[3]!.attachments[0]?.host, "NP")
        const litString = Locator.inside(litCode, Locator.className("tok-string"))
        const s = yield* atlasScene(atlasAt({ specimen: "timeflies" }))
        s.loaded("parses", timeflies)
          // 01: "flies" is the verb and "like an arrow" attaches to its VP.
          .expect(byId("parser-code"))
          .toHaveText(/function tagWord\(index\)[\s\S]*function parseVerbPhrase\(\)/)
          .expect(litString)
          .toHaveText('"attach PP to VP"')
          // 02: no PP at all; only the part-of-speech fork is lit.
          .click(byId("next-reading"))
          .expect(byId("parser-code"))
          .toHaveText(/function parseNounPhrase\(\)/)
          .expect(litCode)
          .toHaveCount(1)
          .expect(litCode)
          .toHaveText(/choose\(options\.length, label, index\)/)
          .click(byId("next-reading"))
          .expect(byId("reading-index"))
          .toHaveText("3 / 4")
          .expect(byId("parser-code"))
          .toHaveText(/function parseVerbPhrase\(\)/)
          .expect(byId("parser-code"))
          .toHaveAttribute("aria-label", "Parser excerpt: tagWord, parseVerbPhrase")
          .expect(litCode)
          .toHaveCount(2)
          .expect(litString)
          .toHaveText('"attach PP to VP"')
          .click(byId("next-reading"))
          .expect(byId("reading-index"))
          .toHaveText("4 / 4")
          .expect(byId("parser-code"))
          .toHaveText(/function parseNounPhrase\(\)/)
          .expect(litCode)
          .toHaveCount(2)
          .expect(litString)
          .toHaveText('"attach PP to NP"')
      })
    )

    it.effect(
      "says so plainly when the next reading moves no phrase, and keys the dashed arc only when it draws one",
      () =>
        Effect.gen(function* () {
          const { timeflies } = yield* BundledRuns
          const readings = timeflies.report.readings
          const tokens = timeflies.report.tokens.map((token) => token.text)
          // 02 reads "like" as a verb: it attaches no prepositional phrase, so Compare on 01 has no arc to draw.
          assert.deepStrictEqual(compareArcs(layoutTree(readings[0]!.tree, tokens), readings[0]!, readings[1]!), [])
          assert.isNotEmpty(compareArcs(layoutTree(readings[2]!.tree, tokens), readings[2]!, readings[3]!))
          // Every transition changes what it says it changes: 01 → 02 retags and drops the PP (like is a verb), 02 → 03
          // retags and introduces one (no shared PP moves), 03 → 04 only moves it (an arc), and 04 → 01 retags and
          // reattaches the shared PP onto a VP that 04's tree doesn't have, so no arc can be drawn.
          const change = (from: number) => compareChange(readings[from]!, readings[(from + 1) % 4]!)
          assert.deepStrictEqual(change(0), { posChanged: true, reattached: false })
          assert.deepStrictEqual(change(1), { posChanged: true, reattached: false })
          assert.deepStrictEqual(change(2), { posChanged: false, reattached: true })
          assert.deepStrictEqual(change(3), { posChanged: true, reattached: true })
          assert.deepStrictEqual(compareArcs(layoutTree(readings[3]!.tree, tokens), readings[3]!, readings[0]!), [])
          const posOnly = (next: number) =>
            `Reading ${next} changes parts of speech (no shared phrase moves between trees)`
          const both = (next: number) =>
            `Reading ${next} changes parts of speech and reattaches the phrase onto a new clause structure`
          // The other notes, for readings that retag without moving a shared phrase, or move one with no shared node.
          const retagged = {
            ...readings[0]!,
            tags: readings[0]!.tags.map((tag, index) => (index === 0 ? `${tag}?` : tag)),
          }
          assert.strictEqual(compareNote(readings[0]!, retagged, 2), posOnly(2))
          assert.strictEqual(
            compareNote(readings[2]!, readings[3]!, 4),
            "Reading 4 restructures the phrase without a shared target node to arc"
          )
          const s = yield* atlasScene(atlasAt({ specimen: "timeflies" }))
          s.loaded("parses", timeflies)
            .click(byId("compare-readings"))
            .expect(byId("compare-readings"))
            .toHaveAttribute("aria-pressed", "true")
            // 01 → 02
            .expect(Locator.className("compare-arc"))
            .toBeAbsent()
            .expect(Locator.className("key-arc"))
            .toBeAbsent()
            .expect(byId("compare-note"))
            .toHaveText(posOnly(2))
            // 02 → 03
            .click(byId("next-reading"))
            .expect(byId("reading-index"))
            .toHaveText("2 / 4")
            .expect(Locator.className("compare-arc"))
            .toBeAbsent()
            .expect(byId("compare-note"))
            .toHaveText(posOnly(3))
            // 03 → 04
            .click(byId("next-reading"))
            .expect(byId("reading-index"))
            .toHaveText("3 / 4")
            .expect(Locator.className("compare-arc"))
            .toExist()
            .expect(Locator.className("key-arc"))
            .toHaveText("dashed: where the next reading attaches it")
            .expect(byId("compare-note"))
            .toBeAbsent()
            // 04 → 01
            .click(byId("next-reading"))
            .expect(byId("reading-index"))
            .toHaveText("4 / 4")
            .expect(Locator.className("compare-arc"))
            .toBeAbsent()
            .expect(Locator.className("key-arc"))
            .toBeAbsent()
            .expect(byId("compare-note"))
            .toHaveText(both(1))
        })
    )

    it.effect("says how many readings the matrix shows when the search found more than it lists", () =>
      Effect.gen(function* () {
        const { timeflies } = yield* BundledRuns
        const report = timeflies.report
        assert.strictEqual(matrixCaption(report), "EVERY READING · SIDE BY SIDE")
        const more = { ...report, telemetry: { ...report.telemetry, parses: 70 } }
        assert.strictEqual(matrixCaption(more), "SHOWING 4 OF 70 READINGS · SIDE BY SIDE")
        assert.strictEqual(
          matrixCaption({ ...report, telemetry: { ...report.telemetry, parses: 70, capped: true } }),
          "SHOWING 4 OF 70+ READINGS · SIDE BY SIDE"
        )
        const s = yield* atlasScene(atlasAt({ specimen: "timeflies" }))
        s.loaded("parses", { ...timeflies, report: more })
          .expect(byId("pos-matrix-caption"))
          .toHaveText("SHOWING 4 OF 70 READINGS · SIDE BY SIDE")
      })
    )

    it.effect("never calls a depth-limited matrix every reading", () =>
      Effect.gen(function* () {
        const { timeflies } = yield* BundledRuns
        const report = timeflies.report
        const deep = { ...report, telemetry: { ...report.telemetry, depthCapped: true } }
        // The depth limit pruned deeper trees, so even a full list isn't every reading.
        assert.strictEqual(matrixCaption(deep), "SHOWING 4 READINGS (DEPTH LIMIT) · SIDE BY SIDE")
        assert.strictEqual(
          matrixCaption({ ...deep, readings: deep.readings.slice(0, 1), telemetry: { ...deep.telemetry, parses: 1 } }),
          "SHOWING 1 READING (DEPTH LIMIT) · SIDE BY SIDE"
        )
        assert.strictEqual(
          matrixCaption({ ...deep, telemetry: { ...deep.telemetry, parses: 70, capped: true } }),
          "SHOWING 4 OF 70+ READINGS (DEPTH LIMIT) · SIDE BY SIDE"
        )
        const s = yield* atlasScene(atlasAt({ specimen: "timeflies" }))
        s.loaded("parses", { ...timeflies, report: deep })
          .expect(byId("pos-matrix-caption"))
          .toHaveText("SHOWING 4 READINGS (DEPTH LIMIT) · SIDE BY SIDE")
      })
    )

    it.effect("shows both phrases' forks when one reading attaches a PP to the VP and another to an NP", () =>
      Effect.gen(function* () {
        const run = yield* parse(
          requestWith({
            _tag: "timeflies",
            sentence: "time an arrow like an arrow like an arrow",
            lexicon: timefliesLexicon,
          })
        ).pipe(Effect.provide(ParseEngine.layerInline))
        const readings = run.report.readings
        const both = readings.findIndex((reading) => {
          const forks = readingForks("timeflies", reading, readings)
          return forks.has("attach PP to NP") && forks.has("attach PP to VP")
        })
        assert.isAtLeast(both, 0, "a reading with a PP on the VP and one inside an NP")
        const forks = readingForks("timeflies", readings[both]!, readings)
        assert.deepStrictEqual(
          readingExcerpts("timeflies", forks).map((code) => code.title),
          ["tagWord", "parseNounPhrase", "parseVerbPhrase"]
        )
        const lit = (label: string) => Locator.inside(litCode, Locator.text(`"${label}"`))
        const s = yield* atlasScene(atlasAt({ specimen: "timeflies" }))
        let scene = s.loaded("parses", run)
        for (let i = 0; i < both; i++) scene = scene.click(byId("next-reading"))
        scene
          .expect(byId("reading-index"))
          .toHaveText(`${both + 1} / ${readings.length}`)
          .expect(byId("parser-code"))
          .toHaveAttribute("aria-label", "Parser excerpt: tagWord, parseNounPhrase, parseVerbPhrase")
          // Every fork the tree marks has its choose() lit beside it.
          .expect(lit("attach PP to NP"))
          .toExist()
          .expect(lit("attach PP to VP"))
          .toExist()
          .expect(byId("parser-code"))
          .toHaveText(/\/\/ 1 attaches here; 0 passes PP outward/)
      })
    )
  })

  describe("03 precedence", () => {
    it.effect("shows every bracketing's value, and switches grammars from the kit's ToggleGroup", () =>
      Effect.gen(function* () {
        const { precedence, precedenceFixed } = yield* BundledRuns
        const s = yield* atlasScene(atlasAt({ specimen: "precedence" }))
        s.loaded("parses", precedence)
          .expect(byId("parse-count"))
          .toHaveText("5 valid parses")
          .expect(byId("parser-code"))
          .toHaveAttribute("aria-label", "Parser excerpt: deriveRule, deriveSequence")
          .expect(byId("parser-code"))
          .toHaveText(/function deriveRule\(sym, from, to\)[\s\S]*function deriveSequence\(symbols, from, to\)/)
          // 01 is 1 + ((2 * 3) + 4): E + E (not E * E, as 05 is) split after 1 (not after 3, as 03 is). Both forks lit.
          .expect(litCode)
          .toHaveCount(2)
          .expect(Locator.className("plate-tabs"))
          .toHaveText("ReadingsLive Grammar")
          // The count, the toolbar and the values on one rail; five readings show whole, with no scroll cue.
          .expect(Locator.inside(Locator.className("reading-bar"), byId("value-strip")))
          .toExist()
          .expect(Locator.inside(Locator.className("reading-bar"), byId("parse-count")))
          .toExist()
          .expect(Locator.className("ledger-row"))
          .toHaveCount(5)
          .expect(byId("ledger-cue"))
          .toBeAbsent()
          .expect(Locator.className("value-chip"))
          .toHaveCount(5)
          .expect(Locator.inside(byId("variant"), Locator.attr("data-variant", "ambiguous")))
          .toHaveAttribute("aria-pressed", "true")
          .expect(Locator.className("root-note"))
          .toHaveText(/^⇒ \d+$/)
          .childEmit(ToggleGroup, "variant", ToggleGroupEvents.Toggled({ value: ["fixed"] }))
          .loaded("parses", precedenceFixed)
          .expect(byId("parse-count"))
          .toHaveText("1 valid parse")
          .expect(Locator.className("root-note"))
          .toHaveText("⇒ 11")
          .expect(byId("gloss"))
          .toHaveText(/= 11$/)
      })
    )

    it.effect("lights the split-point fork when two readings share a production and split it differently", () =>
      Effect.gen(function* () {
        const { precedence, precedenceSplit } = yield* BundledRuns
        const readings = precedenceSplit.report.readings
        assert.lengthOf(readings, 2)
        // 1 + 2 + 3: both readings are E + E at the top; one splits after 1, the other after 2.
        for (const reading of readings) {
          assert.deepStrictEqual([...readingForks("precedence", reading, readings)], ["split E"])
        }
        // 1 + 2 * 3 + 4's first reading took another production than 05 and another split than 03.
        const five = precedence.report.readings
        assert.sameMembers([...readingForks("precedence", five[0]!, five)], ["E →", "split E"])
        const s = yield* atlasScene(atlasAt({ specimen: "precedence" }))
        s.loaded("parses", precedenceSplit)
          .expect(byId("parse-count"))
          .toHaveText("2 valid parses")
          .expect(litCode)
          .toHaveCount(1)
          .expect(litCode)
          .toHaveText(/Parse\.choose\(ends\.length, label, at\)/)
          .click(byId("next-reading"))
          .expect(byId("reading-index"))
          .toHaveText("2 / 2")
          .expect(litCode)
          .toHaveCount(1)
          .expect(litCode)
          .toHaveText(/choose\(ends\.length/)
      })
    )

    it.effect("marks a rule that covers the same tokens through another production, and lights its choose()", () =>
      Effect.gen(function* () {
        const run = yield* parse(grammarWith(["S -> A | B", "A -> x", "B -> x"].join("\n"), "x")).pipe(
          Effect.provide(ParseEngine.layerInline)
        )
        const readings = run.report.readings
        assert.lengthOf(readings, 2)
        // Both S nodes span the one token, but through different rules: neither is shared.
        assert.notStrictEqual(nodeKey(readings[0]!.tree), nodeKey(readings[1]!.tree))
        const shared = sharedKeys(readings)
        for (const reading of readings) {
          assert.isFalse(shared.has(nodeKey(reading.tree)))
          assert.include([...readingForks("precedence", reading, readings)], reading.tree.fork!)
        }
        const s = yield* atlasScene(atlasAt({ specimen: "precedence" }))
        s.loaded("parses", run)
          .expect(Locator.inside(byId("syntax-tree"), Locator.attr("data-fork", readings[0]!.tree.fork!)))
          .toHaveAttribute("class", /\bis-divergent\b/)
          .expect(litCode)
          .toHaveCount(1)
          .expect(litCode)
          .toHaveText(/choose\(alts\.length/)
          .click(byId("next-reading"))
          .expect(byId("reading-index"))
          .toHaveText("2 / 2")
          .expect(Locator.inside(byId("syntax-tree"), Locator.attr("data-fork", readings[1]!.tree.fork!)))
          .toHaveAttribute("class", /\bis-divergent\b/)
          .expect(litCode)
          .toHaveText(/choose\(alts\.length/)
      })
    )

    it.effect("tells a token from a rule of the same name: S -> 'A' and S -> A are different readings", () =>
      Effect.gen(function* () {
        const run = yield* parse(grammarWith(["S -> 'A' | A", "A -> 'A'"].join("\n"), "A")).pipe(
          Effect.provide(ParseEngine.layerInline)
        )
        const readings = run.report.readings
        assert.lengthOf(readings, 2)
        // One S covers the token directly, the other through the rule A: both roots differ, and the rule's fork is lit.
        assert.notStrictEqual(nodeKey(readings[0]!.tree), nodeKey(readings[1]!.tree))
        const shared = sharedKeys(readings)
        for (const reading of readings) {
          assert.isFalse(shared.has(nodeKey(reading.tree)))
          assert.include([...readingForks("precedence", reading, readings)], reading.tree.fork!)
        }
        const root = (fork: string) => Locator.inside(byId("syntax-tree"), Locator.attr("data-fork", fork))
        const s = yield* atlasScene(atlasAt({ specimen: "precedence" }))
        s.loaded("parses", run)
          .expect(root(readings[0]!.tree.fork!))
          .toHaveAttribute("class", /\bis-divergent\b/)
          .expect(litCode)
          .toHaveCount(1)
          .expect(litCode)
          .toHaveText(/choose\(alts\.length/)
          .click(byId("next-reading"))
          .expect(byId("reading-index"))
          .toHaveText("2 / 2")
          .expect(root(readings[1]!.tree.fork!))
          .toHaveAttribute("class", /\bis-divergent\b/)
          .expect(litCode)
          .toHaveCount(1)
          .expect(litCode)
          .toHaveText(/choose\(alts\.length/)
      })
    )

    it.effect("prints a decimal value at full precision: 0.0001 * 2 is 0.0002, never 0", () =>
      Effect.gen(function* () {
        assert.strictEqual(formatValue(10000), "10,000")
        assert.strictEqual(formatValue(0.0002), "0.0002")
        assert.strictEqual(formatValue(1234.5), "1,234.5")
        assert.strictEqual(formatValue(0.1 + 0.2), "0.3")
        const run = yield* parse(grammarWith(grammarVariants[0]!.grammar, "0.0001 * 2")).pipe(
          Effect.provide(ParseEngine.layerInline)
        )
        assert.strictEqual(run.report.readings[0]?.value, 0.0002)
        const s = yield* atlasScene(atlasAt({ specimen: "precedence" }))
        s.loaded("parses", run)
          .expect(byId("gloss"))
          .toHaveText(/0\.0001 \* 2 = 0\.0002/)
          .expect(Locator.className("value-chip"))
          .toHaveText("0.0002")
          .expect(Locator.className("root-value"))
          .toHaveText("⇒ 0.0002")
      })
    )

    it.effect(
      "prints one value everywhere: the gloss, the readings list, the value chip and the tree's ⇒ badge agree",
      () =>
        Effect.gen(function* () {
          for (const [input, shown] of [
            ["0.1 + 0.2", "0.3"],
            ["0.0001 * 2", "0.0002"],
            ["5000 + 5000", "10,000"],
          ] as const) {
            const run = yield* parse(grammarWith(grammarVariants[0]!.grammar, input)).pipe(
              Effect.provide(ParseEngine.layerInline)
            )
            const reading = run.report.readings[0]!
            // The engine formats its gloss as the page formats the value: no float noise, thousands commas.
            assert.strictEqual(formatValue(reading.value!), shown, input)
            assert.strictEqual(reading.gloss, `${input} = ${shown}`)
            const s = yield* atlasScene(atlasAt({ specimen: "precedence" }))
            s.loaded("parses", run)
              .expect(Locator.className("gloss-text"))
              .toHaveText(`${input} = ${shown}`)
              .expect(Locator.className("ledger-gloss"))
              .toHaveText(`${input} = ${shown}`)
              .expect(Locator.className("value-chip"))
              .toHaveText(shown)
              .expect(Locator.className("root-value"))
              .toHaveText(`⇒ ${shown}`)
          }
        })
    )

    it.effect(
      "tells a quoted 'id' from the id class: S -> 'id' | id on id gives two divergent trees and lights the fork",
      () =>
        Effect.gen(function* () {
          const run = yield* parse(grammarWith("S -> 'id' | id", "id")).pipe(Effect.provide(ParseEngine.layerInline))
          const readings = run.report.readings
          assert.lengthOf(readings, 2)
          assert.deepStrictEqual(readings.map((reading) => reading.tree.children[0]!.label).sort(), ["'id'", "id"])
          assert.notStrictEqual(nodeKey(readings[0]!.tree), nodeKey(readings[1]!.tree))
          const shared = sharedKeys(readings)
          for (const reading of readings) {
            assert.isFalse(shared.has(nodeKey(reading.tree)))
            assert.include([...readingForks("precedence", reading, readings)], "S →")
          }
          // The same for 'num' against the number class.
          const num = yield* parse(grammarWith("S -> 'num' | id", "num")).pipe(Effect.provide(ParseEngine.layerInline))
          assert.deepStrictEqual(num.report.readings.map((reading) => reading.tree.children[0]!.label).sort(), [
            "'num'",
            "id",
          ])
          const root = Locator.inside(byId("syntax-tree"), Locator.attr("data-fork", "S →"))
          const s = yield* atlasScene(atlasAt({ specimen: "precedence" }))
          s.loaded("parses", run)
            // The companion pane's excerpt has no gutter: deriveRule and deriveSequence would each restart at 1.
            .expect(Locator.inside(byId("parser-code"), Locator.className("code-num")))
            .toBeAbsent()
            .expect(root)
            .toHaveAttribute("class", /\bis-divergent\b/)
            .expect(litCode)
            .toHaveCount(1)
            .expect(litCode)
            .toHaveText(/choose\(alts\.length/)
            .click(byId("next-reading"))
            .expect(byId("reading-index"))
            .toHaveText("2 / 2")
            .expect(root)
            .toHaveAttribute("class", /\bis-divergent\b/)
            .expect(litCode)
            .toHaveCount(1)
            .expect(litCode)
            .toHaveText(/choose\(alts\.length/)
        })
    )

    it.effect("selects each value's own reading, even when some readings have no value", () =>
      Effect.gen(function* () {
        const { precedence } = yield* BundledRuns
        const mixed: ParseRun = {
          ...precedence,
          report: {
            ...precedence.report,
            readings: precedence.report.readings.map((reading, index) =>
              index % 2 === 0 ? { ...reading, value: null } : reading
            ),
          },
        }
        const s = yield* atlasScene(atlasAt({ specimen: "precedence" }))
        s.loaded("parses", mixed)
          .expect(Locator.className("value-chip"))
          .toHaveCount(2)
          .click(Locator.attr("data-value-reading", "3"))
          .expect(byId("reading-index"))
          .toHaveText("4 / 5")
          .expect(Locator.attr("data-value-reading", "3"))
          .toHaveAttribute("aria-pressed", "true")
          .click(Locator.attr("data-value-reading", "1"))
          .expect(byId("reading-index"))
          .toHaveText("2 / 5")
      })
    )

    it.effect("never calls a search the cap cut short a definitive no-parse", () =>
      Effect.gen(function* () {
        const { precedence } = yield* BundledRuns
        const t = precedence.report.telemetry
        const cut: ParseRun = {
          ...precedence,
          report: {
            ...precedence.report,
            readings: [],
            telemetry: { ...t, parses: 0, capped: true, branches: t.maxBranches },
          },
        }
        const s = yield* atlasScene(atlasAt({ specimen: "precedence" }))
        s.loaded("parses", cut)
          .expect(byId("run-status"))
          .toHaveAttribute("data-status", "capped")
          .expect(byId("parse-count"))
          .toHaveText("0 parses before the cap")
          .expect(Locator.attr("data-stat", "cap"))
          .toHaveText("capped at 2,048")
          .expect(byId("no-parse"))
          .toHaveText(/^None before the cap: 2,048 branches explored/)
          .expect(Locator.inside(byId("parse-count"), Locator.text("valid parses")))
          .toBeAbsent()
          // The readings ledger qualifies its empty state the same way.
          .expect(Locator.text("No complete parse before the branch cap."))
          .toExist()
          .expect(Locator.text("No complete parse."))
          .toBeAbsent()
      })
    )

    it.effect("never calls a search the depth limit cut short settled, or a definitive no-parse", () =>
      Effect.gen(function* () {
        const { precedence } = yield* BundledRuns
        const t = precedence.report.telemetry
        const deep: ParseRun = {
          ...precedence,
          report: {
            ...precedence.report,
            readings: [],
            telemetry: { ...t, parses: 0, capped: false, depthCapped: true },
          },
        }
        const s = yield* atlasScene(atlasAt({ specimen: "precedence" }))
        s.loaded("parses", deep)
          .expect(byId("run-status"))
          .toHaveAttribute("data-status", "depth-limit")
          .expect(byId("parse-count"))
          .toHaveText("0 parses within the depth limit")
          .expect(Locator.attr("data-stat", "depth"))
          .toHaveText("depth limit")
          .expect(byId("depth-band"))
          .toExist()
          .expect(byId("no-parse"))
          .toHaveText(/^No reading within the depth limit/)
          .expect(status("settled"))
          .toBeAbsent()
          .expect(Locator.inside(byId("parse-count"), Locator.text("valid parses")))
          .toBeAbsent()
          .expect(Locator.text("No complete parse before the depth limit."))
          .toExist()
          .expect(Locator.text("No complete parse."))
          .toBeAbsent()
        // Shallower parses that survived are a lower bound, not the whole answer.
        const some: ParseRun = {
          ...precedence,
          report: { ...precedence.report, telemetry: { ...t, depthCapped: true } },
        }
        const shallow = yield* atlasScene(atlasAt({ specimen: "precedence" }))
        shallow
          .loaded("parses", some)
          .expect(byId("run-status"))
          .toHaveAttribute("data-status", "depth-limit")
          .expect(byId("parse-count"))
          .toHaveText(`${t.parses} parses within the depth limit`)
      })
    )

    it.effect("says why a grammar failed, at its line", () =>
      Effect.gen(function* () {
        const s = yield* atlasScene(atlasAt({ specimen: "precedence" }))
        s.loadFailed("parses", new ParseFailed({ message: "Empty alternative for E (ε isn't supported)", line: 1 }))
          .expect(byId("run-status"))
          .toHaveText("Failed")
          .expect(byId("run-status"))
          .toHaveAttribute("data-status", "failed")
          .expect(byId("failure-band"))
          .toHaveText(/^LINE 1 Empty alternative for E/)
      })
    )
  })

  describe("04 ReDoS", () => {
    it.effect("shows the matcher's quantifier fork as a companion tab, and names each trace step with a verb", () =>
      Effect.gen(function* () {
        const { redos } = yield* BundledRuns
        const frame = (fields: Partial<Frame>): Frame => ({
          step: 0,
          kind: "resume",
          op: "quantifier",
          pathIndex: 0,
          pos: 0,
          label: "a+",
          alt: 0,
          partition: "",
          ...fields,
        })
        assert.strictEqual(traceOp(frame({})), "greedy")
        assert.strictEqual(traceOp(frame({ alt: 1 })), "give back")
        assert.strictEqual(traceOp(frame({ alt: 1, label: "a?" })), "skip")
        assert.strictEqual(traceOp(frame({ op: "alternation", label: "a|b", alt: 1 })), "alt 2")
        assert.strictEqual(traceOp(frame({ kind: "abort", op: "abort" })), "rewind")
        assert.strictEqual(traceOp(frame({ kind: "cut", op: "abort" })), "cut")
        assert.strictEqual(traceOp(frame({ kind: "match", op: "match" })), "match")
        // Plate 04 pins its matcher below Rewind Trace | Live Regex, as Plates 01–03 pin their parsers: an old
        // ?plate=code link lands on the trace, with the excerpt in view under it.
        const s = yield* atlasScene(atlasAt({ specimen: "redos", plate: "code" }))
        s.loaded("parses", redos)
          .expectMount(following(redos))
          .expect(plateTab("code"))
          .toBeAbsent()
          .expect(plateTab("readings"))
          .toHaveAttribute("aria-selected", "true")
          .expect(byId("rewind-trace"))
          .toExist()
          .expect(byId("matcher-code"))
          .toHaveAttribute("aria-label", "Matcher excerpt: quantify")
          .expect(byId("matcher-code"))
          .toHaveText(/function quantify\(node\)/)
          .expect(Locator.inside(byId("matcher-code"), Locator.className("is-active")))
          .toHaveCount(1)
          .expect(Locator.inside(byId("matcher-code"), Locator.className("is-active")))
          .toHaveText(/Parse\.choose\(2, node\.src, pos, meta\("quantifier"\)\)/)
          .click(byId("open-engine"))
          .expect(HtmlLocator.role("dialog", { name: "How ForkParse works" }))
          .toExist()
      })
    )

    it.effect("draws no fork tick and lights no choose() when the pattern never forks: /a/ on ab", () =>
      Effect.gen(function* () {
        const run = yield* parse(redosWith("a", "ab")).pipe(Effect.provide(ParseEngine.layerInline))
        assert.strictEqual(run.report.telemetry.forks, 0)
        assert.isTrue(run.report.regex!.paths.every((path) => path.fork === -1))
        const matcherLit = Locator.inside(byId("matcher-code"), Locator.className("is-active"))
        const s = yield* atlasScene(atlasAt({ specimen: "redos" }))
        s.loaded("parses", run)
          .expectMount(following(run))
          .expect(Locator.className("flame-path"))
          .toExist()
          .expect(Locator.className("flame-fork"))
          .toBeAbsent()
          .expect(Locator.className("key-fork"))
          .toBeAbsent()
          .expect(byId("matcher-code"))
          .toHaveText(/Parse\.choose\(2, node\.src, pos, meta\("quantifier"\)\)/)
          .expect(matcherLit)
          .toBeAbsent()
          .expect(byId("matcher-code-note"))
          .toHaveText("No quantifier forks ran on this pattern")
        // Two trace rows show whole: the frame claims no overflow, so neither the fade nor the scroll cue shows.
        const short = yield* atlasScene(atlasAt({ specimen: "redos" }))
        short
          .loaded("parses", run)
          .expectMount(
            FollowCurrentStep({ step: firstAbortStep(run.report.regex!.frames), rows: run.report.regex!.frames.length })
          )
          .expect(Locator.className("trace-row"))
          .toHaveCount(run.report.regex!.frames.length)
          .expect(Locator.className("trace-wrap"))
          .toHaveAttribute("data-overflow", "false")
          .expect(byId("rewind-trace"))
          .toHaveAttribute("aria-label", "Rewind trace: every fork and dead end")
        // A run that forked keeps its tick, its legend swatch and its lit choose(2, …), with no note.
        const { redos } = yield* BundledRuns
        const forked = yield* atlasScene(atlasAt({ specimen: "redos" }))
        forked
          .loaded("parses", redos)
          .expectMount(following(redos))
          .expect(Locator.className("flame-fork"))
          .toExist()
          .expect(Locator.className("key-fork"))
          .toHaveText("fork")
          .expect(matcherLit)
          .toHaveCount(1)
          .expect(byId("matcher-code-note"))
          .toBeAbsent()
      })
    )

    it.effect("lights no quantifier choose() when only alternation forked: a|b on ab", () =>
      Effect.gen(function* () {
        const run = yield* parse(redosWith("a|b", "ab")).pipe(Effect.provide(ParseEngine.layerInline))
        const resumes = run.report.regex!.frames.filter((frame) => frame.kind === "resume")
        assert.isAbove(run.report.telemetry.forks, 0)
        assert.isAbove(resumes.length, 0)
        assert.isTrue(resumes.every((frame) => frame.op === "alternation"))
        const s = yield* atlasScene(atlasAt({ specimen: "redos" }))
        s.loaded("parses", run)
          .expectMount(following(run))
          .expect(byId("matcher-code"))
          .toHaveText(/Parse\.choose\(2, node\.src, pos, meta\("quantifier"\)\)/)
          .expect(Locator.inside(byId("matcher-code"), Locator.className("is-active")))
          .toBeAbsent()
          .expect(byId("matcher-code-note"))
          .toHaveText("This pattern forked on alternation, not quantifiers")
      })
    )

    it.effect("lights the quantifier choose() when a quantifier forked after the frame log filled", () =>
      Effect.gen(function* () {
        const run = yield* parse(redosWith("(a|a)(a|a)(a|a)(a|a)(a|a)(a|a)(a|a)b|a+", `${"a".repeat(12)}!`)).pipe(
          Effect.provide(ParseEngine.layerInline)
        )
        const regex = run.report.regex!
        assert.isAbove(regex.frames.filter((frame) => frame.op === "alternation").length, 0)
        assert.isFalse(regex.frames.some((frame) => frame.op === "quantifier"))
        assert.isAbove(regex.quantifierForks, 0)
        const s = yield* atlasScene(atlasAt({ specimen: "redos" }))
        s.loaded("parses", run)
          .expectMount(following(run))
          .expect(Locator.inside(byId("matcher-code"), Locator.className("is-active")))
          .toHaveCount(1)
          .expect(Locator.inside(byId("matcher-code"), Locator.className("is-active")))
          .toHaveText(/Parse\.choose\(2, node\.src, pos, meta\("quantifier"\)\)/)
          .expect(byId("matcher-code-note"))
          .toBeAbsent()
      })
    )

    it.effect("never calls a capped unmatched search a definitive NO MATCH: (a+)+$|a on aaaaaaaaaaaa!", () =>
      Effect.gen(function* () {
        // The first alternative spends the whole cap, so `a`, which would match, is never tried.
        const run = yield* parse(redosWith("(a+)+$|a", `${"a".repeat(12)}!`)).pipe(
          Effect.provide(ParseEngine.layerInline)
        )
        assert.isFalse(run.report.regex!.matched)
        assert.isTrue(run.report.telemetry.capped)
        const s = yield* atlasScene(atlasAt({ specimen: "redos" }))
        s.loaded("parses", run)
          .expectMount(
            FollowCurrentStep({ step: firstAbortStep(run.report.regex!.frames), rows: run.report.regex!.frames.length })
          )
          .expect(byId("verdict"))
          .toHaveText("No match found before the 2,048-path cap")
          .expect(Locator.attr("data-stat", "verdict"))
          .toHaveText("No match before 2,048-path cap")
          .expect(Locator.text("NO MATCH"))
          .toBeAbsent()
          .expect(Locator.text("No match", { exact: true }))
          .toBeAbsent()
      })
    )

    it.effect("keeps Parse and Match disabled until the draft would run something new, on every plate", () =>
      Effect.gen(function* () {
        assert.isFalse(canSubmit("timeflies", "time flies  like an arrow ", "time flies like an arrow"))
        assert.isFalse(canSubmit("precedence", "   ", "1 + 2"))
        assert.isTrue(canSubmit("precedence", "1 + 3", "1 + 2"))
        // A ReDoS subject runs as typed: a trailing space is a new subject, and an empty one is a real run.
        assert.isTrue(canSubmit("redos", "aaa ", "aaa"))
        assert.isTrue(canSubmit("redos", "", "aaa"))
        assert.isFalse(canSubmit("redos", "aaa", "aaa"))
        const { precedence, redos, timeflies } = yield* BundledRuns
        const plates = [
          ["timeflies", timeflies, "sentence-input", "fruit flies like a banana"],
          ["precedence", precedence, "expression-input", "1 + 2"],
          ["redos", redos, "subject-input", "aab"],
        ] as const
        for (const [specimen, run, input, edit] of plates) {
          const submit = byId(`${input}-submit`)
          const s = yield* atlasScene(atlasAt({ specimen }))
          const loaded = s.loaded("parses", run)
          // ReDoS opens on its Rewind Trace, which follows the current step in its own scroll box.
          const ready = specimen === "redos" ? loaded.expectMount(following(run)) : loaded
          ready
            .expect(submit)
            .toBeDisabled()
            .expect(Locator.inside(byId(`${input}-form`), Locator.className("btn-ink")))
            .toBeAbsent()
            .type(byId(input), edit)
            .expect(submit)
            .toBeDisabled(false)
            .expect(submit)
            .toHaveAttribute("class", /\bbtn-ink\b/)
        }
      })
    )

    it.effect("names the black band a sampled path for the current step only when the strip samples its paths", () =>
      Effect.gen(function* () {
        const { redos } = yield* BundledRuns
        const regex = redos.report.regex!
        // The capped run draws 1 path in pathStride: its black band stands for a stretch of paths, not one path.
        assert.isAbove(regex.pathStride, 1)
        const s = yield* atlasScene(atlasAt({ specimen: "redos" }))
        s.loaded("parses", redos)
          .expectMount(FollowCurrentStep({ step: firstAbortStep(regex.frames), rows: regex.frames.length }))
          .expect(Locator.className("key-active"))
          .toHaveText("sampled path for current step")
          .expect(byId("flame-note"))
          .toHaveText(
            `Showing ${count(regex.paths.length)} deepest-rewind paths (1 per ${count(
              regex.pathStride
            )}). Grey prefixes are inherited through forks without re-running; red bars mark new work down to the mismatch.`
          )
        // Every path drawn: the black band is the selected step's own path.
        const every = { ...redos, report: { ...redos.report, regex: { ...regex, pathStride: 1 } } }
        const t = yield* atlasScene(atlasAt({ specimen: "redos" }))
        t.loaded("parses", every)
          .expectMount(FollowCurrentStep({ step: firstAbortStep(regex.frames), rows: regex.frames.length }))
          .expect(Locator.className("key-active"))
          .toHaveText("current step's path")
          .expect(byId("flame-note"))
          .toBeAbsent()
      })
    )

    it.effect(
      "captions a sampled run that kept its match as buckets showing the match or their deepest rewind: /a?a?a?a?a?a?b|aaaaaaa?$/",
      () =>
        Effect.gen(function* () {
          const run = yield* parse(redosWith("a?a?a?a?a?a?b|aaaaaaa?$", "aaaaaa")).pipe(
            Effect.provide(ParseEngine.layerInline)
          )
          const regex = run.report.regex!
          assert.isTrue(regex.matched)
          assert.isAbove(regex.pathStride, 1)
          assert.isTrue(regex.paths.some((path) => path.matched))
          const s = yield* atlasScene(atlasAt({ specimen: "redos" }))
          s.loaded("parses", run)
            .expectMount(FollowCurrentStep({ step: firstAbortStep(regex.frames), rows: regex.frames.length }))
            .expect(byId("flame-note"))
            .toHaveText(
              `Showing ${count(regex.paths.length)} of ${count(run.report.telemetry.branches)} paths (buckets of up to ${count(
                regex.pathStride
              )}): each bucket shows the match if it contains one, otherwise its deepest rewind. Grey prefixes are inherited through forks without re-running; green marks the match and red marks work down to a mismatch.`
            )
          // The same sample with no match kept is captioned as dead ends only.
          const dead = {
            ...run,
            report: {
              ...run.report,
              regex: { ...regex, paths: regex.paths.map((path) => ({ ...path, matched: false })) },
            },
          }
          const t = yield* atlasScene(atlasAt({ specimen: "redos" }))
          t.loaded("parses", dead)
            .expectMount(FollowCurrentStep({ step: firstAbortStep(regex.frames), rows: regex.frames.length }))
            .expect(byId("flame-note"))
            .toHaveText(
              `Showing ${count(regex.paths.length)} deepest-rewind paths (1 per ${count(
                regex.pathStride
              )}). Grey prefixes are inherited through forks without re-running; red bars mark new work down to the mismatch.`
            )
        })
    )

    it.effect("leaves the characters past a match unexamined, never a mismatch: /a/ on ab", () =>
      Effect.gen(function* () {
        const run = yield* parse(redosWith("a", "ab")).pipe(Effect.provide(ParseEngine.layerInline))
        const regex = run.report.regex!
        assert.isTrue(regex.matched)
        assert.strictEqual(regex.matchEnd, 1)
        const s = yield* atlasScene(atlasAt({ specimen: "redos" }))
        s.loaded("parses", run)
          .expectMount(FollowCurrentStep({ step: firstAbortStep(regex.frames), rows: regex.frames.length }))
          .expect(Locator.attr("data-cell", "0"))
          .toHaveAttribute("class", /\bcell-matched\b/)
          .expect(Locator.attr("data-cell", "1"))
          .toHaveAttribute("class", /\bcell-idle\b/)
          .expect(Locator.className("cell-mismatch"))
          .toBeAbsent()
      })
    )

    it('fixes only a known exponential preset; a typed pattern is swapped for the linear preset, never "fixed"', () => {
      assert.deepStrictEqual(fixRegexAction("(a+)+$"), {
        label: "Fix Evil Regex → a+$",
        tone: "btn-sage",
        disabled: false,
      })
      assert.deepStrictEqual(fixRegexAction("(a|aa)+$"), {
        label: "Fix Evil Regex → a+$",
        tone: "btn-sage",
        disabled: false,
      })
      assert.deepStrictEqual(fixRegexAction("a+$"), { label: "Linear: a+$", tone: "btn-sage", disabled: true })
      assert.deepStrictEqual(fixRegexAction("b+$"), {
        label: "Load linear preset (a+$)",
        tone: "btn-load",
        disabled: false,
      })
    })

    it.effect("claims no overflow for a ten-row trace before the page measures it: /b|c|d|e|f/", () =>
      Effect.gen(function* () {
        const run = yield* parse(redosWith("b|c|d|e|f", "ab")).pipe(Effect.provide(ParseEngine.layerInline))
        const frames = run.report.regex!.frames
        assert.isAbove(frames.length, 8)
        assert.isAtMost(frames.length, TRACE_FIT_ROWS)
        const s = yield* atlasScene(atlasAt({ specimen: "redos" }))
        s.loaded("parses", run)
          .expectMount(FollowCurrentStep({ step: firstAbortStep(frames), rows: frames.length }))
          .expect(Locator.className("trace-row"))
          .toHaveCount(frames.length)
          // Only the mounted trace's own measure (scrollHeight past clientHeight) turns the fade and the cue on.
          .expect(Locator.className("trace-wrap"))
          .toHaveAttribute("data-overflow", "false")
      })
    )

    it.effect("draws the flame-strip, its capped verdict and the scaling chart, and fixes the regex", () =>
      Effect.gen(function* () {
        const { redos } = yield* BundledRuns
        const regex = redos.report.regex!
        const s = yield* atlasScene(atlasAt({ specimen: "redos" }))
        s.loaded("parses", redos)
          // The trace keeps its current row in view inside its own scroll box.
          .expectMount(FollowCurrentStep({ step: firstAbortStep(regex.frames), rows: regex.frames.length }))
          .expect(byId("run-status"))
          .toHaveAttribute("data-status", "capped")
          .expect(byId("verdict"))
          .toHaveText("No match found before the 2,048-path cap")
          .expect(Locator.attr("data-stat", "verdict"))
          .toHaveText("No match before 2,048-path cap")
          // The trace scrolls in a bounded box, and its footer says so.
          .expect(Locator.className("trace-wrap"))
          .toHaveAttribute("data-overflow", "true")
          .expect(byId("trace-cue"))
          .toHaveText(`${count(regex.frames.length)} steps · scroll for more`)
          // The log keeps its first frames: the trace's name says how many of the run's steps it holds.
          .expect(byId("rewind-trace"))
          .toHaveAttribute(
            "aria-label",
            regex.frameTotal > regex.frames.length
              ? `Rewind trace: first ${count(regex.frames.length)} of ${count(regex.frameTotal)} steps`
              : "Rewind trace: every fork and dead end"
          )
          .expect(stat("forks"))
          .toHaveText(count(redos.report.telemetry.forks))
          .expect(stat("dead-ends"))
          .toHaveText(count(redos.report.telemetry.branches - redos.report.telemetry.parses))
          .expect(Locator.className("plate-tabs"))
          .toHaveText("Rewind TraceLive Regex")
          // The matcher's quantifier sits pinned under the trace, its choose(2, …) lit by the run's quantifier forks.
          .expect(Locator.inside(byId("matcher-code"), Locator.className("is-active")))
          .toHaveCount(1)
          .expect(Locator.className("key-active"))
          .toHaveText("sampled path for current step")
          // The current step's row: a full-height carbon bar on a cobalt band.
          .expect(Locator.className("flame-active-bg"))
          .toHaveCount(1)
          .expect(Locator.text("SUBJECT STRING"))
          .toExist()
          .expect(Locator.text("fork 1"))
          .toBeAbsent()
          .expect(Locator.inside(byId("rewind-trace"), Locator.text("greedy")))
          .toExist()
          .expect(byId("parser-code"))
          .toBeAbsent()
          // The verdict and the stat strip announce the cap; no stamp over the flame strip repeats it.
          .expect(byId("cap-stamp"))
          .toBeAbsent()
          // The inspector opens on the first dead end: a real partition, a crimson action.
          .expect(byId("step-count"))
          .toHaveText(new RegExp(`^STEP ${firstAbortStep(regex.frames) + 1} / `))
          .expect(Locator.inside(byId("frame-inspector"), Locator.className("action-abort")))
          .toExist()
          .expect(Locator.attr("data-cell"))
          .toHaveCount(13)
          .expect(Locator.attr("data-path"))
          .toHaveCount(regex.paths.length)
          .expect(Locator.className("dot-active"))
          .toHaveCount(7)
          .expect(Locator.inside(byId("subject-length"), Locator.attr("data-length", "12")))
          .toHaveAttribute("aria-pressed", "true")
          .expect(Locator.className("trace-row"))
          .toHaveCount(regex.frames.length)
          .type(byId("step-scrubber"), "5")
          .expect(byId("step-count"))
          .toHaveText(/^STEP 6 \/ /)
          .expect(Locator.inside(byId("rewind-trace"), Locator.className("is-current")))
          .toHaveCount(1)
          .click(byId("step-next"))
          .expect(byId("step-count"))
          .toHaveText(/^STEP 7 \/ /)
          .click(Locator.inside(byId("rewind-trace"), Locator.attr("data-step", "2")))
          .expect(byId("step-count"))
          .toHaveText(/^STEP 3 \/ /)
          .expect(Locator.inside(byId("rewind-trace"), Locator.attr("aria-current", "step")))
          .toHaveAttribute("data-step", "2")
          .click(byId("step-first-abort"))
          .expect(byId("step-count"))
          .toHaveText(new RegExp(`^STEP ${firstAbortStep(regex.frames) + 1} / `))
          .click(byId("fix-regex"))
          .expect(byId("pattern-display"))
          .toHaveText("/a+$/")
          .expect(byId("fix-regex"))
          .toBeDisabled()
          .keepPending("parses")
      })
    )
  })

  it.effect("renders the not-found page, and runs nothing", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt("/nowhere") })
      s.expect(HtmlLocator.role("heading", { name: "Nothing here" }))
        .toExist()
        .expect(byId("atlas"))
        .toBeAbsent()
        .expect(byId("home-link"))
        .toHaveAttribute("href", "/")
      assert.deepStrictEqual(
        s.queryInfo.map((query) => query.args),
        [undefined]
      )
    })
  )

  it.effect("links home under a non-root base path, from any depth", () =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const previous = AppRoute.base()
        AppRoute.setBase("/forkparse/")
        return previous
      }),
      () =>
        Effect.gen(function* () {
          const route = AppRoute.parse("/forkparse/missing/child")
          assert.isTrue(Option.isSome(route) && route.value._tag === "NotFound")
          const s = yield* HtmlScene.make(AppNoDeps, { route: Option.getOrThrow(route) })
          s.expect(byId("home-link")).toHaveAttribute("href", "/forkparse/")
        }),
      (previous) => Effect.sync(() => AppRoute.setBase(previous))
    )
  )

  describe("plate geometry", () => {
    it.effect("places leaves under their tokens, left to right, and phrases over their children", () =>
      Effect.gen(function* () {
        const { telescopeHat } = yield* BundledRuns
        const report = telescopeHat.report
        const tokens = report.tokens.map((token) => token.text)
        for (const reading of report.readings) {
          const layout = layoutTree(reading.tree, tokens)
          const leaves = layout.placed.filter((item) => item.node.children.length === 0)
          assert.lengthOf(leaves, tokens.length)
          for (let i = 1; i < leaves.length; i++) assert.isAbove(leaves[i]!.x, leaves[i - 1]!.x)
          for (const item of layout.placed) {
            assert.isAtLeast(item.x, 0)
            assert.isAtMost(item.x, layout.width)
            assert.isAtMost(item.y, layout.leafY)
            const parent = layout.placed.find((other) => other.key === item.parent)
            if (parent !== undefined) assert.isBelow(parent.y, item.y)
          }
        }
        // The readings share the sentence and the subject; they differ where the PPs attach.
        const shared = sharedKeys(report.readings)
        assert.isTrue(shared.has(nodeKey(report.readings[0]!.tree)))
        assert.isBelow(shared.size, layoutTree(report.readings[0]!.tree, tokens).placed.length)
      })
    )

    it.effect("keeps every choose() badge more than 4px clear of every vertical stem on 1 + 2 * 3 + 4", () =>
      Effect.gen(function* () {
        const { precedence } = yield* BundledRuns
        const report = precedence.report
        const tokens = report.tokens.map((token) => token.text)
        const shared = sharedKeys(report.readings)
        assert.lengthOf(report.readings, 5)
        let badges = 0
        for (const [index, reading] of report.readings.entries()) {
          const layout = layoutTree(reading.tree, tokens)
          const stems = stemsOf(layout, bracketsOf(layout))
          for (const badge of forkBadges(layout, stems, shared, reading.value !== null)) {
            badges++
            assert.isAtLeast(badge.x, 0)
            assert.isAtMost(badge.x + badge.width, layout.width)
            for (const stem of stems) {
              // Only a stem that runs beside the badge can crowd it.
              if (stem.y2 <= badge.y || stem.y1 >= badge.y + badge.height) continue
              const gap = stem.x < badge.x ? badge.x - stem.x : stem.x - (badge.x + badge.width)
              // 5 drawing units: still more than 4px once a 390px phone scales the 420-unit drawing to fit.
              assert.isAtLeast(
                gap,
                5,
                `reading ${index + 1}: the badge of ${badge.key} sits ${gap}px from a stem at x ${stem.x}`
              )
            }
          }
        }
        assert.isAbove(badges, 0)
      })
    )

    it.effect("draws one compare arc per phrase the next reading attaches elsewhere", () =>
      Effect.gen(function* () {
        const { telescope } = yield* BundledRuns
        const [vp, np] = telescope.report.readings
        const tokens = telescope.report.tokens.map((token) => token.text)
        const arcs = compareArcs(layoutTree(vp!.tree, tokens), vp!, np!)
        assert.lengthOf(arcs, 1)
        assert.strictEqual(arcs[0]!.phrase, "with the telescope")
        assert.deepStrictEqual(compareArcs(layoutTree(vp!.tree, tokens), vp!, vp!), [])
      })
    )

    it("keeps every bracket bar between its parent's label and its children's, however deep the tree", () =>
      Effect.gen(function* () {
        const { precedenceFixed } = yield* BundledRuns
        const reading = precedenceFixed.report.readings[0]!
        const tokens = precedenceFixed.report.tokens.map((token) => token.text)
        const layout = layoutTree(reading.tree, tokens)
        for (const parent of layout.placed) {
          const kids = layout.placed.filter((item) => item.parent === parent.key)
          if (kids.length < 2) continue
          const tops = kids.map((kid) => (kid.node.children.length === 0 ? layout.leafY - 34 : kid.y - 15))
          const bar = barYOf(parent.y, tops)
          assert.isAbove(bar, parent.y, parent.key)
          assert.isBelow(bar, Math.min(...tops), parent.key)
        }
        // Even when a child sits barely below its parent, the bar stays between them.
        assert.isAbove(barYOf(100, [110]), 100)
        assert.isBelow(barYOf(100, [110]), 110)
      }))

    it("gives a long word a wider column, and never scales a short expression past life size", () => {
      const { centres, width } = columnsOf(["I", "telescope", "a"])
      assert.isAbove(centres[2]! - centres[1]!, centres[1]! - centres[0]! - 1e-9 - 60)
      assert.strictEqual(width, 420)
      const wide = columnsOf(Array.from({ length: 16 }, () => "telescope"))
      assert.isAbove(wide.width, 420)
    })

    it("maps a frame to the drawn path that holds its true ordinal, and lands on the first abort", () => {
      const frames: ReadonlyArray<Frame> = [
        { step: 0, kind: "resume", op: "quantifier", pathIndex: 0, pos: 1, label: "a+", alt: 0, partition: "(a" },
        { step: 1, kind: "abort", op: "abort", pathIndex: 0, pos: 2, label: "'!' ≠ 'a'", alt: 0, partition: "(aa" },
        { step: 2, kind: "resume", op: "quantifier", pathIndex: 1, pos: 2, label: "a+", alt: 1, partition: "(aa" },
        { step: 3, kind: "abort", op: "abort", pathIndex: 1, pos: 2, label: "'!' ≠ $", alt: 0, partition: "(aa)" },
        { step: 4, kind: "resume", op: "alternation", pathIndex: 70, pos: 0, label: "a|aa", alt: 1, partition: "(" },
      ]
      const every = [0, 1].map((pathIndex) => ({ pathIndex, end: 2, fork: 1, partition: "", matched: false }))
      assert.deepStrictEqual(
        frames.slice(0, 4).map((frame) => pathForFrame(every, frame, 1)),
        [0, 0, 1, 1]
      )
      // Sampled 1 per 64: path 70 is drawn by the row for paths 64–127, whichever of them rewound deepest.
      const sampled = [3, 101, 128].map((pathIndex) => ({ pathIndex, end: 2, fork: 0, partition: "", matched: false }))
      assert.strictEqual(pathForFrame(sampled, frames[4]!, 64), 1)
      assert.deepStrictEqual(
        frames.slice(0, 4).map((frame) => pathForFrame(sampled, frame, 64)),
        [0, 0, 0, 0]
      )
      assert.strictEqual(firstAbortStep(frames), 1)
      assert.strictEqual(resolveStep(frames, -1), 1, "no step chosen: the first k.abort()")
      assert.strictEqual(resolveStep(frames, 3), 3)
      assert.strictEqual(resolveStep(frames, 99), 4)
      const g = flameGeometry("aaaaaaaaaaaa!", 40)
      assert.strictEqual(g.cells, 13)
      assert.isAtLeast(g.bar, 5)
    })
  })
})

// ---------------------------------------------------------------------------
// The Live Grammar editor
// ---------------------------------------------------------------------------

const spaced = (text: string) => text.replace(/\s+/g, " ").trim()

const editorProps = (overrides: Partial<LiveGrammarEditorProps> = {}): LiveGrammarEditorProps => ({
  file: "telescope.lexicon",
  kind: "Lexicon",
  bundled: telescopeLexicon,
  initialSource: telescopeLexicon,
  ran: telescopeLexicon,
  failure: null,
  running: false,
  note: "",
  language: "lexicon",
  stripTrailingNewlines: false,
  ...overrides,
})

it.effect("the Live Grammar marks an edit, runs the draft, and resets to the bundled text", () =>
  Effect.gen(function* () {
    const draft = `${telescopeLexicon}\nzeppelin: NN`
    const s = yield* HtmlScene.make(LiveGrammarEditor, editorProps())
    s.expectMount(RestoreDraft({ source: telescopeLexicon }))
      .expect(byId("dirty-badge"))
      .toHaveText("Default preset")
      .expect(byId("reset-grammar"))
      .toBeDisabled()
      .expect(byId("run-grammar"))
      .toHaveText("Run grammar")
      // The preset already ran: Run grammar waits for an edit.
      .expect(byId("run-grammar"))
      .toBeDisabled()
      .expect(Locator.className("editor-num"))
      .toHaveCount(telescopeLexicon.split("\n").length)
      // The highlighted layer holds exactly the field's text, under it, hidden from assistive tech.
      .expect(Locator.className("editor-highlight"))
      .toHaveAttribute("aria-hidden", "true")
      // (`toHaveText` compares whitespace-normalized text; the SSR test checks the exact text.)
      .expect(Locator.className("editor-highlight"))
      .toHaveText(spaced(telescopeLexicon))
      .expect(Locator.inside(Locator.className("editor-highlight"), Locator.className("tok-tag")))
      .toExist()
      .expect(Locator.inside(Locator.className("editor-highlight"), Locator.className("tok-comment")))
      .toExist()
      .type(byId("grammar-source"), draft)
      .expect(Locator.className("editor-highlight"))
      .toHaveText(spaced(draft))
      .expectMount(RestoreDraft({ source: draft }))
      .expect(byId("dirty-badge"))
      .toHaveText("Edited · not run")
      .expect(byId("run-grammar"))
      .toBeDisabled(false)
      .click(byId("run-grammar"))
      .emitted(LiveGrammarEditorEvents.RequestedRun({ source: draft }))
      .props((props) => ({ ...props, ran: draft, running: true }))
      .expect(byId("dirty-badge"))
      .toHaveText("Running yours")
      .expect(byId("run-grammar"))
      .toHaveText("Running…")
      .expect(byId("run-grammar"))
      .toBeDisabled()
      // Once the draft has run, running it again would change nothing.
      .props((props) => ({ ...props, running: false }))
      .expect(byId("run-grammar"))
      .toHaveText("Run grammar")
      .expect(byId("run-grammar"))
      .toBeDisabled()
      .click(byId("reset-grammar"))
      .emitted(LiveGrammarEditorEvents.RequestedReset())
      .expectMount(RestoreDraft({ source: telescopeLexicon }))
      .expect(byId("dirty-badge"))
      .toHaveText("Default preset")
  })
)

it.effect("the Live Regex ignores a trailing line break: no edit, no run, and Run sends the pattern without it", () =>
  Effect.gen(function* () {
    const pattern = "(a+)+$"
    const props = editorProps({
      language: "regex",
      kind: "Regular expression",
      bundled: pattern,
      initialSource: pattern,
      ran: pattern,
      stripTrailingNewlines: true,
    })
    const s = yield* HtmlScene.make(LiveGrammarEditor, props)
    s.expectMount(RestoreDraft({ source: pattern }))
      .type(byId("grammar-source"), `${pattern}\n`)
      .expectMount(RestoreDraft({ source: `${pattern}\n` }))
      // The pattern that would run is the preset that already ran: nothing to run, nothing edited.
      .expect(byId("dirty-badge"))
      .toHaveText("Default preset")
      .expect(byId("run-grammar"))
      .toBeDisabled()
      .expect(byId("reset-grammar"))
      .toBeDisabled()
      .type(byId("grammar-source"), "(a+)+b\r\n\n")
      .expectMount(RestoreDraft({ source: "(a+)+b\r\n\n" }))
      .expect(byId("dirty-badge"))
      .toHaveText("Edited · not run")
      .expect(byId("run-grammar"))
      .toBeDisabled(false)
      .click(byId("run-grammar"))
      .emitted(LiveGrammarEditorEvents.RequestedRun({ source: "(a+)+b" }))
    // A lexicon keeps its line breaks: a trailing one is an edit there.
    const lexicon = yield* HtmlScene.make(LiveGrammarEditor, editorProps())
    lexicon
      .expectMount(RestoreDraft({ source: telescopeLexicon }))
      .type(byId("grammar-source"), `${telescopeLexicon}\n`)
      .expectMount(RestoreDraft({ source: `${telescopeLexicon}\n` }))
      .expect(byId("dirty-badge"))
      .toHaveText("Edited · not run")
      .expect(byId("run-grammar"))
      .toBeDisabled(false)
  })
)

it.effect("the Live Grammar pins a diagnostic to its line", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(
      LiveGrammarEditor,
      editorProps({ failure: { message: 'Unknown tag "XX" for "dog"', line: 3 } })
    )
    s.expectMount(RestoreDraft({ source: telescopeLexicon }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText('LINE 3 Unknown tag "XX" for "dog"')
      // The run that failed is the one shown: the status says so, never "Running yours".
      .expect(byId("dirty-badge"))
      .toHaveText("Syntax error")
      .expect(Locator.className("is-error"))
      .toHaveCount(1)
      .expect(Locator.className("is-error"))
      .toHaveText("3")
    // A failure no line of the text caused (the subject over its limit) is a run error, never a syntax error.
    const unplaced = yield* HtmlScene.make(
      LiveGrammarEditor,
      editorProps({ failure: { message: "At most 32 input characters", line: null } })
    )
    unplaced
      .expectMount(RestoreDraft({ source: telescopeLexicon }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText("DIAGNOSTIC At most 32 input characters")
      .expect(byId("dirty-badge"))
      .toHaveText("Run error")
      .expect(Locator.className("is-error"))
      .toBeAbsent()
    const pinned = yield* HtmlScene.make(
      LiveGrammarEditor,
      editorProps({ failure: { message: "Unclosed group: add )", line: 1 } })
    )
    pinned
      .expectMount(RestoreDraft({ source: telescopeLexicon }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText("LINE 1 Unclosed group: add )")
      .expect(byId("dirty-badge"))
      .toHaveText("Syntax error")
  })
)

it.effect("the Live Grammar indents with Tab, and lets Escape then Tab move focus on", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(
      LiveGrammarEditor,
      editorProps({ bundled: "a: NN", initialSource: "a: NN", ran: "a: NN" })
    )
    s.expectMount(RestoreDraft({ source: "a: NN" }))
      .keydown(byId("grammar-source"), "Tab", { selectionStart: 0, selectionEnd: 0 })
      .expectDefaultPrevented()
      .expectExact(placeCaret(2))
      .resolve(HtmlCommand.Select, { found: true })
      .expect(byId("grammar-source"))
      .toHaveValue("  a: NN")
      .expect(byId("dirty-badge"))
      .toHaveText("Edited · not run")
      // A selection is replaced by the indent.
      .keydown(byId("grammar-source"), "Tab", { selectionStart: 2, selectionEnd: 7 })
      .expectExact(placeCaret(4))
      .resolve(HtmlCommand.Select, { found: true })
      .expect(byId("grammar-source"))
      .toHaveValue("    ")
      // Shift+Tab, and Tab after Escape, leave the field as the browser would.
      .keydown(byId("grammar-source"), "Tab", { shift: true, selectionStart: 0, selectionEnd: 0 })
      .expectDefaultPrevented(false)
      .expectIgnored()
      .keydown(byId("grammar-source"), "Escape")
      .keydown(byId("grammar-source"), "Tab", { selectionStart: 0, selectionEnd: 0 })
      .expectDefaultPrevented(false)
      .expectIgnored()
      .expect(byId("grammar-source"))
      .toHaveValue("    ")
      // Back in the field, Tab indents again.
      .focus(byId("grammar-source"))
      .keydown(byId("grammar-source"), "Tab", { selectionStart: 4, selectionEnd: 4 })
      .expectExact(placeCaret(6))
      .resolve(HtmlCommand.Select, { found: true })
      .expect(byId("grammar-source"))
      .toHaveValue("      ")
  })
)

it.effect("the Live Grammar highlights a grammar and a pattern in their own inks", () =>
  Effect.gen(function* () {
    const grammar = "E -> E '+' E | num"
    const bnf = yield* HtmlScene.make(
      LiveGrammarEditor,
      editorProps({ language: "bnf", bundled: grammar, initialSource: grammar, ran: grammar, kind: "BNF grammar" })
    )
    bnf
      .expectMount(RestoreDraft({ source: grammar }))
      .expect(Locator.inside(Locator.className("editor-highlight"), Locator.className("tok-rule")))
      .toHaveCount(3)
      .expect(Locator.inside(Locator.className("editor-highlight"), Locator.className("tok-fork")))
      .toHaveText("|")
    const regex = yield* HtmlScene.make(
      LiveGrammarEditor,
      editorProps({
        language: "regex",
        bundled: "(a+)+$",
        initialSource: "(a+)+$",
        ran: "(a+)+$",
        kind: "Regular expression",
      })
    )
    regex
      .expectMount(RestoreDraft({ source: "(a+)+$" }))
      .expect(Locator.inside(Locator.className("editor-highlight"), Locator.className("tok-fork")))
      .toHaveCount(2)
  })
)

// ---------------------------------------------------------------------------
// Plays of the whole app
// ---------------------------------------------------------------------------

const play = HtmlPlay.make(App, Router.props(AppRoute))

it.layer(appAt("/"), { buildPerTest: true, timeout: 120_000 })("App as a Play", (it) => {
  it.effect("goes back and forward through specimen and plate changes, as the browser's buttons do", () =>
    Effect.gen(function* () {
      const p = yield* play
      const router = yield* Router.Router
      yield* p.expect(byId("run-status")).toHaveAttribute("data-status", "settled")
      yield* p.click(plateTab("grammar"))
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "readings" })
      yield* p.expect(byId("grammar-source")).toExist()
      yield* p.click(specimenTab("redos"))
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "telescope" })
      yield* p.expect(byId("run-status")).toHaveAttribute("data-status", "capped")
      assert.strictEqual(router.location().url, "/?specimen=redos&plate=grammar")
      yield* router.back
      yield* p.expect(byId("parse-count")).toHaveText("2 valid parses")
      yield* p.expect(plateTab("grammar")).toHaveAttribute("aria-selected", "true")
      yield* router.back
      yield* p.expect(plateTab("readings")).toHaveAttribute("aria-selected", "true")
      assert.strictEqual(router.location().url, "/")
      yield* router.forward
      yield* p.expect(plateTab("grammar")).toHaveAttribute("aria-selected", "true")
      yield* router.forward
      yield* p.expect(byId("run-status")).toHaveAttribute("data-status", "capped")
      assert.strictEqual(p.root.head().title, "ReDoS · forkparse")
    })
  )

  it.effect("shows a built-in ReDoS preset in the Live Regex as the default, not as yours", () =>
    Effect.gen(function* () {
      const p = yield* play
      const field = HtmlLocator.role("textbox", { name: "Regular expression" })
      yield* p.click(plateTab("grammar"))
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "readings" })
      yield* p.click(specimenTab("redos"))
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "telescope" })
      yield* p.expect(byId("dirty-badge")).toHaveText("Default preset")
      for (const [preset, pattern] of [
        ["fixed", "a+$"],
        ["overlap", "(a|aa)+$"],
      ] as const) {
        yield* p.click(Locator.attr("data-preset", preset))
        yield* p.expect(field).toHaveValue(pattern)
        yield* p.expect(byId("dirty-badge")).toHaveText("Default preset")
        yield* p.expect(byId("reset-grammar")).toBeDisabled()
      }
    })
  )

  it.effect("resets an edit of the Fixed preset to Fixed, never back to the first preset", () =>
    Effect.gen(function* () {
      const p = yield* play
      const field = HtmlLocator.role("textbox", { name: "Regular expression" })
      yield* p.click(plateTab("grammar"))
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "readings" })
      yield* p.click(specimenTab("redos"))
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "telescope" })
      yield* p.click(Locator.attr("data-preset", "fixed"))
      yield* p.expect(field).toHaveValue("a+$")
      yield* p.type(byId("grammar-source"), "a+b$")
      yield* p.expect(byId("dirty-badge")).toHaveText("Edited · not run")
      yield* p.click(byId("reset-grammar"))
      yield* p.expect(field).toHaveValue("a+$")
      yield* p.expect(byId("dirty-badge")).toHaveText("Default preset")
      yield* p.expect(byId("pattern-display")).toHaveText("/a+$/")
      yield* p
        .expect(Locator.inside(byId("regex-preset"), Locator.attr("data-preset", "fixed")))
        .toHaveAttribute("aria-pressed", "true")
    })
  )

  it.effect("reselecting the same preset after running a custom edit refreshes the editor text cleanly", () =>
    Effect.gen(function* () {
      const p = yield* play
      const field = HtmlLocator.role("textbox", { name: "Regular expression" })
      yield* p.click(plateTab("grammar"))
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "readings" })
      yield* p.click(specimenTab("redos"))
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "telescope" })
      yield* p.click(Locator.attr("data-preset", "fixed"))
      yield* p.expect(field).toHaveValue("a+$")
      yield* p.type(byId("grammar-source"), "a")
      yield* p.click(byId("run-grammar"))
      yield* p.expect(byId("pattern-display")).toHaveText("/a/")
      yield* p.expect(byId("dirty-badge")).toHaveText("Running yours")
      // Reselecting Fixed refreshes BOTH the run and the editor field back to a+$.
      yield* p.click(Locator.attr("data-preset", "fixed"))
      yield* p.expect(field).toHaveValue("a+$")
      yield* p.expect(byId("dirty-badge")).toHaveText("Default preset")
      yield* p.expect(byId("run-grammar")).toBeDisabled()
      yield* p.expect(byId("pattern-display")).toHaveText("/a+$/")
    })
  )

  it.effect("keeps each specimen's grammar draft alive across plates and specimens", () =>
    Effect.gen(function* () {
      const p = yield* play
      const draft = `${telescopeLexicon}\nzeppelin: NN`
      const field = HtmlLocator.role("textbox", { name: "Lexicon" })
      yield* p.click(plateTab("grammar"))
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "readings" })
      yield* p.type(byId("grammar-source"), draft)
      yield* p.expect(byId("dirty-badge")).toHaveText("Edited · not run")
      yield* p.click(plateTab("readings"))
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "grammar" })
      yield* p.expect(byId("grammar-source")).toBeAbsent()
      yield* p.click(plateTab("grammar"))
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "readings" })
      yield* p.expect(field).toHaveValue(draft)
      // Another specimen has its own editor, on its own text.
      yield* p.click(specimenTab("redos"))
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "telescope" })
      yield* p.expect(HtmlLocator.role("textbox", { name: "Regular expression" })).toHaveValue("(a+)+$")
      yield* p.expect(byId("dirty-badge")).toHaveText("Default preset")
      yield* p.click(specimenTab("telescope"))
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "redos" })
      yield* p.expect(field).toHaveValue(draft)
      yield* p.expect(byId("dirty-badge")).toHaveText("Edited · not run")
    })
  )
})

/**
 * A session: phrases, a reading, the brackets, another specimen, a grammar, and Back. (It stays on the readings plate:
 * a kept-alive editor's unmount is ordered by the render schedule, which this test varies on purpose.)
 */
const session = (flush: TestHost.Flush) =>
  Effect.gen(function* () {
    const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
    yield* p.expect(byId("run-status")).toHaveAttribute("data-status", "settled")
    yield* p.click(Locator.attr("data-phrase", "in the park"))
    yield* p.expect(byId("parse-count")).toHaveText("5 valid parses")
    yield* p.click(byId("next-reading"))
    yield* p.expect(byId("reading-index")).toHaveText("2 / 5")
    yield* p.click(byId("toggle-brackets"))
    yield* p.expect(Locator.className("ledger-bracket")).toHaveCount(5)
    yield* p.click(specimenTab("precedence"))
    yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "telescope" })
    yield* p.expect(byId("parse-count")).toHaveText("5 valid parses")
    yield* p.click(Locator.attr("data-variant", "fixed"))
    yield* p.expect(byId("parse-count")).toHaveText("1 valid parse")
    const router = yield* Router.Router
    yield* router.back
    // Back on the telescope: its five readings, from the first.
    yield* p.expect(byId("reading-index")).toHaveText("1 / 5")
    const log = p.root.log()
    // Entry numbers follow the order entries were logged in, which a render that ran earlier or later changes.
    return TestHost.formatTimeline(log).replace(/#\d+/g, "#")
  }).pipe(Effect.scoped, Effect.provide(appAt("/", { flush })))

it.effect(
  "logs the same timeline wherever the render runs",
  () =>
    Effect.gen(function* () {
      const timeline = yield* session("queued")
      assert.match(timeline, /\(dom click\)/)
      for (const flush of ["first", "last", { seed: 1 }, { seed: 2 }] as const) {
        assert.strictEqual(yield* session(flush), timeline, JSON.stringify(flush))
      }
    }),
  { timeout: 120_000 }
)
