import { Router } from "@effect/ui"
import { Tabs, TabsEvents } from "@effect/ui-kit"
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, layer } from "@effect/vitest"
import { Effect, Option, Predicate } from "effect"

import { FollowPlayhead, spanName } from "#components/signal-chart"
import { playbackOf, scheduleKeyOf } from "#domain/playback"
import { RaceFailed } from "#domain/race"
import type { RaceRun } from "#domain/race"
import { scenarioMeta } from "#domain/scenario-catalog"
import { BenchAudio } from "#services/bench-audio"

import { AppNoDeps } from "../src/app.ts"
import { AppRoute } from "../src/routes.ts"
import { BundledRaces, labAt, required, routeAt } from "./fixtures.ts"

const byId = (id: string) => Locator.attr("id", id)

const monitor = (id: string) => Locator.attr("data-camera", id)

const inCamera = (id: string, classname: string) => Locator.inside(monitor(id), Locator.className(classname))

const startScene = (run: RaceRun) =>
  Effect.gen(function* openScene() {
    const { scenario, variant, report } = run
    const playback = required(playbackOf(report))
    const scene = yield* HtmlScene.make(AppNoDeps, { route: labAt({ tape: scenario, pr: variant }) })
    scene
      .expect(byId("schedule-tally"))
      .toHaveText("Exploring…")
      .expect(byId("outcomes"))
      .toHaveAttribute("data-waiting", "true")
      .expectMount(
        BenchAudio({ muted: false, schedule: `${scenario}-${variant}-`, tick: -1, fault: false, proven: false })
      )
      .loaded("race", run)
      .expectMount(FollowPlayhead({ tick: playback.tick, key: playback.scheduleKey }))

    return scene
  })

