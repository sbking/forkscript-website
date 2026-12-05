import { Router } from "@effect/ui"
import { Dialog, DialogEvents, Tabs, TabsEvents } from "@effect/ui-kit"
import { HtmlLocator, HtmlPlay, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer, Option } from "effect"
import { TestClock } from "effect/testing"

// @vitest-environment happy-dom
/**
 * The console as it renders: scenes of the root with the kit's Tabs, ToggleGroup and Dialog live, given a real
 * exploration; scenes of the code reel and the live editor, whose views a scene of the root doesn't draw; and Plays
 * of the whole app on a memory Router, for what only the running tree shows: Back and Forward, a draft kept alive
 * across tapes, and a replay stepping on the clock.
 */
import { CodeReel, type CodeReelProps, FollowLine, tokenize } from "#components/CodeReel"
import { engineExcerpts } from "#components/EngineDialog"
import {
  explainCardFor,
  ExplainPopover,
  ExplainPopoverEvents,
  explainTriggerId,
  PositionPopover,
} from "#components/ExplainGuide"
import {
  AdoptRequested,
  IndentOnTab,
  LivePrEditor,
  LivePrEditorEvents,
  type LivePrEditorProps,
  RestoreDraft,
} from "#components/LivePrEditor"
import { searchStaleness } from "#components/MiniScreens"
import { monitorOrdersLabel, ordersChecked, slateClaim, wallNote } from "#components/MultiviewerWall"
import { calloutOf, spanName } from "#components/PacketBusDeck"
import { lineDiff } from "#domain/Diff"
import { playbackOf } from "#domain/Playback"
import { RaceFailed, type RaceReport } from "#domain/Race"

import { App, AppNoDeps, STEP_MILLIS } from "../src/App.ts"
import { AppMessage } from "../src/AppMessage.ts"
import { AppRoute } from "../src/routes.ts"
import { bundledSource, RaceEngine } from "../src/services/RaceEngine.ts"
import { RegisterForkraceTools } from "../src/webmcp/forkrace-web-mcp.ts"
import { appAt, BundledRaces, labAt, LeavePanel, race, requestFor, routeAt } from "./fixtures.ts"

const byId = (id: string) => Locator.attr("id", id)
const camera = (id: string) => Locator.attr("data-camera", id)
const inCamera = (id: string, className: string) => Locator.inside(camera(id), Locator.className(className))
const tapeTab = (tape: string) => Locator.inside(Locator.className("tape-tabs"), Locator.attr("data-tape", tape))
/** No raw scheduler choice vector (`[0, 1, 0]`) anywhere in a text. */
const noVector = /^(?![\s\S]*\[\d+(, \d+)+\])[\s\S]*$/

