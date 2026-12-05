import { Router, Subscription } from "@effect/ui"
import { Dialog, Tabs } from "@effect/ui-kit"
import { HtmlPlay } from "@effect/ui/html/testing"
import { Locator, Story, TestHost } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"

// @vitest-environment happy-dom
/**
 * The console's `update`, message by message, with the `Race` query's results given by the test: what each control
 * changes, which race it asks for, what the URL records, how a replay steps, and what Back restores. Then a whole
 * session as a Play, whose log is the same wherever the renders fall and replays to the same Models in every
 * instance it mounted.
 */
import { CodeReel } from "#components/CodeReel"
import { LivePrEditor } from "#components/LivePrEditor"
import { BusFollow } from "#components/PacketBusDeck"
import { RaceFailed } from "#domain/Race"
import { scenarioMeta } from "#domain/Scenarios"

import {
  activeSourceOf,
  App,
  AppNoDeps,
  playbackFor,
  premiseText,
  prStateText,
  requestOf,
  searchOf,
  shownOf,
  statusOf,
  tallyText,
} from "../src/App.ts"
import { AppMessage } from "../src/AppMessage.ts"
import { AppRoute } from "../src/routes.ts"
import { bundledSource, RaceEngine } from "../src/services/RaceEngine.ts"
import { ForkraceWebMcp } from "../src/webmcp/forkrace-web-mcp.ts"
import { appAt, BundledRaces, labAt, LeavePanel, race, requestFor, restoredModel } from "./fixtures.ts"

type LabRoute = Extract<AppRoute, { readonly _tag: "Lab" }>

/** The console's route at `search`. */
const labRoute = (search: Record<string, string> = {}): LabRoute => {
  const route = labAt(search)
  if (route._tag !== "Lab") throw new Error(`Not the console: ${JSON.stringify(search)}`)
  return route
}

/** What the page issues for a tape or PR change: the search patched as a new history entry, so Back undoes it. */
const pushSearch = (route: LabRoute, patch: Partial<LabRoute["search"]>) =>
  Router.patchSearch(AppRoute, route, patch, { history: "push" })

type Steps = Story.Steps<typeof AppNoDeps>

/** What the page shows for the tape and PR its route is on. */
const shownIn = (s: Steps) => {
  const { pr, tape } = searchOf(s.model.route)
  return shownOf(s.queries, tape, pr, activeSourceOf(s.model, tape, pr))
}

const playbackIn = (s: Steps) => playbackFor(s.model, s.queries)

/** The replay clock's key at the current step. */
const replayKey = (s: Steps) => Subscription.keyOf("replay", s.model.tick ?? -1)