layer(BundledRaces.layer, { excludeTestServices: true })("ForkRace workbench", (it) => {
  it.effect("loads the selected statement and projects the active fault onto both signal lanes", () =>
    Effect.gen(function* loadCheckout() {
      const { checkoutBuggy } = yield* BundledRaces
      const scene = yield* startScene(checkoutBuggy)
      const playback = required(playbackOf(checkoutBuggy.report))

      scene
        .expect(byId("schedule-tally"))
        .toHaveText("6 timings")
        .expect(byId("incident-badge"))
        .toHaveText("4 failed")
        .expect(byId("outcomes"))
        .toHaveAttribute("data-waiting", "false")
        .expect(monitor("CAM 02"))
        .toHaveAttribute("aria-pressed", "true")
        .expect(inCamera("CAM 02", "balance"))
        .toHaveText("Total$196.00")
        .expect(inCamera("CAM 02", "duplicate"))
        .toHaveText("#2DUPLICATE$98.00")
        .expect(inCamera("CAM 01", "balance"))
        .toHaveText("Total$98.00")
        .expect(byId("timecode"))
        .toHaveText("t09 / 13")
        .expect(Locator.className("port"))
        .toHaveCount(2)
        .expect(Locator.className("collision-arc"))
        .toHaveAttribute("data-fault-tick", "9")
        .expect(Locator.className("suspension"))
        .toHaveCount(4)
        .expect(Locator.className("is-request"))
        .toHaveCount(4)
        .expect(Locator.className("is-response"))
        .toHaveCount(4)
        .expect(Locator.className("tick-col"))
        .toHaveCount(14)
        .expect(Locator.className("schedule-pill"))
        .toHaveCount(4)
        .expect(
          Locator.inside(Locator.className("schedule-pills"), Locator.attr("data-schedule-key", playback.scheduleKey))
        )
        .toHaveAttribute("aria-pressed", "true")
        .expect(byId("postmortem"))
        .toHaveText(/t09 · DOUBLE CHARGE/u)
        .expect(byId("fix-hint"))
        .toBeAbsent()
        .expect(byId("forkscript-premise"))
        .toHaveText(/async\/await interleaving/u)
    })
  )

  it.effect("scrubs the active outcome and returns to the actual collision", () =>
    Effect.gen(function* scrub() {
      const { checkoutBuggy } = yield* BundledRaces
      const scene = yield* startScene(checkoutBuggy)
      const run = required(playbackOf(checkoutBuggy.report))
      const playhead = (tick: number) => FollowPlayhead({ tick, key: run.scheduleKey })
      scene
        .click(byId("step-first"))
        .expectMount(playhead(0))
        .expect(byId("step-back"))
        .toBeDisabled()
        .expect(byId("postmortem"))
        .toHaveText(/Click #1 and Click #2 start together/u)
        .expect(inCamera("CAM 02", "mini-button"))
        .toHaveText("Place order")
        .expect(inCamera("CAM 02", "balance"))
        .toHaveText("Total$0.00")
        .expect(Locator.inside(Locator.className("bus-head"), byId("jump-fault")))
        .toHaveText("Jump to collision")
        .expect(Locator.inside(Locator.className("transport"), byId("jump-fault")))
        .toBeAbsent()
        .click(Locator.attr("data-tick", "2"))
        .expectMount(playhead(2))
        .click(byId("jump-fault"))
        .expectMount(playhead(9))
        .expect(byId("timecode"))
        .toHaveText("t09 / 13")
        .expect(byId("jump-fault"))
        .toBeAbsent()
        .expect(inCamera("CAM 02", "balance"))
        .toHaveText("Total$196.00")
        .click(byId("step-next"))
        .expectMount(playhead(10))
        .expect(byId("postmortem"))
        .toHaveText(/chargeCard ✓ rcpt_1/u)
    })
  )

  it.effect("drives each pill by its real schedule key after changing outcomes", () =>
    Effect.gen(function* selectTiming() {
      const { checkoutBuggy } = yield* BundledRaces
      const scene = yield* startScene(checkoutBuggy)
      const clean = required(checkoutBuggy.report.cameras[0])
      const first = required(clean.schedules[0])
      scene
        .click(monitor(clean.id))
        .expectMount(FollowPlayhead({ key: scheduleKeyOf(first), tick: first.trace.length }))
        .expect(monitor(clean.id))
        .toHaveAttribute("aria-pressed", "true")
        .expect(inCamera(clean.id, "mini-button"))
        .toHaveText("Order confirmed")
        .expect(Locator.className("collision-arc"))
        .toBeAbsent()
        .expect(Locator.className("schedule-pill"))
        .toHaveCount(clean.schedules.length)

      for (const run of clean.schedules) {
        const key = scheduleKeyOf(run)
        const pill = Locator.inside(Locator.className("schedule-pills"), Locator.attr("data-schedule-key", key))
        scene
          .click(pill)
          .expectMount(FollowPlayhead({ key, tick: run.trace.length }))
          .expect(pill)
          .toHaveAttribute("aria-pressed", "true")
      }
    })
  )

  it.effect("compares the fault and the synchronous guard with both outcomes and a shared axis", () =>
    Effect.gen(function* compare() {
      const { checkoutBuggy, checkoutFixed } = yield* BundledRaces
      const scene = yield* startScene(checkoutBuggy)
      scene
        .click(byId("compare-fix"))
        .loaded("fixed", checkoutFixed)
        .expect(Locator.className("compare-channel"))
        .toHaveCount(2)
        .expect(Locator.className("compare-focus"))
        .toHaveCount(2)
        .expect(Locator.className("scope"))
        .toHaveCount(2)
        .expect(Locator.attr("data-playhead", "9"))
        .toHaveAttribute("data-vm-tick", "9")
        .expect(Locator.attr("data-playhead", "2"))
        .toHaveAttribute("data-vm-tick", "3")
        .expect(Locator.inside(Locator.className("proof-clean"), Locator.className("compare-verdict")))
        .toHaveText("1 timing · 0 failed")
        .expect(Locator.inside(Locator.className("proof-broken"), Locator.className("compare-verdict")))
        .toHaveText("6 timings · 4 failed")
        .expect(Locator.className("proof-clean"))
        .toHaveText(/t02 · ignoreClick\(#2\)/u)
        .expect(Locator.className("proof-broken"))
        .toHaveText(/t09 · DOUBLE CHARGE/u)
        .expect(Locator.className("is-block"))
        .toHaveCount(1)
        .expect(Locator.className("tick-col"))
        .toHaveCount(28)
        .expect(Locator.className("collision-arc"))
        .toHaveCount(1)
    })
  )

  it.effect("shows the single clean outcome with its invariant and actual guard", () =>
    Effect.gen(function* singleOutcome() {
      const { checkoutFixed } = yield* BundledRaces
      const scene = yield* startScene(checkoutFixed)
      scene
        .expect(Locator.className("monitor"))
        .toHaveCount(1)
        .expect(Locator.className("proof"))
        .toHaveText(/Invariant holds/u)
        .expect(Locator.className("is-block"))
        .toHaveCount(1)
        .expect(Locator.className("safe-trace"))
        .toHaveCount(1)
        .expect(Locator.className("collision-arc"))
        .toBeAbsent()
    })
  )

  for (const [capped, truncated, tally] of [
    [true, false, "1 recorded run"],
    [false, true, "1 timing · bounded"],
    [true, true, "1 recorded run · bounded"],
  ] as const) {
    it.effect(`labels ${tally} without claiming the invariant holds`, () =>
      Effect.gen(function* stateLimits() {
        const { checkoutFixed } = yield* BundledRaces
        const scene = yield* startScene({ ...checkoutFixed, report: { ...checkoutFixed.report, capped, truncated } })
        scene
          .expect(byId("schedule-tally"))
          .toHaveText(tally)
          .expect(Locator.className("is-safe"))
          .toBeAbsent()
          .expect(Locator.className("safe-trace"))
          .toBeAbsent()
          .expect(Locator.className("limit-note"))
          .toHaveCount(Number(capped) + Number(truncated))
      })
    )
  }

  it.effect("preserves each other scenario's incident in its mini-screen", () =>
    Effect.gen(function* selectScenarios() {
      const { searchBuggy, cartBuggy, authBuggy } = yield* BundledRaces

      for (const [run, text] of [
        [searchBuggy, /list is for “co”/u],
        [cartBuggy, /server holds 3/u],
        [authBuggy, /rt_v1 revoked/u],
      ] as const) {
        const scene = yield* startScene(run)
        const view = required(playbackOf(run.report))
        scene
          .expect(inCamera(view.camera.id, "mini-alert"))
          .toHaveText(text)
          .expect(Locator.and(Locator.className("collision-arc"), Locator.className("is-live")))
          .toHaveAttribute("data-fault-tick", String(view.fault?.tick))
      }
    })
  )

  it.effect("shows only the requested hint and routes the active tab through the router", () =>
    Effect.gen(function* tabs() {
      const { checkoutBuggy } = yield* BundledRaces
      const scene = yield* startScene(checkoutBuggy)
      const route = labAt({ tape: "checkout", pr: "buggy" })

      if (!Predicate.isTagged(route, "Lab")) {
        assert.fail("Expected the console")
      }

      scene
        .click(byId("hint-toggle"))
        .expect(byId("fix-hint"))
        .toHaveText(scenarioMeta.checkout.fix)
        .click(byId("hint-toggle"))
        .expect(byId("fix-hint"))
        .toBeAbsent()
        .childEmit(Tabs, "tapes", TabsEvents.Selected({ value: "auth", activationDirection: "right" }))
        .expectExact(Router.patchSearch(AppRoute, route, { tape: "auth", pr: "buggy" }, { history: "push" }))
        .resolve(Router.PatchSearch, "navigated")
        .expect(byId("demos-link"))
        .toHaveAttributes({ href: "/", "aria-label": "All 10 Demos" })
        .click(byId("demos-link"))
        .expectExact(Router.Load.make({ href: "/" }))
        .resolve(Router.Load, "navigated")
    })
  )

  it.effect("does not leave old outcomes or timing controls on an error", () =>
    Effect.gen(function* failRace() {
      const scene = yield* HtmlScene.make(AppNoDeps, { route: labAt() })
      scene
        .expectMount(BenchAudio({ muted: false, schedule: "checkout-buggy-", tick: -1, fault: false, proven: false }))
        .loadFailed("race", new RaceFailed({ line: 4, message: "Could not run the handler" }))
        .expect(Locator.className("monitor-message"))
        .toHaveText(/Run failed on line 4/u)
        .expect(Locator.className("monitor"))
        .toBeAbsent()
        .expect(byId("packet-bus"))
        .toBeAbsent()
    })
  )

  it.effect("renders a route miss without fetching a handler", () =>
    Effect.gen(function* noSignal() {
      const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt("/missing") })
      s.expect(HtmlLocator.role("heading", { name: "Nothing on this channel" }))
        .toExist()
        .expect(byId("home-link"))
        .toHaveAttribute("href", "/")
        .expect(byId("console"))
        .toBeAbsent()
      assert.isTrue(s.queryInfo.every((query) => query.args === undefined))
    })
  )

  it.effect("links home from a nested route under a non-root deployment", () =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const previous = AppRoute.base()
        AppRoute.setBase("/forkrace/")

        return previous
      }),
      () =>
        Effect.gen(function* baseLink() {
          const route = Option.getOrThrow(AppRoute.parse("/forkrace/missing/child"))
          assert.isTrue(Predicate.isTagged(route, "NotFound"))
          const s = yield* HtmlScene.make(AppNoDeps, { route })
          s.expect(byId("home-link")).toHaveAttribute("href", "/forkrace/")
        }),
      (previous) =>
        Effect.sync(() => {
          AppRoute.setBase(previous)
        })
    )
  )

  it("names suspension spans for the method that issued the request", () => {
    assert.strictEqual(spanName("GET /search?q=co", "search"), "fetchSearch")
    assert.strictEqual(spanName("res.json() /search", "search"), "readJson")
    assert.strictEqual(spanName("POST /oauth/token", "auth"), "refreshToken")
    assert.strictEqual(spanName("PATCH /cart", "cart"), "patchCart")
    assert.strictEqual(spanName("validateCart(#1)", "checkout"), "validateCart")
  })
})