it.layer(Layer.mergeAll(BundledRaces.layer, RaceEngine.layerInline), { timeout: 120_000, excludeTestServices: true })(
  "App scene",
  (it) => {
    describe("the broadcast bar and the multiviewer", () => {
      it.effect(
        "tallies every arrival order in plain words, and puts the double charge on screen at its last step",
        () =>
          Effect.gen(function* () {
            const { checkoutBuggy } = yield* BundledRaces
            const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
            s.expect(byId("schedule-tally"))
              .toHaveText("TESTING…")
              .expect(byId("multiviewer"))
              .toHaveAttribute("data-waiting", "true")
              .loaded("race", checkoutBuggy)
              .expect(byId("schedule-tally"))
              .toHaveText("ALL 6 TIMINGS")
              // The tooltip speaks the reader's words: the engine's branch counts stay in Inspect Engine.
              .expect(byId("tally"))
              .toHaveAttribute("title", "6 distinct promise timings checked")
              .expect(byId("incident-badge"))
              .toHaveText("4 INCIDENTS")
              .expect(Locator.className("monitor"))
              .toHaveCount(2)
              .expect(camera("CAM 01"))
              .toHaveAttribute("data-verdict", "clean")
              .expect(camera("CAM 02"))
              .toHaveAttribute("aria-pressed", "true")
              // The viewed monitor says which of its timings is on screen; the other, how many of all the timings end there.
              .expect(inCamera("CAM 02", "cam-orders"))
              .toHaveText("Timing 1 of 4 · 13 steps")
              .expect(inCamera("CAM 01", "cam-orders"))
              .toHaveText("2 of 6 timings")
              .expect(inCamera("CAM 01", "cam-take"))
              .toHaveText("VIEW ▸")
              .expect(byId("multiviewer"))
              .toHaveText(/2 OUTCOMES · 6 TIMINGS · grouped by final page/)
              .expect(inCamera("CAM 02", "tally-label"))
              .toHaveText("2 CHARGES · $196.00")
              .expect(inCamera("CAM 02", "mini-alert"))
              .toHaveText(/DOUBLE CHARGE · \$196\.00/)
              .expect(inCamera("CAM 02", "pgm-badge"))
              .toHaveText(/^VIEWING · t13$/)
              .expect(inCamera("CAM 01", "mini-alert"))
              .toBeAbsent()
              .expect(inCamera("CAM 02", "mini-button"))
              .toHaveText("✓ Order confirmed")
              .expect(byId("timecode"))
              .toHaveText("STEP13 / 13")
              .expect(byId("camera-summary"))
              .toHaveText(/charged 2 times/)
              .expect(byId("pr-state"))
              .toHaveText("APPROVED · LGTM ✓")
              .expect(Locator.inside(byId("packet-bus"), Locator.className("bus-node")))
              .toHaveCount(13)
              .expect(Locator.attr("data-kind", "fault"))
              .toHaveCount(1)
              // Every call is named on its span; the legend names the glyphs; the lit pill is the only schedule label.
              .expect(Locator.className("bus-span-label"))
              .toHaveCount(4)
              .expect(Locator.and(Locator.className("bus-span-label"), Locator.text("chargeCard")))
              .toHaveCount(2)
              .expect(Locator.className("bus-legend"))
              .toHaveText(/req.*res.*check.*state.*fault/)
              .expect(Locator.className("variants-label"))
              .toHaveText("TIMINGS (4)")
              .expect(Locator.attr("data-variant", "1"))
              .toHaveText("#2")
              .expect(Locator.attr("data-variant", "1"))
              .toHaveAttribute("aria-label", /^Promise timing 2 of 4 · \d+ steps$/)
              // The human layer never shows a raw scheduler vector, nor the engine's own vocabulary.
              .expect(byId("console"))
              .toHaveText(noVector)
              .expect(byId("console"))
              .toHaveText(
                /^(?![\s\S]*(VM BRANCH|explorePromisesReport|Effect v4|Web Worker|MCR-01|ON PGM|TAKE ▸))[\s\S]*$/
              )
              .expect(byId("forkscript-premise"))
              .toHaveText(
                "ForkScript runs ordinary async/await across competing promise timings, catching races automatically."
              )
              .expect(Locator.className("brand-by"))
              .toHaveText("by ForkScript")
              .expect(byId("premise"))
              .toHaveText(/^Two quick clicks on “Place order”/)
              .expect(Locator.className("deck-cam-sched"))
              .toBeAbsent()
              .expect(byId("trace-capped"))
              .toBeAbsent()
              .expect(Locator.inside(camera("CAM 02"), Locator.className("mini-charge")))
              .toHaveCount(2)
          })
      )

      it.effect("pairs a one-outcome wall with its verification slate, and replays the fixed PR as a clean run", () =>
        Effect.gen(function* () {
          const { checkoutFixed } = yield* BundledRaces
          const s = yield* HtmlScene.make(AppNoDeps, { route: labAt({ pr: "fixed" }) })
          s.loaded("race", checkoutFixed)
            .expect(byId("multiviewer"))
            .toHaveAttribute("data-count", "1")
            .expect(Locator.inside(byId("verification-slate"), Locator.className("slate-kicker")))
            .toHaveText("VERIFIED")
            .expect(Locator.inside(byId("verification-slate"), Locator.className("slate-headline")))
            .toHaveText("SINGLE CLEAN PATH · 0 INCIDENTS")
            .expect(byId("verification-slate"))
            .toHaveText(/Every timing ran the same steps from start to finish \(1 execution path\)\./)
            .expect(byId("pr-state"))
            .toHaveText("FIX APPLIED")
            .expect(byId("premise"))
            .toHaveText(
              "Fixed PR: an in-flight guard blocks the second click before the first await and clears in finally."
            )
            .expect(byId("schedule-tally"))
            .toHaveText("1 EXECUTION PATH")
            .expect(byId("tally"))
            .toHaveAttribute("title", "1 execution path checked")
            .expect(byId("verification-slate"))
            .toHaveText(/^(?![\s\S]*VM)[\s\S]*$/)
            .expect(byId("verification-slate"))
            .toHaveText(noVector)
            .expect(Locator.className("deck-cam-sched"))
            .toHaveText(/^Timing 1 of 1 · \d+ steps$/)
            .expect(byId("apply-fix"))
            .toHaveText("Back to Buggy PR")
            .expect(byId("hint-toggle"))
            .toBeAbsent()
            .expect(byId("diff-legend"))
            .toHaveText("+ added− removed")
            .expect(byId("verification-slate"))
            .toHaveText(/One \$98\.00 charge/)
            // The bundled fixed PR, run to the end: its own fix explains the clean page.
            .expect(byId("verification-slate"))
            .toHaveText(/What the fix prevented.*no double charge/)
            .expect(byId("replay"))
            .toHaveText("▶ Replay Clean Run")
        })
      )

      it.effect("never calls a one-feed wall exhaustive when the branch budget cut the search short", () =>
        Effect.gen(function* () {
          const { checkoutFixed } = yield* BundledRaces
          const truncated = {
            ...checkoutFixed,
            report: { ...checkoutFixed.report, truncated: true, branches: 512, maxBranches: 512 },
          }
          const s = yield* HtmlScene.make(AppNoDeps, { route: labAt({ pr: "fixed" }) })
          s.loaded("race", truncated)
            .expect(byId("multiviewer"))
            .toHaveAttribute("data-count", "1")
            .expect(byId("verification-slate"))
            .toHaveAttribute("class", /\bis-bounded\b/)
            .expect(Locator.inside(byId("verification-slate"), Locator.className("slate-kicker")))
            .toHaveText("BOUNDED · SEARCH LIMIT REACHED")
            .expect(Locator.inside(byId("verification-slate"), Locator.className("slate-headline")))
            .toHaveText("0 INCIDENTS IN 1 TIMING SO FAR")
            .expect(byId("verification-slate"))
            .toHaveText(
              /Timings checked so far1 distinct promise timing checked before the search limit was reached \(later timings weren't checked\)\./
            )
            // A bounded search is never credited to the fix's mechanism: it says what it observed, and how far it got.
            .expect(byId("verification-slate"))
            .toHaveText(
              /^(?!.*What the fix prevented).*Observed outcome.*Seen across all 1 timing checked before the search limit; later timings weren't checked\./
            )
            // Nowhere on the slate: no claim to all timings, no "every arrival order converged".
            .expect(byId("verification-slate"))
            .toHaveText(/^(?!.*ALL TIMINGS)(?!.*ALL \d+)(?!.*CONVERGED).*SEARCH LIMIT REACHED/)
            .expect(byId("schedule-tally"))
            .toHaveText("1 TIMING (BOUNDED)")
            .expect(byId("multiviewer"))
            .toHaveText(/1 OUTCOME · 1 TIMING \(BOUNDED\) · grouped by final page/)
            .expect(byId("tally"))
            .toHaveAttribute("title", "1 promise timing checked before the search limit")
        })
      )

      it.effect("never calls capped traces distinct: a capped trace is kept, not grouped", () =>
        Effect.gen(function* () {
          const { checkoutBuggy } = yield* BundledRaces
          const capped = { ...checkoutBuggy, report: { ...checkoutBuggy.report, capped: true } }
          const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
          s.loaded("race", capped)
            .expect(byId("tally"))
            .toHaveAttribute("title", "6 recorded runs (some hit the step limit)")
            .expect(byId("schedule-tally"))
            .toHaveText("6 RECORDED RUNS")
            .expect(byId("multiviewer"))
            .toHaveText(/2 OUTCOMES · 6 RECORDED RUNS \(STEP CAP\) · grouped by final page/)
            .expect(Locator.className("variants-label"))
            .toHaveText("RUNS (4)")
            .expect(Locator.attr("data-variant", "1"))
            .toHaveAttribute("aria-label", /^Recorded run 2 of 4 · \d+ steps$/)
        })
      )

      it.effect("never calls a step-capped one-feed wall all distinct timings: it counts recorded runs", () =>
        Effect.gen(function* () {
          const { checkoutFixed } = yield* BundledRaces
          const capped = { ...checkoutFixed, report: { ...checkoutFixed.report, capped: true, explored: 3 } }
          const s = yield* HtmlScene.make(AppNoDeps, { route: labAt({ pr: "fixed" }) })
          s.loaded("race", capped)
            .expect(Locator.inside(byId("verification-slate"), Locator.className("slate-kicker")))
            .toHaveText("INVARIANT HELD · STEP LIMIT REACHED")
            .expect(Locator.inside(byId("verification-slate"), Locator.className("slate-headline")))
            .toHaveText("3 RECORDED RUNS · 0 INCIDENTS")
            .expect(byId("verification-slate"))
            .toHaveText(
              /Runs recorded3 recorded runs \(some hit the step limit, so later steps were omitted and runs with matching prefixes are kept separate\)\./
            )
            // Never "distinct" nor "all timings" for runs the step limit kept apart.
            .expect(byId("verification-slate"))
            .toHaveText(/^(?![\s\S]*distinct)(?![\s\S]*ALL TIMINGS)[\s\S]*$/)
            .expect(byId("schedule-tally"))
            .toHaveText("3 RECORDED RUNS")
        })
      )

      it("claims all timings only for a search that ran to the end, and never calls step-capped runs distinct", () => {
        const report = (explored: number, truncated: boolean, cameras = 1, capped = false) =>
          ({
            scenario: "search",
            explored,
            branches: explored * 2,
            truncated,
            capped,
            maxBranches: 512,
            incidents: 0,
            cameras: Array.from({ length: cameras }, (_, i) => ({ snapshot: { i } })),
          }) as unknown as RaceReport
        assert.deepStrictEqual(slateClaim(report(1, false), true), {
          bounded: false,
          kicker: "VERIFIED",
          headline: "SINGLE CLEAN PATH · 0 INCIDENTS",
          factLabel: "Timings checked",
        })
        assert.strictEqual(slateClaim(report(1, false), false).headline, "SINGLE PATH ENDS IN AN INCIDENT")
        assert.strictEqual(slateClaim(report(1, false), false).kicker, "REPRODUCED")
        assert.strictEqual(
          ordersChecked(report(1, false)),
          "Every timing ran the same steps from start to finish (1 execution path)."
        )
        assert.strictEqual(slateClaim(report(6, false), true).headline, "ALL 6 TIMINGS CLEAN · 0 INCIDENTS")
        assert.strictEqual(slateClaim(report(6, false), false).headline, "ALL 6 TIMINGS END IN AN INCIDENT")
        assert.strictEqual(ordersChecked(report(6, false)), "All 6 distinct promise timings were checked.")
        const bounded = slateClaim(report(6, true), true)
        assert.isTrue(bounded.bounded)
        assert.strictEqual(bounded.kicker, "BOUNDED · SEARCH LIMIT REACHED")
        assert.strictEqual(bounded.headline, "0 INCIDENTS IN 6 TIMINGS SO FAR")
        assert.strictEqual(bounded.factLabel, "Timings checked so far")
        assert.strictEqual(slateClaim(report(6, true), false).headline, "ALL 6 TIMINGS SO FAR END IN AN INCIDENT")
        // Bounded and step-capped: recorded runs, not distinct timings.
        assert.strictEqual(slateClaim(report(6, true, 1, true), true).headline, "0 INCIDENTS IN 6 RECORDED RUNS SO FAR")
        assert.strictEqual(slateClaim(report(6, true, 1, true), true).factLabel, "Runs recorded so far")
        assert.strictEqual(
          ordersChecked(report(6, true, 1, true)),
          "6 recorded runs checked before the search limit was reached (some hit the step limit, so later steps were omitted; more may exist)."
        )
        assert.strictEqual(
          ordersChecked(report(6, true)),
          "6 distinct promise timings checked before the search limit was reached (later timings weren't checked)."
        )
        // Step-capped, run to the end: recorded runs, kept separate.
        const capped = slateClaim(report(4, false, 1, true), false)
        assert.deepStrictEqual(capped, {
          bounded: false,
          kicker: "REPRODUCED · STEP LIMIT REACHED",
          headline: "4 RECORDED RUNS END IN AN INCIDENT",
          factLabel: "Runs recorded",
        })
        assert.strictEqual(slateClaim(report(1, false, 1, true), true).headline, "1 RECORDED RUN · 0 INCIDENTS")
        for (const claim of [bounded, capped, slateClaim(report(6, true, 1, true), true)]) {
          assert.notInclude(claim.headline, "EVERY")
          assert.notInclude(claim.headline, "CONVERGED")
        }
        // The wall's subtitle counts outcomes and timings, never VM branches.
        assert.strictEqual(wallNote(report(6, false, 2)), "2 OUTCOMES · 6 TIMINGS · grouped by final page")
        assert.strictEqual(wallNote(report(6, true, 2)), "2 OUTCOMES · 6 TIMINGS (BOUNDED) · grouped by final page")
        assert.strictEqual(
          wallNote(report(6, true, 2, true)),
          "2 OUTCOMES · 6 RECORDED RUNS (BOUNDED) · grouped by final page"
        )
        assert.strictEqual(
          wallNote(report(6, false, 2, true)),
          "2 OUTCOMES · 6 RECORDED RUNS (STEP CAP) · grouped by final page"
        )
        assert.strictEqual(wallNote(report(1, false, 1)), "1 OUTCOME · 1 EXECUTION PATH · grouped by final page")
      })

      it.effect("labels a monitor's timings from the live report, whatever it holds", () =>
        Effect.gen(function* () {
          const { report } = (yield* BundledRaces).checkoutBuggy
          const incident = report.cameras[1]!
          const viewing = playbackOf(report, { camera: 1, schedule: 2, tick: null })
          assert.strictEqual(
            monitorOrdersLabel(incident, report, viewing, true),
            `Timing 3 of 4 · ${viewing?.ticks} steps`
          )
          assert.strictEqual(monitorOrdersLabel(report.cameras[0]!, report, viewing, false), "2 of 6 timings")
          // A camera holding a single timing says which one it is among all of them.
          const single = { ...incident, schedules: incident.schedules.slice(0, 1) }
          const one = { ...report, cameras: [report.cameras[0]!, single] }
          const playback = playbackOf(one, { camera: 1, schedule: 0, tick: null })
          assert.strictEqual(
            monitorOrdersLabel(single, one, playback, true),
            `1 of 6 timings · ${playback?.ticks} steps`
          )
          assert.strictEqual(monitorOrdersLabel(single, { ...one, truncated: true }, null, false), "1 of 6+ timings")
          assert.strictEqual(
            monitorOrdersLabel(incident, { ...report, capped: true }, viewing, true),
            `Run 3 of 4 · ${viewing?.ticks} steps`
          )
        })
      )

      it.effect(
        "says NO REPLAY, not TESTING, when a run fails before any schedule, and offers Retry Run on bundled failure",
        () =>
          Effect.gen(function* () {
            const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
            s.loadFailed("race", new RaceFailed({ message: "The race worker failed: terminated", line: null }))
              .expect(byId("schedule-tally"))
              .toHaveText("NO REPLAY")
              .expect(byId("multiviewer"))
              .toHaveText(/NO REPLAY · the run failed/)
              .expect(byId("multiviewer"))
              .toHaveText(/No replay available: the run failed\./)
              .expect(byId("retry-failed"))
              .toHaveText("Retry Run")
              .expect(byId("packet-bus"))
              .toHaveText("No replay available: the run failed.")
              .expect(byId("run-failed"))
              .toHaveText("RUN FAILED")
              .expect(byId("tally"))
              .toHaveAttribute("data-waiting", "false")
          })
      )

      it.effect("lists each charge on the card statement with its own amount", () =>
        Effect.gen(function* () {
          const mixed = bundledSource.checkout.buggy.replace(
            "ctx.chargeCard(clickId, cart.total)",
            "ctx.chargeCard(clickId, cart.total * clickId)"
          )
          const run = yield* race(requestFor("checkout", "buggy", mixed))
          const twice = run.report.cameras.find(
            (cam) => cam.snapshot._tag === "checkout" && cam.snapshot.charges.length === 2
          )
          assert.isDefined(twice)
          // Shown as if it were the PR on screen, to look at the statement.
          const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
          s.loaded("race", { ...run, edited: false, source: bundledSource.checkout.buggy })
            .expect(
              Locator.inside(
                camera(twice!.id),
                Locator.and(Locator.className("mini-charge-amt"), Locator.text("$98.00"))
              )
            )
            .toHaveCount(1)
            .expect(
              Locator.inside(
                camera(twice!.id),
                Locator.and(Locator.className("mini-charge-amt"), Locator.text("$196.00"))
              )
            )
            .toHaveCount(1)
            .expect(inCamera(twice!.id, "mini-alert"))
            .toHaveText(/DOUBLE CHARGE · \$294\.00/)
        })
      )

      it.effect("steps the bus to t0, then to the fault, and takes another camera", () =>
        Effect.gen(function* () {
          const { checkoutBuggy } = yield* BundledRaces
          const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
          s.loaded("race", checkoutBuggy)
            .click(byId("step-first"))
            .expect(byId("timecode"))
            .toHaveText("STEP00 / 13")
            .expect(byId("postmortem"))
            .toHaveText(/Click #1 and Click #2 start together/)
            .expect(byId("step-back"))
            .toBeDisabled()
            .expect(inCamera("CAM 02", "mini-button"))
            .toHaveText("Place order")
            .click(Locator.attr("data-tick", "9"))
            .expect(byId("timecode"))
            .toHaveText("STEP09 / 13")
            .expect(byId("postmortem"))
            .toHaveAttribute("class", /\bis-fault\b/)
            .expect(byId("postmortem"))
            .toHaveText(/DOUBLE CHARGE/)
            .expect(inCamera("CAM 02", "mini-alert"))
            .toHaveText(/DOUBLE CHARGE · \$196\.00/)
            // Click #2 is still inside chargeCard: its span stays open past the fault.
            .click(byId("step-next"))
            .expect(byId("timecode"))
            .toHaveText("STEP10 / 13")
            .expect(byId("postmortem"))
            .toHaveText(/chargeCard ✓ rcpt_1/)
            .click(camera("CAM 01"))
            .expect(camera("CAM 01"))
            .toHaveAttribute("aria-pressed", "true")
            .expect(byId("timecode"))
            .toHaveText("STEP09 / 09")
            .expect(inCamera("CAM 01", "mini-button"))
            .toHaveText("✓ Order confirmed")
            .expect(Locator.className("variant-pill"))
            .toHaveCount(2)
            .click(Locator.attr("data-variant", "1"))
            .expect(Locator.attr("data-variant", "1"))
            .toHaveAttribute("aria-pressed", "true")
        })
      )

      it.effect(
        "shows a stale dropdown, a desynced stepper and a revoked session on the other tapes' incident monitors",
        () =>
          Effect.gen(function* () {
            const { authBuggy, cartBuggy, searchBuggy } = yield* BundledRaces
            const search = yield* HtmlScene.make(AppNoDeps, { route: labAt({ tape: "search" }) })
            search
              .loaded("race", searchBuggy)
              .expect(inCamera("CAM 02", "mini-input"))
              .toHaveText("effect")
              .expect(inCamera("CAM 02", "mini-dropdown"))
              .toHaveAttribute("class", /\bis-stale\b/)
              .expect(Locator.inside(inCamera("CAM 02", "mini-dropdown"), Locator.className("mini-item")))
              .toHaveCount(3)
              .expect(inCamera("CAM 01", "mini-dropdown"))
              .toHaveText(/effect\/Schema/)
            const cart = yield* HtmlScene.make(AppNoDeps, { route: labAt({ tape: "cart" }) })
            cart
              .loaded("race", cartBuggy)
              .expect(inCamera("CAM 02", "mini-qty"))
              .toHaveText("2")
              .expect(inCamera("CAM 02", "mini-alert"))
              .toHaveText(/server holds 3/)
              .expect(inCamera("CAM 01", "mini-qty"))
              .toHaveText("3")
            const auth = yield* HtmlScene.make(AppNoDeps, { route: labAt({ tape: "auth" }) })
            auth
              .loaded("race", authBuggy)
              .expect(byId("schedule-tally"))
              .toHaveText("ALL 20 TIMINGS")
              // Every schedule of the stampede is an incident: a revoked session, or a second refresh.
              .expect(byId("incident-badge"))
              .toHaveText("20 INCIDENTS")
              .expect(inCamera("CAM 01", "mini-session"))
              .toHaveText("SESSION REVOKED")
              .expect(inCamera("CAM 02", "tally-label"))
              .toHaveText("EXTRA REFRESHES")
              .expect(inCamera("CAM 02", "mini-alert"))
              .toHaveText(/2 refreshes/)
              .expect(Locator.className("variant-pill"))
              .toHaveCount(12)
              .expect(Locator.className("variants-label"))
              .toHaveText("TIMINGS (12)")
              .expect(Locator.attr("data-variant", "11"))
              .toHaveText("#12")
          })
      )

      it.effect("marks a failed edit RUN FAILED and keeps the last exploration on the wall", () =>
        Effect.gen(function* () {
          const { checkoutBuggy } = yield* BundledRaces
          const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
          s.loaded("race", checkoutBuggy)
            .loadFailed("race", new RaceFailed({ message: "ExecutionFailure: TypeError: boom", line: 4 }))
            .expect(byId("run-failed"))
            .toHaveText("RUN FAILED")
            .expect(byId("tally"))
            .toHaveAttribute("data-status", "failed")
            .expect(Locator.className("monitor"))
            .toHaveCount(2)
        })
      )

      it.effect("pushes the tape and the PR into the URL from the kit's own events and the one fix button", () =>
        Effect.gen(function* () {
          const { checkoutBuggy } = yield* BundledRaces
          const route = labAt()
          if (route._tag !== "Lab") return assert.fail("not the console")
          const s = yield* HtmlScene.make(AppNoDeps, { route })
          s.loaded("race", checkoutBuggy)
            // One action row: no second Buggy PR | Fixed PR control competes with Apply Fix.
            .expect(byId("pr-variant"))
            .toBeAbsent()
            .expect(byId("replay"))
            .toHaveText("▶ Replay Race")
            .expect(byId("apply-fix"))
            .toHaveText("Apply Fix")
            .childEmit(Tabs, "tapes", TabsEvents.Selected({ value: "auth", activationDirection: "right" }))
            .expectExact(Router.patchSearch(AppRoute, route, { tape: "auth", pr: "buggy" }, { history: "push" }))
            .resolve(Router.PatchSearch, "navigated")
            .click(byId("apply-fix"))
            .expectExact(Router.patchSearch(AppRoute, route, { pr: "fixed" }, { history: "push" }))
            .resolve(Router.PatchSearch, "navigated")
        })
      )

      it.effect("All 10 Demos is a real link to the gallery; a plain click loads that document", () =>
        Effect.gen(function* () {
          const { checkoutBuggy } = yield* BundledRaces
          const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
          s.loaded("race", checkoutBuggy)
            .expect(byId("demos-link"))
            .toHaveAttributes({ href: "/", "aria-label": "All 10 Demos" })
            .expect(byId("demos-link"))
            .toHaveText("←All 10 DemosDemos")
            // It leaves the app: a full document load of the site's root, never a route of forkrace's own.
            .click(byId("demos-link"))
            .expectExact(Router.Load.make({ href: "/" }))
            .resolve(Router.Load, "navigated")
        })
      )

      it.effect("keeps the buggy PR's fix hint hidden until asked for", () =>
        Effect.gen(function* () {
          const { checkoutBuggy } = yield* BundledRaces
          const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
          s.loaded("race", checkoutBuggy)
            .expect(byId("fix-hint"))
            .toBeAbsent()
            .expect(byId("console"))
            .toHaveText(/^(?![\s\S]*Lock before the first await)[\s\S]*$/)
            .expect(byId("hint-toggle"))
            .toHaveText("Show hint")
            .expect(byId("hint-toggle"))
            .toHaveAttribute("aria-expanded", "false")
            .click(byId("hint-toggle"))
            .expect(byId("fix-hint"))
            .toHaveText("Hint: Lock before the first await, release in finally.")
            .expect(byId("hint-toggle"))
            .toHaveText("Hide hint")
            .expect(byId("hint-toggle"))
            .toHaveAttribute("aria-expanded", "true")
            .click(byId("hint-toggle"))
            .expect(byId("fix-hint"))
            .toBeAbsent()
        })
      )

      it.effect("opens the engine's driver in a dialog, cut from the shipped bundle", () =>
        Effect.gen(function* () {
          const { checkoutBuggy } = yield* BundledRaces
          const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
          const dialog = HtmlLocator.role("dialog", { name: "The race engine" })
          s.loaded("race", checkoutBuggy)
            .expect(dialog)
            .toBeAbsent()
            .expect(byId("inspect-engine"))
            .toHaveAttribute("aria-expanded", "false")
            .childEmit(Dialog, "engine", DialogEvents.RequestedOpen({ triggerId: "inspect-engine" }))
            .expect(dialog)
            .toExist()
            .expect(Locator.inside(dialog, Locator.className("engine-code")))
            .toHaveCount(2)
            // The driver calls the VM's real explorer, once: one schedule tree for traces and rejections alike.
            .expect(
              Locator.inside(dialog, Locator.and(Locator.className("t-call"), Locator.text("explorePromisesReport")))
            )
            .toHaveCount(1)
            .expect(Locator.inside(dialog, Locator.className("t-kw")))
            .toExist()
            .expect(dialog)
            .toHaveText(/its own isolated copy of the guest state/)
            .expect(dialog)
            .toHaveText(
              /to record their source line; property reads infer lines from the stack, while aliased references stay unmapped/
            )
            // The current run's own numbers live here, not on the wall: branches, traces and the scheduler's choices.
            .expect(Locator.inside(dialog, byId("engine-branches")))
            .toHaveText(new RegExp(`^${checkoutBuggy.report.branches} · ran to the end`))
            .expect(Locator.inside(dialog, byId("engine-traces")))
            .toHaveText(/^6 · /)
            .expect(Locator.inside(dialog, byId("engine-vector")))
            .toHaveText(/^\[\d+(, \d+)*\]$/)
            .childEmit(Dialog, "engine", DialogEvents.RequestedClose({ reason: "close-press" }))
            .expect(dialog)
            .toBeAbsent()
        })
      )

      it.effect("starts with Explain off, opens inline ? popovers and the X-ray guide on demand", () =>
        Effect.gen(function* () {
          const { checkoutBuggy } = yield* BundledRaces
          const s = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
          s.loaded("race", checkoutBuggy)
            // Resting UI: ? Explain is off, no overlay or popover rendered.
            .expect(byId("explain-toggle"))
            .toHaveAttribute("aria-pressed", "false")
            .expect(byId("explain-xray"))
            .toBeAbsent()
            .expect(byId("explain-popover-layer"))
            .toBeAbsent()
            // All five inline ? triggers are present across the major panes.
            .expect(byId(explainTriggerId("verdict")))
            .toHaveAttribute("aria-expanded", "false")
            .expect(byId(explainTriggerId("code")))
            .toHaveAttribute("aria-expanded", "false")
            .expect(byId(explainTriggerId("wall")))
            .toHaveAttribute("aria-expanded", "false")
            .expect(byId(explainTriggerId("controls")))
            .toHaveAttribute("aria-expanded", "false")
            .expect(byId(explainTriggerId("timeline")))
            .toHaveAttribute("aria-expanded", "false")
            // Clicking ? Explain opens the 4-region X-ray guide overlay.
            .click(byId("explain-toggle"))
            .expect(byId("explain-toggle"))
            .toHaveAttribute("aria-pressed", "true")
            .expect(byId("explain-xray"))
            .toExist()
            .expect(Locator.className("explain-xray-card"))
            .toHaveCount(4)
            .expect(byId("explain-xray"))
            .toHaveText(noVector)
            // Deep dive transitions cleanly from X-ray to the anchored inline popover.
            .click(Locator.attr("data-xray-open", "wall"))
            .expect(byId("explain-xray"))
            .toBeAbsent()
            .expect(byId("explain-popover-layer"))
            .toExist()
            .expect(byId(explainTriggerId("wall")))
            .toHaveAttribute("aria-expanded", "true")
            // Backdrop click closes the popover.
            .click(byId("explain-backdrop"))
            .expect(byId("explain-popover-layer"))
            .toBeAbsent()
            // Inline ? trigger opens its topic, and clicking it again closes it.
            .click(byId(explainTriggerId("timeline")))
            .expect(byId("explain-popover-layer"))
            .toExist()
            .expect(byId(explainTriggerId("timeline")))
            .toHaveAttribute("aria-expanded", "true")
            .click(byId(explainTriggerId("timeline")))
            .expect(byId("explain-popover-layer"))
            .toBeAbsent()
            // X-ray overlay also closes via its Got it button.
            .click(byId("explain-toggle"))
            .expect(byId("explain-xray"))
            .toExist()
            .click(byId("explain-guide-close"))
            .expect(byId("explain-xray"))
            .toBeAbsent()
        })
      )
    })

    it.effect("renders the not-found page, and explores nothing", () =>
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt("/nowhere") })
        s.expect(HtmlLocator.role("heading", { name: "Nothing on this channel" }))
          .toExist()
          .expect(byId("console"))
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
          AppRoute.setBase("/forkrace/")
          return previous
        }),
        () =>
          Effect.gen(function* () {
            const route = AppRoute.parse("/forkrace/missing/child")
            assert.isTrue(Option.isSome(route) && route.value._tag === "NotFound")
            const s = yield* HtmlScene.make(AppNoDeps, { route: Option.getOrThrow(route) })
            s.expect(byId("home-link")).toHaveAttribute("href", "/forkrace/")
          }),
        (previous) => Effect.sync(() => AppRoute.setBase(previous))
      )
    )

    it.effect("says what each step did, and how the race began", () =>
      Effect.gen(function* () {
        const { report } = (yield* BundledRaces).checkoutBuggy
        const start = playbackOf(report, { camera: 1, schedule: 0, tick: 0 })
        const fault = playbackOf(report, { camera: 1, schedule: 0, tick: 9 })
        assert.isNotNull(start)
        assert.isNotNull(fault)
        if (start === null || fault === null) return
        assert.match(calloutOf(start, report.lanes), /^Click #1 and Click #2 start together/)
        assert.strictEqual(calloutOf(fault, report.lanes), fault.event?.detail)
        assert.strictEqual(fault.event?.kind, "fault")
      })
    )
  }
)

