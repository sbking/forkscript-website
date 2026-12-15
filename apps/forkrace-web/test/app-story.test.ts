import { Router, Subscription } from "@effect/ui"
import { Story } from "@effect/ui/testing"
import { assert, describe, layer } from "@effect/vitest"
import { Effect, Layer, Predicate, Schema } from "effect"

import { bundledSource } from "#domain/bundled-source"
import { comparisonOf } from "#domain/comparison"
import { scheduleKeyOf } from "#domain/playback"
import { RaceFailed } from "#domain/race"
import { scenarioMeta } from "#domain/scenario-catalog"
import { RaceEngine } from "#services/race-engine"

import { AppMessage } from "../src/app-message.ts"
import { playbackFor, premiseText, requestOf, shownOf, tallyText, fixedRequestOf } from "../src/app-state.ts"
import { AppNoDeps } from "../src/app.ts"
import { AppRoute, searchOf } from "../src/routes.ts"
import { BundledRaces, labAt, race, requestFor, required, restoredModel } from "./fixtures.ts"

type LabRoute = ReturnType<typeof labRoute>

const labRoute = (search: Record<string, string> = {}) => {
  const route = labAt(search)

  if (!Predicate.isTagged(route, "Lab")) {
    throw new Error(`Not the console: ${JSON.stringify(search)}`)
  }

  return route
}

const pushSearch = (route: LabRoute, patch: Partial<LabRoute["search"]>) =>
  Router.patchSearch(AppRoute, route, patch, { history: "push" })

type Steps = Story.Steps<typeof AppNoDeps>

const shownIn = (s: Steps) => shownOf(s.queries.race, requestOf(s.model))

const playbackIn = (s: Steps) => playbackFor(s.model, s.queries)

const replayKey = (s: Steps) => Subscription.keyOf("replay", s.model.tick ?? -1)

const start = (search: Record<string, string> = {}) =>
  Effect.gen(function* startSession() {
    const races = yield* BundledRaces
    const s = yield* Story.make(AppNoDeps, { route: labAt(search) })

    return { s, races }
  })

