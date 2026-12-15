import { Router } from "@effect/ui"
import { Dialog, Tabs, ToggleGroup, Tooltip, TooltipProvider } from "@effect/ui-kit"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator, Story, TestHost } from "@effect/ui/testing"
import { assert, it as suite } from "@effect/vitest"
import { Effect, Layer, Predicate } from "effect"

import { CodeDrawer } from "#components/code-drawer"
import { CombatLog } from "#components/combat-log"
import { DeckVm } from "#services/deck-vm"
import { SoundEngine } from "#services/sound-engine"

import { App } from "../src/app.ts"
import { AppRoutes } from "../src/routes.ts"
import { appAt, settleGuest } from "./fixtures.ts"

const byClass = Locator.className

const card = (id: string) => Locator.and(byClass("tarot-hand"), Locator.attr("data-card", id))

const button = (name: string) => HtmlLocator.role("button", { name })

const puzzleKey = (key: string) => Locator.and(byClass("puzzle-tab"), Locator.attr("aria-keyshortcuts", key))

const play = HtmlPlay.make(App, Router.props(AppRoutes))

suite.layer(appAt("/"), { buildPerTest: true, excludeTestServices: true })("App, as a Play", (it) => {
  it.effect("steps the proof, switches modes and puzzles, and goes Back and Forward through them", () =>
    Effect.gen(function* navigateTable() {
      const p = yield* play
      yield* settleGuest(p.root)
      const router = yield* Router.Router
      yield* p.expect(byClass("gauge")).toHaveAttribute("data-lethal", "100%")
      yield* p.expect(byClass("tarot-badge")).toHaveCount(4)

      yield* p.click(button("Step Next"))

      yield* settleGuest(p.root)
      yield* p.expect(byClass("tarot-hand")).toHaveCount(4)
      yield* p.expect(byClass("gauge")).toHaveAttribute("data-lethal", "100%")
      yield* p.expect(byClass("tarot-badge")).toHaveCount(3)

      const openTip = Locator.and(byClass("tip"), Locator.attr("data-open"))
      const vulnerableOpen = Locator.and(byClass("pill-vulnerable"), Locator.attr("data-popup-open"))
      yield* p.expect(openTip).toBeAbsent()
      yield* p.click(byClass("pill-vulnerable"))
      yield* settleGuest(p.root)
      yield* p.expect(vulnerableOpen).toExist()
      yield* p.expect(openTip).toHaveCount(1)
      yield* p.expect(openTip).toHaveText(/Vulnerable: takes 50% more/u)
      yield* p.click(byClass("pill-vulnerable"))
      yield* settleGuest(p.root)
      yield* p.expect(vulnerableOpen).toBeAbsent()
      yield* p.expect(openTip).toBeAbsent()

      yield* p.press("p")

      yield* settleGuest(p.root)
      assert.strictEqual(router.location().url, "/?mode=hand")
      yield* p.expect(HtmlLocator.role("button", { name: "Play by Hand" })).toHaveAttribute("aria-pressed", "true")
      yield* p.expect(byClass("bead")).toHaveCount(2)
      yield* p.expect(byClass("tarot-badge")).toHaveCount(0)

      yield* p.click(Locator.attr("data-node", "0"))

      yield* settleGuest(p.root)
      yield* p.expect(Locator.attr("data-node", "0")).toHaveAttribute("aria-current", "step")
      yield* p.expect(byClass("hp-text")).toHaveText("36 / 36 HP")
      yield* p.click(card("arc-coil"))
      yield* settleGuest(p.root)
      yield* p.expect(byClass("hp-text")).toHaveText("28 / 36 HP")
      yield* p.expect(byClass("bead")).toHaveCount(3)
      yield* p.expect(byClass("notice")).toBeAbsent()

      yield* p.click(puzzleKey("2"))

      yield* settleGuest(p.root)
      assert.strictEqual(router.location().url, "/?puzzle=gilded-sentinel&mode=hand")
      yield* p.expect(byClass("boss-name")).toHaveText("The Gilded Sentinel")
      yield* p.expect(byClass("pill-artifact")).toHaveAccessibleName("Artifact 1")

      yield* router.back
      yield* TestHost.settle
      yield* settleGuest(p.root)
      assert.strictEqual(router.location().url, "/?mode=hand")
      yield* p.expect(byClass("boss-name")).toHaveText("The Brass Warden")
      yield* p.expect(byClass("hp-text")).toHaveText("36 / 36 HP")
      yield* p.expect(byClass("bead")).toHaveCount(1)

      yield* router.forward
      yield* TestHost.settle
      yield* settleGuest(p.root)
      yield* p.expect(byClass("boss-name")).toHaveText("The Gilded Sentinel")
      yield* p.expect(byClass("notice")).toBeAbsent()

      yield* p.press("i")

      yield* settleGuest(p.root)
      yield* p.expect(byClass("rules-title")).toHaveText("Mutable combat loop, swappable handlers")
      yield* p
        .expect(Locator.inside(byClass("rules-code"), Locator.and(byClass("code-line"), byClass("perform"))))
        .toHaveCount(2)
      yield* p.expect(byClass("code-counts")).toHaveText(/0 undoMove.*0 structuredClone.*2 Turn pauses/u)
      yield* p.click(Locator.attr("data-code-tab", "handlers"))
      yield* settleGuest(p.root)
      yield* p.expect(Locator.attr("data-excerpt", "handlers")).toHaveText(/async function driveSession/u)
      yield* p.expect(Locator.attr("data-excerpt", "handlers")).toHaveText(/function solveExpectimax/u)
      yield* p.click(button("Close"))
      yield* settleGuest(p.root)
      yield* p.expect(byClass("rules-popup")).toBeAbsent()
    })
  )
})