// ---------------------------------------------------------------------------
// The code reel and the live editor
// ---------------------------------------------------------------------------

const reelProps = (overrides: Partial<CodeReelProps> = {}): CodeReelProps => {
  const diff = lineDiff(bundledSource.checkout.buggy, bundledSource.checkout.fixed)
  return { file: "submitOrder.ts", lines: diff.lines, active: null, removed: diff.removed, follow: true, ...overrides }
}

it.effect("the code reel marks the fix's added and removed lines, and lights the line the step ran on", () =>
  Effect.gen(function* () {
    const props = reelProps()
    const s = yield* HtmlScene.make(CodeReel, props)
    const added = props.lines.filter((line) => line.mark === "added").length
    const fixedLines = bundledSource.checkout.fixed.split("\n").length
    assert.isAbove(props.removed, 0)
    s.expectMount(FollowLine({ line: null, lines: props.lines.length, follow: true }))
      .expect(Locator.className("code-line"))
      .toHaveCount(props.lines.length)
      .expect(Locator.className("is-added"))
      .toHaveCount(added)
      // Removed lines sit inline, marked − with no number: the numbered lines are exactly the fixed file's.
      .expect(Locator.className("is-removed"))
      .toHaveCount(props.removed)
      .expect(Locator.and(Locator.className("is-removed"), Locator.attr("data-line", "1")))
      .toHaveCount(0)
      .expect(
        Locator.inside(Locator.className("is-removed"), Locator.and(Locator.className("code-mark"), Locator.text("−")))
      )
      .toHaveCount(props.removed)
      .expect(Locator.attr("data-line", String(fixedLines)))
      .toExist()
      .expect(Locator.attr("data-line", String(fixedLines + 1)))
      .toBeAbsent()
      .expect(byId("diff-stat"))
      .toHaveText(`+${added} −${props.removed}`)
      .expect(Locator.className("is-active"))
      .toHaveCount(0)
      .props((current) => ({ ...current, active: { line: 15, lane: 0, tick: 5, fault: false } }))
      .expectMount(FollowLine({ line: 15, lines: props.lines.length, follow: true }))
      .expect(Locator.className("is-active"))
      .toHaveText(/ctx\.chargeCard\(clickId, cart\.total\)A · t05$/)
      .expect(Locator.attr("aria-current", "step"))
      .toHaveAttribute("data-line", "15")
  })
)