it.layer(Layer.mergeAll(BundledRaces.layer, RaceEngine.layerInline), { timeout: 120_000, excludeTestServices: true })(
  "App story",
  (it) => {
    const start = (search: Record<string, string> = {}) =>
      Effect.gen(function* () {
        const races = yield* BundledRaces
        const s = yield* Story.make(AppNoDeps, { route: labAt(search) })
        return { s, races }
      })

    describe("the race", () => {
      it.effect("asks for the checkout PR as written, and lands on the double charge at its last step", () =>
        Effect.gen(function* () {
          const { races, s } = yield* start()
          assert.deepStrictEqual(requestOf(s.model), requestFor("checkout", "buggy"))
          assert.deepStrictEqual(shownIn(s), { run: null, failure: null, waiting: true })
          assert.strictEqual(statusOf(shownIn(s)), "EXPLORING")
          s.loaded("race", races.checkoutBuggy)
          assert.strictEqual(statusOf(shownIn(s)), "ON AIR")
          const playback = playbackIn(s)
          assert.strictEqual(playback?.camera.verdictLabel, "2 CHARGES · $196.00")
          assert.strictEqual(playback?.tick, playback?.ticks)
          assert.deepStrictEqual(playback?.snapshot, playback?.camera.snapshot)
        })
      )

      it.effect("shows a failed edit's message and line, and no race but the draft's", () =>
        Effect.gen(function* () {
          const { races, s } = yield* start()
          s.loaded("race", races.checkoutBuggy)
          const source = "export default async function f(ctx, id) {\n  ctx.nope()\n}"
          s.send(AppMessage.RequestedRunEditor({ source }))
          assert.strictEqual(requestOf(s.model)?.source, source)
          s.loadFailed(
            "race",
            new RaceFailed({ message: "ExecutionFailure: TypeError: ctx.nope is not a function.", line: 2 })
          )
          const shown = shownIn(s)
          assert.deepStrictEqual(shown.failure, {
            message: "ExecutionFailure: TypeError: ctx.nope is not a function.",
            line: 2,
          })
          // Results are kept per request: the PR as written is not passed off as the draft's race.
          assert.isNull(shown.run)
          assert.isNull(playbackIn(s))
          assert.strictEqual(statusOf(shown), "FAILED")
          // A failed draft has no schedules: the tally says so instead of claiming to test.
          assert.strictEqual(tallyText(shown), "NO REPLAY")
          // Reset goes back to the PR as written, whose exploration is already known.
          s.send(AppMessage.RequestedResetEditor())
          assert.deepStrictEqual(requestOf(s.model), requestFor("checkout", "buggy"))
          s.loaded("race", races.checkoutBuggy)
          assert.strictEqual(statusOf(shownIn(s)), "ON AIR")
        })
      )

      it.effect("retries a failed draft as a fresh race, clearing the stale failure while it runs", () =>
        Effect.gen(function* () {
          const { races, s } = yield* start()
          s.loaded("race", races.checkoutBuggy)
          const source = "export default async function f(ctx, id) {\n  ctx.nope()\n}"
          s.send(AppMessage.RequestedRunEditor({ source }))
          const first = requestOf(s.model)
          assert.deepStrictEqual(first, requestFor("checkout", "buggy", source, 1))
          s.loadFailed(
            "race",
            new RaceFailed({ message: "ExecutionFailure: TypeError: ctx.nope is not a function.", line: 2 })
          )
          assert.strictEqual(statusOf(shownIn(s)), "FAILED")
          // Retry Run sends the same source again: a new attempt, so a new race rather than the cached failure.
          s.send(AppMessage.RequestedRunEditor({ source }))
          assert.deepStrictEqual(requestOf(s.model), requestFor("checkout", "buggy", source, 2))
          assert.notDeepEqual(requestOf(s.model), first)
          s.keepPending("race")
          assert.deepStrictEqual(shownIn(s), { run: null, failure: null, waiting: true })
          assert.strictEqual(statusOf(shownIn(s)), "EXPLORING")
          assert.strictEqual(tallyText(shownIn(s)), "TESTING…")
          s.loadFailed(
            "race",
            new RaceFailed({ message: "ExecutionFailure: TypeError: ctx.nope is not a function.", line: 2 })
          )
          assert.strictEqual(statusOf(shownIn(s)), "FAILED")
          // The PR as written is always attempt 0, however many edits ran before it.
          s.send(AppMessage.RequestedResetEditor())
          assert.deepStrictEqual(requestOf(s.model), requestFor("checkout", "buggy"))
          s.loaded("race", races.checkoutBuggy)
          assert.strictEqual(statusOf(shownIn(s)), "ON AIR")
        })
      )

      it.effect("never pairs one edit's race with another edit's source, even while the next one runs", () =>
        Effect.gen(function* () {
          const { races, s } = yield* start()
          s.loaded("race", races.checkoutBuggy)
          const editA = `${bundledSource.checkout.buggy}\n// edit A`
          const editB = `${bundledSource.checkout.buggy}\n// edit B`
          const runA = yield* race(requestFor("checkout", "buggy", editA))
          assert.strictEqual(runA.source, editA)
          s.send(AppMessage.RequestedRunEditor({ source: editA })).loaded("race", runA)
          assert.strictEqual(shownIn(s).run, runA)
          assert.strictEqual(statusOf(shownIn(s)), "ON AIR")
          s.send(AppMessage.RequestedRunEditor({ source: editB }))
          s.keepPending("race")
          // Edit A's trace stays in the query while B runs, but it is not B's: nothing is on air.
          assert.deepStrictEqual(shownIn(s), { run: null, failure: null, waiting: true })
          assert.strictEqual(statusOf(shownIn(s)), "EXPLORING")
          assert.strictEqual(tallyText(shownIn(s)), "TESTING…")
          assert.isNull(playbackIn(s))
          // A late answer for A, while B is the draft on screen, is still not B's.
          s.loaded("race", runA)
          assert.isNull(shownIn(s).run)
        })
      )

      it.effect("never draws one tape's cameras under another while the new tape's race is pending", () =>
        Effect.gen(function* () {
          const { races, s } = yield* start()
          s.loaded("race", races.checkoutBuggy)
            .send(AppMessage.SelectedTapeTab({ value: "search" }))
            .expectExact(pushSearch(labRoute(), { tape: "search", pr: "buggy" }))
            .resolve(Router.PatchSearch, "navigated")
            .send(AppMessage.ChangedRoute({ route: labAt({ tape: "search" }) }))
          s.keepPending("race")
          assert.deepStrictEqual(shownIn(s), { run: null, failure: null, waiting: true })
          assert.isNull(playbackIn(s))
          s.loaded("race", races.searchBuggy)
          assert.strictEqual(shownIn(s).run, races.searchBuggy)
        })
      )
    })

    describe("the broadcast bar and the PR desk", () => {
      it.effect("records the tape in the URL as a new history entry, and resets the selection when it lands", () =>
        Effect.gen(function* () {
          const { races, s } = yield* start()
          s.loaded("race", races.checkoutBuggy)
            .send(AppMessage.ClickedCamera({ index: 0 }))
            .send(AppMessage.ClickedFirstStep())
          assert.deepStrictEqual([s.model.camera, s.model.tick], [0, 0])
          s.send(AppMessage.SelectedTapeTab({ value: "checkout" }))
            .expectNone()
            .send(AppMessage.SelectedTapeTab({ value: "nowhere" }))
            .expectNone()
            .send(AppMessage.SelectedTapeTab({ value: "cart" }))
            .expectExact(pushSearch(labRoute(), { tape: "cart", pr: "buggy" }))
            .resolve(Router.PatchSearch, "navigated")
            .send(AppMessage.ChangedRoute({ route: labAt({ tape: "cart" }) }))
          assert.deepStrictEqual(
            [s.model.camera, s.model.schedule, s.model.tick, s.model.playing],
            [null, 0, null, false]
          )
          assert.deepStrictEqual(requestOf(s.model), requestFor("cart", "buggy"))
          s.loaded("race", races.cartBuggy)
        })
      )

      it.effect("applies the fix and goes back to the buggy PR through the URL, from the one fix button", () =>
        Effect.gen(function* () {
          const { races, s } = yield* start()
          s.loaded("race", races.checkoutBuggy)
            .send(AppMessage.ClickedRebreakPr())
            .expectNone()
            .send(AppMessage.ClickedApplyFix())
            .expectExact(pushSearch(labRoute(), { pr: "fixed" }))
            .resolve(Router.PatchSearch, "navigated")
            .send(AppMessage.ChangedRoute({ route: labAt({ pr: "fixed" }) }))
          assert.deepStrictEqual(requestOf(s.model), requestFor("checkout", "fixed"))
          s.loaded("race", races.checkoutFixed)
          assert.strictEqual(playbackIn(s)?.camera.verdict, "clean")
          s.send(AppMessage.ClickedApplyFix())
            .expectNone()
            .send(AppMessage.ClickedRebreakPr())
            .expectExact(pushSearch(labRoute({ pr: "fixed" }), { pr: "buggy" }))
            .resolve(Router.PatchSearch, "navigated")
            .send(AppMessage.ChangedRoute({ route: labAt() }))
            .loaded("race", races.checkoutBuggy)
          assert.strictEqual(searchOf(s.model.route).pr, "buggy")
        })
      )

      it.effect("opens every other tape on its buggy PR, never carrying a fix over from the last one", () =>
        Effect.gen(function* () {
          const { races, s } = yield* start()
          s.loaded("race", races.checkoutBuggy)
          for (const [from, to] of [
            ["checkout", "search"],
            ["search", "cart"],
            ["cart", "auth"],
            ["auth", "checkout"],
          ] as const) {
            const buggyRoute = labRoute(from === "checkout" ? {} : { tape: from })
            const fixedRoute = labRoute({ tape: from, pr: "fixed" })
            s.send(AppMessage.ClickedApplyFix())
              .expectExact(pushSearch(buggyRoute, { pr: "fixed" }))
              .resolve(Router.PatchSearch, "navigated")
              .send(AppMessage.ChangedRoute({ route: fixedRoute }))
              .loaded("race", races[`${from}Fixed`])
            assert.deepStrictEqual(searchOf(s.model.route), { tape: from, pr: "fixed" })
            s.send(AppMessage.SelectedTapeTab({ value: to }))
              .expectExact(pushSearch(fixedRoute, { tape: to, pr: "buggy" }))
              .resolve(Router.PatchSearch, "navigated")
              // The default PR is left out of the URL: the next tape's link carries no `pr` at all.
              .send(AppMessage.ChangedRoute({ route: labAt(to === "checkout" ? {} : { tape: to }) }))
            assert.deepStrictEqual(searchOf(s.model.route), { tape: to, pr: "buggy" })
            assert.deepStrictEqual(requestOf(s.model), requestFor(to, "buggy"))
            s.loaded("race", races[`${to}Buggy`])
          }
        })
      )

      it.effect("shows the fix hint only when asked, and hides it again on applying the fix or another tape", () =>
        Effect.gen(function* () {
          const { races, s } = yield* start()
          s.loaded("race", races.checkoutBuggy)
          assert.isFalse(s.model.hintOpen)
          s.send(AppMessage.ClickedHintToggle())
          assert.isTrue(s.model.hintOpen)
          s.send(AppMessage.ClickedHintToggle())
          assert.isFalse(s.model.hintOpen)
          s.send(AppMessage.ClickedHintToggle())
            .send(AppMessage.ClickedApplyFix())
            .expectExact(pushSearch(labRoute(), { pr: "fixed" }))
            .resolve(Router.PatchSearch, "navigated")
          assert.isFalse(s.model.hintOpen)
          s.send(AppMessage.ChangedRoute({ route: labAt({ pr: "fixed" }) }))
            .loaded("race", races.checkoutFixed)
            .send(AppMessage.ChangedRoute({ route: labAt() }))
            .loaded("race", races.checkoutBuggy)
            .send(AppMessage.ClickedHintToggle())
          assert.isTrue(s.model.hintOpen)
          s.send(AppMessage.ChangedRoute({ route: labAt({ tape: "cart" }) })).loaded("race", races.cartBuggy)
          assert.isFalse(s.model.hintOpen)
        })
      )

      it.effect("loads the gallery's whole document from All 10 Demos", () =>
        Effect.gen(function* () {
          const { races, s } = yield* start()
          s.loaded("race", races.checkoutBuggy)
            .send(AppMessage.ClickedDemosLink())
            .expectExact(Router.Load.make({ href: "/" }))
            .resolve(Router.Load, "navigated")
        })
      )

      it.effect("opens and closes the engine dialog, pausing a replay", () =>
        Effect.gen(function* () {
          const { races, s } = yield* start()
          s.loaded("race", races.checkoutBuggy).send(AppMessage.ClickedReplay())
          assert.isTrue(s.model.playing)
          s.send(AppMessage.RequestedOpenEngineDialog())
          assert.deepStrictEqual([s.model.engineOpen, s.model.playing], [true, false])
          s.send(AppMessage.RequestedCloseEngineDialog())
          assert.isFalse(s.model.engineOpen)
        })
      )

      it.effect("toggles Explain guide and inline ? topics mutually exclusively, pausing replay", () =>
        Effect.gen(function* () {
          const { races, s } = yield* start()
          s.loaded("race", races.checkoutBuggy).send(AppMessage.ClickedReplay())
          assert.isTrue(s.model.playing)
          assert.isFalse(s.model.explainGuide)
          assert.isNull(s.model.explainTopic)
          // Opening the X-ray guide pauses replay and activates the Escape subscription.
          s.send(AppMessage.ToggledExplainGuide())
          assert.deepStrictEqual([s.model.explainGuide, s.model.explainTopic, s.model.playing], [true, null, false])
          assert.include(s.subscriptions, Subscription.keyOf("explain-escape", true))
          // Opening an inline topic closes the X-ray guide.
          s.send(AppMessage.ToggledExplainTopic({ topic: "wall" }))
          assert.deepStrictEqual([s.model.explainGuide, s.model.explainTopic], [false, "wall"])
          // Clicking the same topic again closes it and drops the Escape subscription.
          s.send(AppMessage.ToggledExplainTopic({ topic: "wall" }))
          assert.deepStrictEqual([s.model.explainGuide, s.model.explainTopic], [false, null])
          assert.notInclude(s.subscriptions, Subscription.keyOf("explain-escape", true))
          // ClosedExplain dismisses any open guidance.
          s.send(AppMessage.ToggledExplainGuide()).send(AppMessage.ClosedExplain())
          assert.deepStrictEqual([s.model.explainGuide, s.model.explainTopic], [false, null])
        })
      )

      it("gives every scenario a complete, non-truncated premise naming the race and why single-run tests miss it", () => {
        for (const id of ["checkout", "search", "cart", "auth"] as const) {
          const premise = scenarioMeta[id].premise
          assert.notInclude(premise, "...")
          assert.notInclude(premise, "…")
          assert.match(premise, /tests?\b/i)
        }
      })
    })

    describe("the replay", () => {
      it.effect("plays the camera on program from t0, one step per beat, and stops at the last step", () =>
        Effect.gen(function* () {
          const { races, s } = yield* start()
          s.loaded("race", races.checkoutBuggy)
          const ticks = playbackIn(s)?.ticks ?? 0
          assert.strictEqual(ticks, 13)
          s.send(AppMessage.ClickedReplay())
          assert.deepStrictEqual([s.model.tick, s.model.playing, s.model.camera], [0, true, 1])
          assert.include(s.subscriptions, replayKey(s))
          for (let step = 1; step <= ticks; step++) {
            s.subscription(replayKey(s), AppMessage.Ticked())
            assert.strictEqual(s.model.tick, step)
          }
          assert.isFalse(s.model.playing)
          assert.notInclude(s.subscriptions, Subscription.keyOf("replay", ticks))
          // The page at the end of the replay is the camera's page.
          assert.deepStrictEqual(playbackIn(s)?.snapshot, playbackIn(s)?.camera.snapshot)
        })
      )

      it.effect("pauses and resumes where it stopped, and restarts from t0 once it has ended", () =>
        Effect.gen(function* () {
          const { races, s } = yield* start()
          s.loaded("race", races.checkoutBuggy).send(AppMessage.ClickedReplay())
          s.subscription(replayKey(s), AppMessage.Ticked()).subscription(replayKey(s), AppMessage.Ticked())
          s.send(AppMessage.ClickedPause())
          assert.deepStrictEqual([s.model.tick, s.model.playing], [2, false])
          assert.deepStrictEqual(
            s.subscriptions.filter((key) => key.startsWith("replay")),
            []
          )
          s.send(AppMessage.ClickedPlay())
          assert.deepStrictEqual([s.model.tick, s.model.playing], [2, true])
          s.send(AppMessage.ClickedLastStep())
          assert.deepStrictEqual([s.model.tick, s.model.playing], [13, false])
          s.send(AppMessage.ClickedPlay())
          assert.deepStrictEqual([s.model.tick, s.model.playing], [0, true])
        })
      )

      it.effect("steps, scrubs and jumps to a column, clamped to the schedule", () =>
        Effect.gen(function* () {
          const { races, s } = yield* start()
          s.loaded("race", races.checkoutBuggy).send(AppMessage.ClickedNextStep())
          assert.strictEqual(s.model.tick, 13)
          s.send(AppMessage.ClickedFirstStep()).send(AppMessage.ClickedPreviousStep())
          assert.strictEqual(s.model.tick, 0)
          s.send(AppMessage.ClickedNextStep()).send(AppMessage.ClickedNextStep())
          assert.strictEqual(s.model.tick, 2)
          s.send(AppMessage.MovedScrubber({ value: "7" }))
          assert.strictEqual(s.model.tick, 7)
          assert.strictEqual(playbackIn(s)?.event?.label, "ui.orderConfirmed → false")
          s.send(AppMessage.MovedScrubber({ value: "not a step" })).send(AppMessage.MovedScrubber({ value: "" }))
          assert.strictEqual(s.model.tick, 7)
          s.send(AppMessage.ClickedStepColumn({ tick: 99 }))
          assert.strictEqual(s.model.tick, 13)
          s.send(AppMessage.MovedScrubber({ value: "-4" }))
          assert.strictEqual(s.model.tick, 0)
        })
      )

      it.effect.prop(
        "keeps the playhead inside the schedule, whatever the transport is asked",
        {
          presses: Schema.Array(
            Schema.Union([
              Schema.Literals(["first", "back", "next", "last", "play", "pause", "replay", "tick"]),
              Schema.Struct({ scrub: Schema.String }),
              Schema.Struct({ column: Schema.Int }),
              Schema.Struct({ camera: Schema.Int.check(Schema.isBetween({ minimum: -2, maximum: 4 })) }),
            ])
          ),
        },
        ({ presses }) =>
          Effect.gen(function* () {
            const { checkoutBuggy } = yield* BundledRaces
            const s = Story.start(AppNoDeps, { route: labAt() })
            s.loaded("race", checkoutBuggy)
            for (const press of presses) {
              const message =
                typeof press === "string"
                  ? {
                      first: AppMessage.ClickedFirstStep(),
                      back: AppMessage.ClickedPreviousStep(),
                      next: AppMessage.ClickedNextStep(),
                      last: AppMessage.ClickedLastStep(),
                      play: AppMessage.ClickedPlay(),
                      pause: AppMessage.ClickedPause(),
                      replay: AppMessage.ClickedReplay(),
                      tick: AppMessage.Ticked(),
                    }[press]
                  : "scrub" in press
                    ? AppMessage.MovedScrubber({ value: press.scrub })
                    : "column" in press
                      ? AppMessage.ClickedStepColumn({ tick: press.column })
                      : AppMessage.ClickedCamera({ index: press.camera })
              s.send(message)
              const playback = playbackIn(s)
              assert.isNotNull(playback)
              if (playback === null) return
              if (s.model.tick !== null) assert.isTrue(s.model.tick >= 0 && s.model.tick <= playback.ticks)
              // A replay only runs while there is a step left to play.
              if (s.model.playing) assert.isBelow(playback.tick, playback.ticks)
            }
          }),
        { arbitrary: { runs: 60 } }
      )
    })

    describe("the multiviewer", () => {
      it.effect("puts a clicked camera on program at its last step, and a schedule variant inside it", () =>
        Effect.gen(function* () {
          const { races, s } = yield* start({ tape: "auth" })
          s.loaded("race", races.authBuggy).send(AppMessage.ClickedCamera({ index: 0 }))
          assert.strictEqual(playbackIn(s)?.camera.verdictLabel, "401 SESSION REVOKED")
          s.send(AppMessage.ClickedScheduleVariant({ index: 3 }))
          const playback = playbackIn(s)
          assert.deepStrictEqual([playback?.scheduleIndex, playback?.tick], [3, playback?.ticks])
          assert.strictEqual(playback?.run, races.authBuggy.report.cameras[0]?.schedules[3])
          s.send(AppMessage.ClickedCamera({ index: 1 }))
          assert.deepStrictEqual([s.model.camera, s.model.schedule], [1, 0])
          assert.strictEqual(playbackIn(s)?.camera.verdictLabel, "EXTRA REFRESHES")
        })
      )
    })

    describe("Edit Live", () => {
      it.effect("explores the user's draft as the PR, and the PR as written again on Reset", () =>
        Effect.gen(function* () {
          const { races, s } = yield* start()
          s.loaded("race", races.checkoutBuggy).send(AppMessage.ToggledEditLiveSwitch({ checked: true }))
          assert.isTrue(s.model.editing)
          const source = bundledSource.checkout.fixed
          s.send(AppMessage.RequestedRunEditor({ source }))
          assert.strictEqual(requestOf(s.model)?.source, source)
          const edited = yield* race(requestFor("checkout", "buggy", source))
          s.loaded("race", edited)
          assert.isTrue(shownIn(s).run?.edited)
          assert.strictEqual(shownIn(s).run?.report.incidents, 0)
          // The other variant still runs as written.
          s.send(AppMessage.ChangedRoute({ route: labAt({ pr: "fixed" }) }))
          assert.isNull(requestOf(s.model)?.source)
          s.loaded("race", races.checkoutFixed)
          s.send(AppMessage.ChangedRoute({ route: labAt() }))
          assert.strictEqual(requestOf(s.model)?.source, source)
          s.loaded("race", edited)
          s.send(AppMessage.RequestedResetEditor())
          assert.deepStrictEqual(requestOf(s.model), requestFor("checkout", "buggy"))
          s.loaded("race", races.checkoutBuggy)
          assert.isFalse(shownIn(s).run?.edited)
          // Done turns Edit Live off.
          s.send(AppMessage.ToggledEditLiveSwitch({ checked: false }))
          assert.isFalse(s.model.editing)
        })
      )

      it("badges an edit as the user's own, never as the bundled PR's approval or fix, and says what it tests", () => {
        for (const pr of ["buggy", "fixed"] as const) {
          assert.strictEqual(prStateText(pr, true), "YOUR EDIT")
          for (const tape of ["checkout", "search", "cart", "auth"] as const) {
            assert.strictEqual(premiseText(tape, pr, true), scenarioMeta[tape].editedPremise)
          }
        }
        assert.strictEqual(prStateText("fixed", false), "FIX APPLIED")
        assert.strictEqual(prStateText("buggy", false), "APPROVED · LGTM ✓")
        assert.strictEqual(premiseText("checkout", "buggy", false), scenarioMeta.checkout.premise)
        assert.strictEqual(
          premiseText("auth", "fixed", false),
          "Fixed PR: concurrent 401s share one in-flight refresh promise instead of spending the refresh token twice."
        )
        assert.strictEqual(
          premiseText("search", "buggy", true),
          "Edited autocomplete handler: testing your version of onQueryChange.ts under two overlapping keystrokes."
        )
      })

      it.effect(
        "treats exploring the PR's own text as exploring the PR as written, and retries a failed bundled PR with a fresh attempt",
        () =>
          Effect.gen(function* () {
            const { races, s } = yield* start({ tape: "cart" })
            s.loadFailed("race", new RaceFailed({ message: "Worker timeout", line: null }))
            assert.strictEqual(requestOf(s.model)?.attempt, 0)
            // Retrying the bundled PR emits a fresh non-zero attempt instead of sticking on cached attempt 0.
            s.send(AppMessage.RequestedRunEditor({ source: bundledSource.cart.buggy }))
            assert.isNull(s.model.edits.cart.buggy)
            assert.strictEqual(requestOf(s.model)?.attempt, 1)
            s.loaded("race", races.cartBuggy)
            assert.strictEqual(shownIn(s).run, races.cartBuggy)
            // Reset returns to cached attempt 0.
            s.send(AppMessage.RequestedResetEditor())
            assert.strictEqual(requestOf(s.model)?.attempt, 0)
            s.loaded("race", races.cartBuggy)
          })
      )
    })

    describe("restore", () => {
      it.effect("keeps the user's place and drops a running replay and an open dialog", () =>
        Effect.gen(function* () {
          const { races, s } = yield* start()
          s.loaded("race", races.checkoutBuggy)
            .send(AppMessage.ToggledEditLiveSwitch({ checked: true }))
            .send(AppMessage.ClickedReplay())
            .subscription(Subscription.keyOf("replay", 0), AppMessage.Ticked())
            .send(AppMessage.RequestedOpenEngineDialog())
            .send(AppMessage.ClickedPlay())
          const model = s.model
          assert.isTrue(model.engineOpen && model.playing)
          assert.deepStrictEqual(restoredModel(model, { route: model.route }), {
            ...model,
            playing: false,
            engineOpen: false,
          })
        })
      )
    })
  }
)