const deterministicDeckVm = Layer.effect(
  DeckVm,
  Effect.gen(function* makeDeterministicDeckVm() {
    const vm = yield* DeckVm

    return DeckVm.of({
      ...vm,
      solve: (sessionId, nodeId, mode, objective) =>
        vm
          .solve(sessionId, nodeId, mode, objective)
          .pipe(Effect.map((report) => ({ ...report, stats: { ...report.stats, durationMs: 0 } }))),
    })
  })
).pipe(Layer.provide(DeckVm.layerInline))

const deterministicAppAt = (url: string, flush: TestHost.Flush) =>
  Layer.mergeAll(Router.memory({ routes: AppRoutes, url }), SoundEngine.layerNoop, deterministicDeckVm).pipe(
    Layer.provideMerge(TestHost.layer({ flush }))
  )

const session = (flush: TestHost.Flush) =>
  Effect.gen(function* runSession() {
    const p = yield* play
    yield* settleGuest(p.root)
    yield* p.click(button("Step Next"))
    yield* settleGuest(p.root)
    yield* p.expect(byClass("gauge")).toHaveAttribute("data-lethal", "100%")
    yield* p.click(button("Inspect Code"))
    yield* settleGuest(p.root)
    yield* p.expect(byClass("rules-popup")).toExist()
    yield* p.click(button("Close"))
    yield* settleGuest(p.root)
    yield* p.click(HtmlLocator.role("tab", { name: "Combat Log" }))
    yield* settleGuest(p.root)
    yield* p.expect(HtmlLocator.role("tab", { name: "Combat Log" })).toHaveAttribute("aria-selected", "true")
    yield* p.click(button("Play by Hand"))
    yield* settleGuest(p.root)
    yield* p.click(Locator.attr("data-node", "0"))
    yield* settleGuest(p.root)
    yield* p.expect(Locator.attr("data-node", "0")).toHaveAttribute("aria-current", "step")
    const log = p.root.log()

    const steps = TestHost.formatTimeline(log)
      .split("\n")
      .filter((line) => /\(dom (?:click|keydown)\)/u.test(line))
      .map((line) => line.replace(/#\d+\s*/u, "").trim())

    const current = p.root.model()

    return {
      log,
      steps,
      model: current === undefined ? undefined : { ...current, solves: Object.keys(current.solves) },
      text: p.root.text(),
    }
  }).pipe(Effect.scoped, Effect.provide(deterministicAppAt("/", flush)))

suite.live("plays the same steps to the same table wherever the render runs", () =>
  Effect.gen(function* replayAcrossSchedulers() {
    const [reference, ...others] = yield* Effect.all(
      [session("queued"), session("first"), session("last"), session({ seed: 1 }), session({ seed: 2 })],
      { concurrency: 5 }
    )

    assert.isAbove(reference.steps.length, 5)
    assert.match(reference.steps.join("\n"), /RequestedStepNext \(dom click\) -> forkdeck\/StepCard/u)

    for (const other of others) {
      assert.deepStrictEqual(other.steps, reference.steps)
      assert.deepStrictEqual(other.model, reference.model)
      assert.strictEqual(other.text, reference.text)
    }
  })
)

suite.live("replays every instance's messages from the log to the same Models, Commands and events", () =>
  Effect.gen(function* replayMessageLog() {
    const { log } = yield* session("last")
    const mounted = log.filter((entry) => Predicate.isTagged(entry, "Mounted"))

    const pathsOf = (
      component:
        | typeof App
        | typeof CodeDrawer
        | typeof CombatLog
        | typeof Tabs
        | typeof ToggleGroup
        | typeof Tooltip
        | typeof TooltipProvider
        | typeof Dialog
    ) => mounted.filter((entry) => entry.component === component).map((entry) => entry.path)

    const replays = [
      ...pathsOf(App).map((path) => Story.fromLog(App, log, { path })),
      ...pathsOf(CodeDrawer).map((path) => Story.fromLog(CodeDrawer, log, { path })),
      ...pathsOf(CombatLog).map((path) => Story.fromLog(CombatLog, log, { path })),
      ...pathsOf(Tabs).map((path) => Story.fromLog(Tabs, log, { path })),
      ...pathsOf(ToggleGroup).map((path) => Story.fromLog(ToggleGroup, log, { path })),
      ...pathsOf(Tooltip).map((path) => Story.fromLog(Tooltip, log, { path })),
      ...pathsOf(TooltipProvider).map((path) => Story.fromLog(TooltipProvider, log, { path })),
      ...pathsOf(Dialog).map((path) => Story.fromLog(Dialog, log, { path })),
    ]

    assert.sameMembers(
      replays.map((replay) => replay.path),
      mounted.map((entry) => entry.path)
    )
    assert.include(
      replays.map((replay) => replay.path),
      "/App"
    )
    assert.isAbove(pathsOf(Dialog).length, 0)
    assert.isAbove(pathsOf(CombatLog).length, 0)

    for (const replay of replays) {
      assert.isUndefined(replay.divergence, replay.path)
    }
  })
)