it.effect("the code reel rests at line 1 while it isn't following, and follows the lit line once it is", () =>
  Effect.gen(function* () {
    const props = reelProps({ active: { line: 19, lane: 0, tick: 7, fault: false }, follow: false })
    const s = yield* HtmlScene.make(CodeReel, props)
    s.expectMount(FollowLine({ line: 19, lines: props.lines.length, follow: false }))
      .props((current) => ({ ...current, follow: true }))
      .expectMount(FollowLine({ line: 19, lines: props.lines.length, follow: true }))
  })
)

it("colours the PR's tokens without losing a character", () => {
  for (const source of Object.values(bundledSource).flatMap((pair) => [pair.buggy, pair.fixed])) {
    for (const line of source.split("\n"))
      assert.strictEqual(
        tokenize(line)
          .map((token) => token.text)
          .join(""),
        line
      )
  }
  const kinds = tokenize("  const receipt = await ctx.chargeCard(clickId, 98) // pay")
  assert.deepStrictEqual(
    kinds.filter((token) => token.kind !== "plain").map((token) => [token.kind, token.text]),
    [
      ["kw", "const"],
      ["kw", "await"],
      ["ctx", "ctx"],
      ["call", "chargeCard"],
      ["num", "98"],
      ["com", "// pay"],
    ]
  )
})