// ---------------------------------------------------------------------------
// The log: the same session wherever the renders fall, and each instance replays from it
// ---------------------------------------------------------------------------

const byId = (id: string) => Locator.attr("id", id)
const tapeTab = (tape: string) => Locator.inside(Locator.className("tape-tabs"), Locator.attr("data-tape", tape))
const camera = (id: string) => Locator.attr("data-camera", id)

/** A session: a camera switch, the fix applied, a draft in Edit Live, a trip to another tape and back, and Back. */
const session = (flush: TestHost.Flush) =>
  Effect.gen(function* () {
    const p = yield* HtmlPlay.make(App, Router.props(AppRoute))
    yield* p.expect(byId("schedule-tally")).toHaveText("ALL 6 TIMINGS")
    yield* p.click(camera("CAM 01"))
    yield* p.expect(camera("CAM 01")).toHaveAttribute("aria-pressed", "true")
    yield* p.click(byId("step-first"))
    yield* p.expect(byId("timecode")).toHaveText(/STEP\s*00 \/ 09/)
    yield* p.click(byId("apply-fix"))
    yield* p.expect(byId("pr-state")).toHaveText("FIX APPLIED")
    yield* p.click(byId("edit-live"))
    yield* p.type(byId("pr-source"), `${bundledSource.checkout.fixed}\n// a note`)
    yield* p.expect(byId("dirty-badge")).toHaveText("UNSAVED")
    yield* p.click(tapeTab("search"))
    yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "checkout" })
    yield* p.expect(byId("dirty-badge")).toHaveText("ORIGINAL")
    const router = yield* Router.Router
    yield* router.back
    yield* p.expect(byId("dirty-badge")).toHaveText("UNSAVED")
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
        ...pathsOf(LivePrEditor).map((path) => Story.fromLog(LivePrEditor, log, { path })),
        ...pathsOf(CodeReel).map((path) => Story.fromLog(CodeReel, log, { path })),
        ...pathsOf(BusFollow).map((path) => Story.fromLog(BusFollow, log, { path })),
        ...pathsOf(Tabs).map((path) => Story.fromLog(Tabs, log, { path })),
        ...pathsOf(Dialog).map((path) => Story.fromLog(Dialog, log, { path })),
        ...pathsOf(ForkraceWebMcp).map((path) => Story.fromLog(ForkraceWebMcp, log, { path })),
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
      assert.isAbove(pathsOf(LivePrEditor).length, 0)
      assert.isAbove(pathsOf(CodeReel).length, 0)
      assert.lengthOf(pathsOf(ForkraceWebMcp), 1)
      for (const replay of replays) assert.isUndefined(replay.divergence, replay.path)
    }),
  { timeout: 120_000 }
)