layer(Layer.mergeAll(BundledRaces.layer, RaceEngine.layerInline), { excludeTestServices: true })("App story", (it) => {
  describe("the race", () => {
    it.effect("asks for the checkout PR as written, and lands on the first double charge", () =>
      Effect.gen(function* checkAsksForTheCheckoutPRAsWrittenAnd() {
        const { races, s } = yield* start()
        assert.deepStrictEqual(requestOf(s.model), requestFor("checkout", "buggy"))
        assert.deepStrictEqual(shownIn(s), { run: null, failure: null, waiting: true })

        s.loaded("race", races.checkoutBuggy)

        const playback = playbackIn(s)
        assert.strictEqual(playback?.camera.verdictLabel, "2 CHARGES · $196.00")
        assert.strictEqual(playback?.tick, 9)
        assert.strictEqual(playback?.event?.line, 9)
      })
    )

    it.effect("shows a failed edit's message and line, and no race but the draft's", () =>
      Effect.gen(function* checkShowsAFailedEditSMessageAndLine() {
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

        assert.isNull(shown.run)
        assert.isNull(playbackIn(s))
        assert.isFalse(shown.waiting)

        assert.strictEqual(tallyText(shown), "No timings")

        s.send(AppMessage.RequestedResetEditor())
        assert.deepStrictEqual(requestOf(s.model), requestFor("checkout", "buggy"))
        s.loaded("race", races.checkoutBuggy)
      })
    )

    it.effect("retries a failed draft as a fresh race, clearing the stale failure while it runs", () =>
      Effect.gen(function* checkRetriesAFailedDraftAsAFreshRace() {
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

        s.send(AppMessage.RequestedRunEditor({ source }))
        assert.deepStrictEqual(requestOf(s.model), requestFor("checkout", "buggy", source, 2))
        assert.notDeepEqual(requestOf(s.model), first)
        s.keepPending("race")
        assert.deepStrictEqual(shownIn(s), { run: null, failure: null, waiting: true })

        assert.strictEqual(tallyText(shownIn(s)), "Exploring…")
        s.loadFailed(
          "race",
          new RaceFailed({ message: "ExecutionFailure: TypeError: ctx.nope is not a function.", line: 2 })
        )

        s.send(AppMessage.RequestedResetEditor())
        assert.deepStrictEqual(requestOf(s.model), requestFor("checkout", "buggy"))
        s.loaded("race", races.checkoutBuggy)
      })
    )

    it.effect("never pairs one edit's race with another edit's source, even while the next one runs", () =>
      Effect.gen(function* checkNeverPairsOneEditSRaceWithAnother() {
        const { races, s } = yield* start()
        s.loaded("race", races.checkoutBuggy)
        const editA = `${bundledSource.checkout.buggy}\n// edit A`
        const editB = `${bundledSource.checkout.buggy}\n// edit B`
        const runA = yield* race(requestFor("checkout", "buggy", editA))
        assert.strictEqual(runA.source, editA)
        s.send(AppMessage.RequestedRunEditor({ source: editA })).loaded("race", runA)
        assert.strictEqual(shownIn(s).run, runA)

        s.send(AppMessage.RequestedRunEditor({ source: editB }))
        s.keepPending("race")

        assert.deepStrictEqual(shownIn(s), { run: null, failure: null, waiting: true })

        assert.strictEqual(tallyText(shownIn(s)), "Exploring…")
        assert.isNull(playbackIn(s))

        s.loaded("race", runA)
        assert.isNull(shownIn(s).run)
      })
    )

    it.effect("never draws one tape's cameras under another while the new tape's race is pending", () =>
      Effect.gen(function* checkNeverDrawsOneTapeSCamerasUnderAnother() {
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

  describe("navigation and the code bench", () => {
    it.effect("records the tape in the URL as a new history entry, and resets the selection when it lands", () =>
      Effect.gen(function* checkRecordsTheTapeInTheURLAsA() {
        const { races, s } = yield* start()
        s.loaded("race", races.checkoutBuggy)
          .send(AppMessage.SelectedCamera({ cameraId: "CAM 01" }))
          .send(AppMessage.ClickedFirstStep())
        assert.deepStrictEqual([s.model.cameraId, s.model.tick], ["CAM 01", 0])
        s.send(AppMessage.SelectedTapeTab({ value: "checkout" }))
          .expectNone()
          .send(AppMessage.SelectedTapeTab({ value: "nowhere" }))
          .expectNone()
          .send(AppMessage.SelectedTapeTab({ value: "cart" }))
          .expectExact(pushSearch(labRoute(), { tape: "cart", pr: "buggy" }))
          .resolve(Router.PatchSearch, "navigated")
          .send(AppMessage.ChangedRoute({ route: labAt({ tape: "cart" }) }))
        assert.deepStrictEqual(
          [s.model.cameraId, s.model.scheduleKey, s.model.tick, s.model.playing],
          [null, null, null, false]
        )
        assert.deepStrictEqual(requestOf(s.model), requestFor("cart", "buggy"))
        s.loaded("race", races.cartBuggy)
      })
    )

    it.effect("applies the fix and goes back to the buggy PR through the URL, with the mode switch", () =>
      Effect.gen(function* checkAppliesTheFixAndGoesBackToThe() {
        const { races, s } = yield* start()
        s.loaded("race", races.checkoutBuggy)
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
      Effect.gen(function* checkOpensEveryOtherTapeOnItsBuggyPR() {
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

            .send(AppMessage.ChangedRoute({ route: labAt(to === "checkout" ? {} : { tape: to }) }))
          assert.deepStrictEqual(searchOf(s.model.route), { tape: to, pr: "buggy" })
          assert.deepStrictEqual(requestOf(s.model), requestFor(to, "buggy"))
          s.loaded("race", races[`${to}Buggy`])
        }
      })
    )

    it.effect("shows the fix hint only when asked, and hides it again on applying the fix or another tape", () =>
      Effect.gen(function* checkShowsTheFixHintOnlyWhenAskedAnd() {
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
      Effect.gen(function* checkLoadsTheGallerySWholeDocumentFromAll() {
        const { races, s } = yield* start()
        s.loaded("race", races.checkoutBuggy)
          .send(AppMessage.ClickedDemosLink())
          .expectExact(Router.Load.make({ href: "/" }))
          .resolve(Router.Load, "navigated")
      })
    )

    it.effect("opens and closes the engine dialog, pausing a replay", () =>
      Effect.gen(function* checkOpensAndClosesTheEngineDialogPausingA() {
        const { races, s } = yield* start()
        s.loaded("race", races.checkoutBuggy).send(AppMessage.ClickedFirstStep()).send(AppMessage.ClickedPlay())
        assert.isTrue(s.model.playing)
        s.send(AppMessage.RequestedOpenEngineDialog())
        assert.deepStrictEqual([s.model.engineOpen, s.model.playing], [true, false])
        s.send(AppMessage.RequestedCloseEngineDialog())
        assert.isFalse(s.model.engineOpen)
      })
    )

    it.effect("pauses playback and keeps the guide and engine dialogs exclusive", () =>
      Effect.gen(function* guide() {
        const { s, races } = yield* start()
        s.loaded("race", races.checkoutBuggy)
          .send(AppMessage.ClickedPlay())
          .send(AppMessage.OpenedGuide({ topic: null }))
        assert.isTrue(s.model.guideOpen)
        assert.isFalse(s.model.playing)
        s.send(AppMessage.RequestedOpenEngineDialog())
        assert.isFalse(s.model.guideOpen)
        assert.isTrue(s.model.engineOpen)
        s.send(AppMessage.OpenedGuide({ topic: "controls" }))
        assert.isFalse(s.model.engineOpen)
        assert.strictEqual(s.model.guideTopic, "controls")
        s.send(AppMessage.ClosedGuide()).send(AppMessage.ToggledSound())
        assert.isFalse(s.model.guideOpen)
        assert.isNull(s.model.guideTopic)
        assert.isTrue(s.model.muted)
      })
    )
  })

  describe("Compare Fix", () => {
    it.effect("uses separate real queries for both variants even from a user's edit", () =>
      Effect.gen(function* compareAfterEdit() {
        const { s, races } = yield* start()
        const source = bundledSource.checkout.fixed
        s.loaded("race", races.checkoutBuggy).send(AppMessage.RequestedRunEditor({ source }))
        s.loaded("race", yield* race(requestFor("checkout", "buggy", source)))
        assert.isUndefined(fixedRequestOf(s.model))
        s.send(AppMessage.ClickedCompare())
        assert.isTrue(s.model.comparing)
        assert.deepStrictEqual(requestOf(s.model), requestFor("checkout", "buggy"))
        assert.deepStrictEqual(fixedRequestOf(s.model), requestFor("checkout", "fixed"))
        s.loaded("race", races.checkoutBuggy).loaded("fixed", races.checkoutFixed)
        assert.strictEqual(shownIn(s).run, races.checkoutBuggy)
        const proof = shownOf(s.queries.fixed, fixedRequestOf(s.model))
        assert.strictEqual(proof.run, races.checkoutFixed)
        assert.strictEqual(s.model.edits.checkout.buggy, source)
        s.send(AppMessage.ClickedFirstStep()).send(AppMessage.ClickedPlay())
        assert.isNull(s.model.tick)
        assert.isFalse(s.model.playing)
      })
    )
    it.effect("aligns every bundled proof on an actual trace event and keeps the original fault", () =>
      Effect.gen(function* compareEveryScenario() {
        const races = yield* BundledRaces

        for (const id of ["checkout", "search", "cart", "auth"] as const) {
          const broken = races[`${id}Buggy`].report
          const fixed = races[`${id}Fixed`].report
          const pair = required(comparisonOf(broken, fixed, null))
          assert.strictEqual(pair.broken.event, pair.broken.fault)
          assert.strictEqual(pair.broken.event?.kind, "fault")
          assert.strictEqual(pair.fixed.camera.verdict, "clean")
          assert.strictEqual(pair.fixed.event, pair.fixed.run.trace[pair.fixed.tick - 1])
          assert.isAtLeast(pair.ticks, pair.broken.ticks)
          assert.isAtLeast(pair.ticks, pair.fixed.ticks - pair.setup)

          if (id === "checkout") {
            assert.strictEqual(pair.fixed.tick - pair.setup, 2)
            assert.strictEqual(pair.fixed.event?.label, "ignoreClick(#2)")
          }
        }
      })
    )
  })

  describe("the replay", () => {
    it.effect("plays the camera on program from t0, one step per beat, and stops at the last step", () =>
      Effect.gen(function* checkPlaysTheCameraOnProgramFromT0One() {
        const { races, s } = yield* start()
        s.loaded("race", races.checkoutBuggy)
        const ticks = playbackIn(s)?.ticks ?? 0
        assert.strictEqual(ticks, 13)
        s.send(AppMessage.ClickedFirstStep()).send(AppMessage.ClickedPlay())
        assert.deepStrictEqual([s.model.tick, s.model.playing, s.model.cameraId], [0, true, "CAM 02"])
        assert.include(s.subscriptions, replayKey(s))

        for (let step = 1; step <= ticks; step += 1) {
          s.subscription(replayKey(s), AppMessage.Ticked())
          assert.strictEqual(s.model.tick, step)
        }

        assert.isFalse(s.model.playing)
        assert.notInclude(s.subscriptions, Subscription.keyOf("replay", ticks))

        assert.deepStrictEqual(playbackIn(s)?.snapshot, playbackIn(s)?.camera.snapshot)
      })
    )

    it.effect("pauses and resumes where it stopped, and restarts from t0 once it has ended", () =>
      Effect.gen(function* checkPausesAndResumesWhereItStoppedAndRestarts() {
        const { races, s } = yield* start()
        s.loaded("race", races.checkoutBuggy).send(AppMessage.ClickedFirstStep()).send(AppMessage.ClickedPlay())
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
      Effect.gen(function* checkStepsScrubsAndJumpsToAColumnClamped() {
        const { races, s } = yield* start()
        s.loaded("race", races.checkoutBuggy).send(AppMessage.ClickedNextStep())
        assert.strictEqual(s.model.tick, 10)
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
            Schema.Literals(["first", "back", "next", "last", "play", "pause", "tick"]),
            Schema.Struct({ scrub: Schema.String }),
            Schema.Struct({ column: Schema.Int }),
            Schema.Struct({ camera: Schema.Int.check(Schema.isBetween({ minimum: -2, maximum: 4 })) }),
          ])
        ),
      },
      ({ presses }) =>
        Effect.gen(function* checkKeepsThePlayheadInsideTheScheduleWhateverThe() {
          const { checkoutBuggy } = yield* BundledRaces
          const s = Story.start(AppNoDeps, { route: labAt() })
          s.loaded("race", checkoutBuggy)

          for (const press of presses) {
            const simple = {
              first: AppMessage.ClickedFirstStep(),
              back: AppMessage.ClickedPreviousStep(),
              next: AppMessage.ClickedNextStep(),
              last: AppMessage.ClickedLastStep(),
              play: AppMessage.ClickedPlay(),
              pause: AppMessage.ClickedPause(),

              tick: AppMessage.Ticked(),
            }

            if (Predicate.isString(press)) {
              s.send(simple[press])
            } else if ("scrub" in press) {
              s.send(AppMessage.MovedScrubber({ value: press.scrub }))
            } else if ("column" in press) {
              s.send(AppMessage.ClickedStepColumn({ tick: press.column }))
            } else {
              s.send(
                AppMessage.SelectedCamera({ cameraId: checkoutBuggy.report.cameras[press.camera]?.id ?? "missing" })
              )
            }

            const playback = playbackIn(s)
            assert.isNotNull(playback)

            if (playback === null) {
              return
            }

            if (s.model.tick !== null) {
              assert.isTrue(s.model.tick >= 0 && s.model.tick <= playback.ticks)
            }

            if (s.model.playing) {
              assert.isBelow(playback.tick, playback.ticks)
            }
          }
        }),
      { arbitrary: { runs: 60 } }
    )
  })

  describe("Outcome selection", () => {
    it.effect("resolves an Auth run by its scheduler choices and forgets them on camera change", () =>
      Effect.gen(function* selectAuthTiming() {
        const { s, races } = yield* start({ tape: "auth" })
        const first = required(races.authBuggy.report.cameras[0])
        const second = required(races.authBuggy.report.cameras[1])
        s.loaded("race", races.authBuggy).send(AppMessage.SelectedCamera({ cameraId: first.id }))
        assert.strictEqual(playbackIn(s)?.camera.verdictLabel, "401 SESSION REVOKED")
        const run = required(first.schedules[3])
        const scheduleKey = scheduleKeyOf(run)
        s.send(AppMessage.SelectedSchedule({ scheduleKey }))
        assert.strictEqual(playbackIn(s)?.run, run)
        assert.strictEqual(s.model.scheduleKey, scheduleKey)
        s.send(AppMessage.SelectedSchedule({ scheduleKey: "missing" }))
        assert.strictEqual(s.model.scheduleKey, scheduleKey)
        s.send(AppMessage.SelectedCamera({ cameraId: second.id }))
        assert.strictEqual(s.model.cameraId, second.id)
        assert.isNull(s.model.scheduleKey)
        assert.strictEqual(playbackIn(s)?.camera.verdictLabel, "EXTRA REFRESHES")
      })
    )
  })
  describe("Edit Live", () => {
    it.effect("explores the user's draft as the PR, and the PR as written again on Reset", () =>
      Effect.gen(function* checkExploresTheUserSDraftAsThePR() {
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

        s.send(AppMessage.ToggledEditLiveSwitch({ checked: false }))
        assert.isFalse(s.model.editing)
      })
    )

    it("identifies user edits independently from either bundled variant", () => {
      for (const tape of ["checkout", "search", "cart", "auth"] as const) {
        const meta = scenarioMeta[tape]
        assert.strictEqual(premiseText(tape, "buggy", false), meta.premise)
        assert.strictEqual(premiseText(tape, "fixed", false), meta.fixedPremise)

        for (const variant of ["buggy", "fixed"] as const) {
          assert.strictEqual(premiseText(tape, variant, true), meta.editedPremise)
        }
      }
    })

    it.effect(
      "treats exploring the PR's own text as exploring the PR as written, and retries a failed bundled PR with a fresh attempt",
      () =>
        Effect.gen(function* checkTreatsExploringThePRSOwnTextAs() {
          const { races, s } = yield* start({ tape: "cart" })
          s.loadFailed("race", new RaceFailed({ message: "Worker timeout", line: null }))
          assert.strictEqual(requestOf(s.model)?.attempt, 0)

          s.send(AppMessage.RequestedRunEditor({ source: bundledSource.cart.buggy }))
          assert.isNull(s.model.edits.cart.buggy)
          assert.strictEqual(requestOf(s.model)?.attempt, 1)
          s.loaded("race", races.cartBuggy)
          assert.strictEqual(shownIn(s).run, races.cartBuggy)

          s.send(AppMessage.RequestedResetEditor())
          assert.strictEqual(requestOf(s.model)?.attempt, 0)
          s.loaded("race", races.cartBuggy)
        })
    )
  })

  describe("restore", () => {
    it.effect("keeps the user's place and drops a running replay and an open dialog", () =>
      Effect.gen(function* checkKeepsTheUserSPlaceAndDropsA() {
        const { races, s } = yield* start()
        s.loaded("race", races.checkoutBuggy)
          .send(AppMessage.ToggledEditLiveSwitch({ checked: true }))
          .send(AppMessage.ClickedFirstStep())
          .send(AppMessage.ClickedPlay())
          .subscription(Subscription.keyOf("replay", 0), AppMessage.Ticked())
          .send(AppMessage.RequestedOpenEngineDialog())
          .send(AppMessage.ClickedPlay())
        const { model } = s
        assert.isTrue(model.engineOpen && model.playing)
        assert.deepStrictEqual(restoredModel(model, { route: model.route }), {
          ...model,
          playing: false,
          engineOpen: false,
        })
      })
    )
  })
})