const editorProps = (overrides: Partial<LivePrEditorProps> = {}): LivePrEditorProps => ({
  file: "submitOrder.ts",
  bundled: bundledSource.checkout.buggy,
  initialSource: bundledSource.checkout.buggy,
  requested: bundledSource.checkout.buggy,
  ran: bundledSource.checkout.buggy,
  failure: null,
  failedSource: null,
  running: false,
  hint: null,
  ...overrides,
})

it.effect("the live editor marks an edit, explores the draft, and resets to the PR as written", () =>
  Effect.gen(function* () {
    const draft = `${bundledSource.checkout.buggy}\n// mine`
    const s = yield* HtmlScene.make(LivePrEditor, editorProps())
    s.expectMount(RestoreDraft({ source: bundledSource.checkout.buggy }))
      .expectMount(IndentOnTab())
      .expectMount(AdoptRequested({ requested: bundledSource.checkout.buggy, adopted: bundledSource.checkout.buggy }))
      .expect(byId("dirty-badge"))
      .toHaveText("ORIGINAL")
      .expect(byId("explore-schedules"))
      .toBeDisabled()
      .expect(byId("reset-pr"))
      .toBeDisabled()
      // The draft stays syntax-coloured while it is edited: a highlighted copy lies under the transparent textarea.
      .expect(Locator.className("editor-highlight"))
      .toHaveAttribute("aria-hidden", "true")
      .expect(Locator.className("editor-hl-line"))
      .toHaveCount(bundledSource.checkout.buggy.split("\n").length)
      .expect(
        Locator.inside(
          Locator.className("editor-highlight"),
          Locator.and(Locator.className("t-call"), Locator.text("chargeCard"))
        )
      )
      .toHaveCount(1)
      .expect(
        Locator.inside(
          Locator.className("editor-highlight"),
          Locator.and(Locator.className("t-kw"), Locator.text("await"))
        )
      )
      .toHaveCount(2)
      .expect(Locator.className("editor-num"))
      .toHaveCount(bundledSource.checkout.buggy.split("\n").length)
      .type(byId("pr-source"), draft)
      .expectMount(RestoreDraft({ source: draft }))
      .expect(byId("dirty-badge"))
      .toHaveText("UNSAVED")
      .expect(byId("explore-schedules"))
      .toBeDisabled(false)
      // The highlight follows the draft as it is typed.
      .expect(Locator.className("editor-hl-line"))
      .toHaveCount(draft.split("\n").length)
      .expect(
        Locator.inside(
          Locator.className("editor-highlight"),
          Locator.and(Locator.className("t-com"), Locator.text("// mine"))
        )
      )
      .toHaveCount(1)
      .click(byId("explore-schedules"))
      .emitted(LivePrEditorEvents.RequestedRun({ source: draft }))
      // While the draft runs, the last exploration isn't the draft's: it is never TESTED.
      .props((props) => ({ ...props, requested: draft, ran: null, running: true }))
      .expect(byId("dirty-badge"))
      .toHaveText("TESTING…")
      .expect(byId("explore-schedules"))
      .toHaveText("Testing…")
      .expect(byId("explore-schedules"))
      .toBeDisabled()
      .props((props) => ({ ...props, ran: draft, running: false }))
      .expect(byId("dirty-badge"))
      .toHaveText("TESTED")
      .expect(byId("explore-schedules"))
      .toHaveText("✓ Up to date")
      .expect(byId("explore-schedules"))
      .toBeDisabled()
      .expect(byId("editor-keys"))
      .toHaveText("Tab indents · Esc then Tab exits")
      .click(byId("editor-done"))
      .emitted(LivePrEditorEvents.RequestedDone())
      .click(byId("reset-pr"))
      .emitted(LivePrEditorEvents.RequestedReset())
      .expectMount(RestoreDraft({ source: bundledSource.checkout.buggy }))
      .expect(byId("dirty-badge"))
      .toHaveText("ORIGINAL")
  })
)

it.effect("the live editor pins a failure to its line", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(
      LivePrEditor,
      editorProps({
        failure: { message: "ExecutionFailure: TypeError: ctx.nope is not a function.", line: 3 },
        failedSource: bundledSource.checkout.buggy,
      })
    )
    s.expectMount(RestoreDraft({ source: bundledSource.checkout.buggy }))
      .expectMount(IndentOnTab())
      .expectMount(AdoptRequested({ requested: bundledSource.checkout.buggy, adopted: bundledSource.checkout.buggy }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText("LINE 3 ExecutionFailure: TypeError: ctx.nope is not a function.")
      .expect(Locator.and(Locator.className("editor-num"), Locator.className("is-error")))
      .toHaveText("3")
      .expect(Locator.and(Locator.className("editor-hl-line"), Locator.className("is-error")))
      .toHaveCount(1)
  })
)

it.effect("the live editor drops a failure's pin as soon as the draft is no longer the source that failed", () =>
  Effect.gen(function* () {
    const failed = `${bundledSource.checkout.buggy}\nctx.nope()`
    const next = `${bundledSource.checkout.buggy}\n// draft B`
    const s = yield* HtmlScene.make(
      LivePrEditor,
      editorProps({
        initialSource: failed,
        requested: failed,
        ran: null,
        failure: { message: "ExecutionFailure: TypeError: ctx.nope is not a function.", line: 3 },
        failedSource: failed,
      })
    )
    s.expectMount(RestoreDraft({ source: failed }))
      .expectMount(IndentOnTab())
      .expectMount(AdoptRequested({ requested: failed, adopted: failed }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText(/LINE 3/)
      .expect(Locator.className("is-error"))
      .toHaveCount(2)
      // The draft that failed: the badge says so, and the run button offers a real retry of the same source.
      .expect(byId("dirty-badge"))
      .toHaveText("FAILED")
      .expect(byId("explore-schedules"))
      .toHaveText("Retry Run")
      .expect(byId("explore-schedules"))
      .toBeDisabled(false)
      .click(byId("explore-schedules"))
      .emitted(LivePrEditorEvents.RequestedRun({ source: failed }))
      // Draft B hasn't run: draft A's error isn't its error.
      .type(byId("pr-source"), next)
      .expectMount(RestoreDraft({ source: next }))
      .expect(HtmlLocator.role("alert"))
      .toBeAbsent()
      .expect(Locator.className("is-error"))
      .toHaveCount(0)
      .expect(byId("dirty-badge"))
      .toHaveText("UNSAVED")
  })
)

// ---------------------------------------------------------------------------
// Plays of the whole app
// ---------------------------------------------------------------------------

const play = HtmlPlay.make(App, Router.props(AppRoute))

it.layer(appAt("/"), { buildPerTest: true, timeout: 120_000 })("App as a Play", (it) => {
  it.effect("goes back and forward through the fix and the tapes, as the browser's buttons do", () =>
    Effect.gen(function* () {
      const p = yield* play
      const router = yield* Router.Router
      yield* p.expect(byId("schedule-tally")).toHaveText("ALL 6 TIMINGS")
      yield* p.click(byId("hint-toggle"))
      yield* p.expect(byId("fix-hint")).toExist()
      yield* p.click(byId("apply-fix"))
      yield* p.expect(byId("pr-state")).toHaveText("FIX APPLIED")
      yield* p.expect(byId("schedule-tally")).toHaveText("1 EXECUTION PATH")
      yield* p.expect(byId("incident-badge")).toHaveText("0 INCIDENTS")
      yield* p.click(tapeTab("auth"))
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "checkout" })
      // Another tape opens on its PR as submitted: the fix applied to checkout stays with checkout.
      yield* p.expect(byId("pr-state")).toHaveText("APPROVED · LGTM ✓")
      yield* p.expect(byId("schedule-tally")).toHaveText(/^ALL \d+ TIMINGS$/)
      assert.strictEqual(router.location().url, "/?tape=auth")
      yield* router.back
      yield* p.expect(tapeTab("checkout")).toHaveAttribute("aria-selected", "true")
      yield* p.expect(byId("pr-state")).toHaveText("FIX APPLIED")
      yield* router.back
      yield* p.expect(byId("pr-state")).toHaveText("APPROVED · LGTM ✓")
      yield* p.expect(byId("incident-badge")).toHaveText("4 INCIDENTS")
      // The hint opened before the fix stays hidden on the way back: it is asked for afresh.
      yield* p.expect(byId("fix-hint")).toBeAbsent()
      assert.strictEqual(router.location().url, "/")
      yield* router.forward
      yield* p.expect(byId("pr-state")).toHaveText("FIX APPLIED")
      yield* router.forward
      yield* p.expect(tapeTab("auth")).toHaveAttribute("aria-selected", "true")
      yield* p.expect(byId("pr-state")).toHaveText("APPROVED · LGTM ✓")
      assert.strictEqual(router.location().url, "/?tape=auth")
      assert.strictEqual(p.root.head().title, "Auth · forkrace")
    })
  )

  it.effect("drives the console from the WebMCP tools' messages, and puts an agent's code in the open editor", () =>
    Effect.gen(function* () {
      const p = yield* play
      const draft = `${bundledSource.checkout.buggy}\n// typed by the viewer`
      const agent = `${bundledSource.checkout.fixed}\n// patched by the agent`
      const field = HtmlLocator.role("textbox", { name: "Pull request TypeScript source" })
      yield* p.expect(byId("forkrace-webmcp")).toExist()
      yield* p.expect(byId("schedule-tally")).toHaveText("ALL 6 TIMINGS")
      yield* p.mounted(RegisterForkraceTools, AppMessage.ClickedApplyFix())
      yield* p.expect(byId("pr-state")).toHaveText("FIX APPLIED")
      yield* p.mounted(RegisterForkraceTools, AppMessage.ClickedRebreakPr())
      yield* p.expect(byId("pr-state")).toHaveText("APPROVED · LGTM ✓")
      yield* p.mounted(RegisterForkraceTools, AppMessage.ToggledEditLiveSwitch({ checked: true }))
      yield* p.type(byId("pr-source"), draft)
      yield* p.expect(byId("dirty-badge")).toHaveText("UNSAVED")
      yield* p.mounted(RegisterForkraceTools, AppMessage.RequestedRunEditor({ source: agent }))
      yield* p.mounted(AdoptRequested, agent)
      yield* p.expect(field).toHaveValue(agent)
      yield* p.mounted(RegisterForkraceTools, AppMessage.RequestedResetEditor())
      yield* p.mounted(AdoptRequested, bundledSource.checkout.buggy)
      yield* p.expect(field).toHaveValue(bundledSource.checkout.buggy)
      yield* p.mounted(RegisterForkraceTools, AppMessage.ToggledExplainTopic({ topic: "code" }))
      yield* p.expect(byId("explain-popover")).toExist()
      yield* p.mounted(RegisterForkraceTools, AppMessage.ClosedExplain())
      yield* p.expect(byId("explain-popover")).toBeAbsent()
      yield* p.mounted(RegisterForkraceTools, AppMessage.SelectedTapeTab({ value: "cart" }))
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "checkout" })
      yield* p.expect(Locator.attr("id", "console")).toHaveAttribute("data-tape", "cart")
    })
  )

  it.effect("keeps each PR's draft alive across tapes and Edit Live going off and on", () =>
    Effect.gen(function* () {
      const p = yield* play
      const draft = `${bundledSource.checkout.buggy}\n// keep me`
      const field = HtmlLocator.role("textbox", { name: "Pull request TypeScript source" })
      yield* p.expect(byId("pr-code")).toExist()
      yield* p.click(byId("edit-live"))
      yield* p.expect(byId("pr-code")).toBeAbsent()
      // One row of actions while editing: the replay row gives way to the editor's own, Done included.
      yield* p.expect(byId("replay")).toBeAbsent()
      yield* p.expect(byId("apply-fix")).toBeAbsent()
      yield* p.expect(byId("explore-schedules")).toHaveText("✓ Up to date")
      yield* p.click(byId("editor-done"))
      yield* p.expect(byId("pr-source")).toBeAbsent()
      yield* p.expect(byId("replay")).toHaveText("▶ Replay Race")
      yield* p.click(byId("edit-live"))
      yield* p.type(byId("pr-source"), draft)
      yield* p.expect(byId("dirty-badge")).toHaveText("UNSAVED")
      yield* p.click(byId("edit-live"))
      yield* p.expect(byId("pr-source")).toBeAbsent()
      yield* p.expect(byId("pr-code")).toExist()
      yield* p.click(byId("edit-live"))
      yield* p.expect(field).toHaveValue(draft)
      // Another tape has its own editor, on its own PR.
      yield* p.click(tapeTab("cart"))
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "checkout" })
      yield* p.expect(field).toHaveValue(bundledSource.cart.buggy)
      yield* p.expect(byId("dirty-badge")).toHaveText("ORIGINAL")
      yield* p.click(tapeTab("checkout"))
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "cart" })
      yield* p.expect(field).toHaveValue(draft)
    })
  )

  it.effect("labels the fix/back button honestly when the destination variant has a saved edit", () =>
    Effect.gen(function* () {
      const { checkoutBuggy, checkoutFixed } = yield* BundledRaces
      const s = yield* HtmlScene.make(AppNoDeps, { route: labAt({ pr: "fixed" }) })
      const editedFix = `${bundledSource.checkout.fixed}\n// edited fix`
      s.loaded("race", checkoutFixed)
        .expect(byId("apply-fix"))
        .toHaveText("Back to Buggy PR")
        .click(byId("edit-live"))
        .childEmit(LivePrEditor, "checkout-fixed", LivePrEditorEvents.RequestedRun({ source: editedFix }))
        .loaded("race", { ...checkoutFixed, edited: true, source: editedFix })
        .click(byId("edit-live"))
        .subscription("@effect/ui/Router", AppMessage.ChangedRoute({ route: labAt() }))
        .loaded("race", checkoutBuggy)
        .expect(byId("apply-fix"))
        .toHaveText("Open Edited Fix")
    })
  )

  it.effect("replays the race from t0 on Replay Race, one step per beat", () =>
    Effect.gen(function* () {
      const p = yield* play
      yield* p.expect(byId("timecode")).toHaveText("STEP13 / 13")
      yield* p.click(byId("replay"))
      yield* p.expect(byId("replay")).toHaveText("⏸ Pause")
      yield* p.expect(byId("timecode")).toHaveText("STEP00 / 13")
      yield* TestClock.adjust(`${STEP_MILLIS} millis`)
      yield* p.expect(byId("timecode")).toHaveText("STEP01 / 13")
      yield* p.expect(Locator.attr("aria-current", "step")).toHaveAttribute("data-line", "7")
      yield* TestClock.adjust(`${STEP_MILLIS} millis`)
      yield* p.expect(byId("timecode")).toHaveText("STEP02 / 13")
      yield* p.click(byId("replay"))
      yield* p.expect(byId("replay")).toHaveText("▶ Replay Race")
      yield* TestClock.adjust(`${STEP_MILLIS * 3} millis`)
      yield* p.expect(byId("timecode")).toHaveText("STEP02 / 13")
    })
  )

  it.effect("opens and closes the engine dialog from its trigger and its Close button", () =>
    Effect.gen(function* () {
      const p = yield* play
      const dialog = HtmlLocator.role("dialog", { name: "The race engine" })
      yield* p.click(byId("inspect-engine"))
      yield* p.expect(dialog).toExist()
      yield* p.click(byId("close-engine"))
      yield* p.expect(dialog).toBeAbsent()
    })
  )

  it.effect("renders ExplainPopover with all three sections and emits close on ×", () =>
    Effect.gen(function* () {
      const card = explainCardFor("code", {
        tape: "search",
        pr: "buggy",
        report: null,
        lanes: [
          { label: "Type “ef”", arg: "ef" },
          { label: "Type “effect”", arg: "effect" },
        ],
      })
      const s = yield* HtmlScene.make(ExplainPopover, {
        topic: card.topic,
        kicker: card.kicker,
        title: card.title,
        lookingAt: card.lookingAt,
        forkscript: card.forkscript,
        tryThis: card.tryThis,
      })
      s.expectMount(PositionPopover({ topic: "code" }))
        .expect(byId("explain-popover"))
        .toHaveText(/What you're looking at/)
        .expect(byId("explain-popover"))
        .toHaveText(/What ForkScript is doing here/)
        .expect(byId("explain-popover"))
        .toHaveText(/Try this/)
        .expect(byId("explain-popover"))
        .toHaveText(/onQueryChange\.ts/)
        .expect(byId("explain-popover"))
        .toHaveText(/Promise\.all/)
        .click(byId("explain-close"))
        .emitted(ExplainPopoverEvents.RequestedClose())
    })
  )

  it.effect("opens and closes inline ? popovers and ? Explain overlay in a live Play, including Escape", () =>
    Effect.gen(function* () {
      const p = yield* play
      yield* p.expect(byId("explain-xray")).toBeAbsent()
      yield* p.click(byId("explain-toggle"))
      yield* p.expect(byId("explain-xray")).toExist()
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))
      yield* p.expect(byId("explain-xray")).toBeAbsent()
      yield* p.click(byId(explainTriggerId("verdict")))
      yield* p.expect(byId("explain-popover")).toExist()
      yield* p.expect(byId("explain-popover")).toHaveText(/Timings & Incident Count/)
      yield* p.click(byId("explain-close"))
      yield* p.expect(byId("explain-popover")).toBeAbsent()
    })
  )

  it("formats Auth GET /search spans as request /search rather than fetchSearch", () => {
    assert.strictEqual(spanName("GET /search", "auth"), "request /search")
    assert.strictEqual(spanName("GET /search?q=ef", "auth"), "request /search?q=ef")
    assert.strictEqual(spanName("GET /search?q=ef", "search"), "fetchSearch")
    assert.strictEqual(spanName("POST /oauth/token rt_v1", "auth"), "refreshToken")
  })

  it("handles Search prototype property queries and bounded engine excerpt captions truthfully", () => {
    const st = searchStaleness({
      _tag: "search",
      input: "constructor",
      resultsFor: "constructor",
      items: ["constructor"],
      loading: 0,
      dropped: 0,
    })
    assert.isFalse(st.stale)
    assert.strictEqual(st.listOwner, "constructor")
    assert.notInclude(engineExcerpts(true)[0]!.title, "every interleaving")
    assert.include(engineExcerpts(false)[0]!.title, "every interleaving")
  })
})
