// @vitest-environment happy-dom
/**
 * ForkDeck as it ships, played on `TestHost`: its own Commands and query, the real ui-kit Tabs, ToggleGroups,
 * Tooltips and Dialog, and a memory Router for Back and Forward. The VM is the real inline one, warmed with the calls
 * each Play makes (see `warmDeckVm`), since a settle doesn't wait for the VM's real-time slices.
 */
import { Router } from "@effect/ui"
import { Dialog, Tabs, ToggleGroup, Tooltip, TooltipProvider } from "@effect/ui-kit"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator, Story, TestHost } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { type Context, Effect, Layer } from "effect"

import { CombatLog } from "#components/CombatLog"
import { RulesDialog } from "#components/RulesDialog"

import { App } from "../src/App.ts"
import { AppRoute } from "../src/routes.ts"
import { DeckVm } from "../src/services/DeckVm.ts"
import { appAt, appWith, recommendedUid, uidOf, warmDeckVm } from "./fixtures.ts"

const byClass = Locator.className
const card = (id: string) => Locator.and(byClass("tarot-hand"), Locator.attr("data-card", id))
const button = (name: string) => HtmlLocator.role("button", { name })
const puzzleKey = (key: string) => Locator.and(byClass("puzzle-tab"), Locator.attr("aria-keyshortcuts", key))

const play = HtmlPlay.make(App, Router.props(AppRoute))

/** What the table Play asks of the VM: Puzzle I's proof, its first step and the solve there, Arc Coil, Puzzle II. */
const warmTable = Effect.gen(function* () {
  const vm = yield* DeckVm
  const { report } = yield* vm.initial("brass-warden", "optimal", "exact-lethal")
  yield* vm.initial("gilded-sentinel", "optimal", "exact-lethal")
  const { root, sessionId } = yield* vm.openSession("brass-warden")
  const first = yield* vm.step(sessionId, root.id, recommendedUid(root.view, report))
  yield* vm.solve(sessionId, first.id, "optimal", "exact-lethal")
  yield* vm.step(sessionId, root.id, uidOf(root.view, "arc-coil"))
  yield* vm.openSession("gilded-sentinel")
})

it.layer(appAt("/", warmTable), { buildPerTest: true, timeout: 180_000 })("App, as a Play", (it) => {
  it.effect("steps the proof, switches modes and puzzles, and goes Back and Forward through them", () =>
    Effect.gen(function* () {
      const p = yield* play
      const router = yield* Router.Router
      yield* p.expect(byClass("verdict")).toHaveText("Exact lethal in 4 plays")
      yield* p.expect(byClass("tarot-badge")).toHaveCount(4)

      yield* p.click(button("Step Next"))
      yield* p.expect(byClass("tarot-hand")).toHaveCount(4)
      yield* p.expect(byClass("verdict")).toHaveText("Exact lethal in 3 plays")
      yield* p.expect(byClass("tarot-badge")).toHaveCount(3)

      // Hex left the enemy Vulnerable: clicking its pill opens the kit Tooltip, and clicking again closes it.
      const openTip = Locator.and(byClass("tip"), Locator.attr("data-open"))
      const vulnerableOpen = Locator.and(byClass("pill-vulnerable"), Locator.attr("data-popup-open"))
      yield* p.expect(openTip).toBeAbsent()
      yield* p.click(byClass("pill-vulnerable"))
      yield* p.expect(vulnerableOpen).toExist()
      yield* p.expect(openTip).toHaveCount(1)
      yield* p.expect(openTip).toHaveText(/Vulnerable: takes 50% more/)
      yield* p.click(byClass("pill-vulnerable"))
      yield* p.expect(vulnerableOpen).toBeAbsent()
      yield* p.expect(openTip).toBeAbsent()

      // P is Play by Hand: the mode goes to the URL, the Router hands the route back, and the session stays.
      yield* p.press("p")
      assert.strictEqual(router.location().url, "/?mode=hand")
      yield* p.expect(HtmlLocator.role("button", { name: "Play by Hand" })).toHaveAttribute("aria-pressed", "true")
      yield* p.expect(byClass("bead")).toHaveCount(2)
      yield* p.expect(byClass("tarot-badge")).toHaveCount(0)

      // Back to the start, then a different card: a branch, from the root's untouched world.
      yield* p.click(Locator.attr("data-node", "0"))
      yield* p.expect(Locator.attr("data-node", "0")).toHaveAttribute("aria-current", "step")
      yield* p.expect(byClass("hp-text")).toHaveText("36 / 36 HP")
      yield* p.click(card("arc-coil"))
      yield* p.expect(byClass("hp-text")).toHaveText("28 / 36 HP")
      yield* p.expect(byClass("bead")).toHaveCount(2)
      yield* p.expect(byClass("notice")).toBeAbsent()

      yield* p.click(puzzleKey("2"))
      assert.strictEqual(router.location().url, "/?puzzle=gilded-sentinel&mode=hand")
      yield* p.expect(byClass("boss-name")).toHaveText("The Gilded Sentinel")
      yield* p.expect(byClass("pill-artifact")).toHaveAccessibleName("Artifact 1")

      yield* router.back
      yield* TestHost.settle
      assert.strictEqual(router.location().url, "/?mode=hand")
      yield* p.expect(byClass("boss-name")).toHaveText("The Brass Warden")
      yield* p.expect(byClass("hp-text")).toHaveText("36 / 36 HP")
      yield* p.expect(byClass("bead")).toHaveCount(1)

      yield* router.forward
      yield* TestHost.settle
      yield* p.expect(byClass("boss-name")).toHaveText("The Gilded Sentinel")
      yield* p.expect(byClass("notice")).toBeAbsent()

      // I opens the engine's real source in the kit Dialog; the page's own keys stay out while it is open.
      yield* p.press("i")
      yield* p.expect(byClass("rules-title")).toHaveText("The mutable combat engine")
      yield* p
        .expect(Locator.inside(byClass("rules-code"), Locator.and(byClass("code-line"), byClass("perform"))))
        .toHaveCount(2)
      yield* p
        .expect(byClass("rules-counts"))
        .toHaveText(/^undoMove\(\)\s*0\s*structuredClone\(\)\s*0\s*Turn pauses\s*2/)
      yield* p.click(button("Close"))
      yield* p.expect(byClass("rules-popup")).toBeAbsent()

      // The Rules & Code tab: a highlighted excerpt with Fx.define, both pauses and Fx.use, plus the keys.
      yield* p.click(HtmlLocator.role("tab", { name: "Rules & Code" }))
      yield* p.expect(HtmlLocator.role("tab", { name: "Rules & Code" })).toHaveAttribute("aria-selected", "true")
      yield* p.expect(Locator.inside(byClass("excerpt"), byClass("tk-kw"))).toExist()
      yield* p
        .expect(Locator.inside(byClass("excerpt"), Locator.and(byClass("code-line"), byClass("perform"))))
        .toHaveCount(2)
      yield* p.expect(byClass("panel-rules")).toHaveText(/ForkScript runs that same code three ways/)
      yield* p.expect(byClass("keys-legend")).toExist()
      yield* p.click(button("Open full source →"))
      yield* p.expect(byClass("rules-title")).toHaveText("The mutable combat engine")
      yield* p.expect(Locator.inside(byClass("rules-code"), byClass("tk-fn"))).toExist()
      yield* p.click(button("Close"))
      yield* p.expect(byClass("rules-popup")).toBeAbsent()
    })
  )
})

// ---------------------------------------------------------------------------------------------------------------
// The log: the same steps and table wherever the render falls, and every instance replays from it
// ---------------------------------------------------------------------------------------------------------------

const warmSession = Effect.gen(function* () {
  const vm = yield* DeckVm
  const { report } = yield* vm.initial("brass-warden", "optimal", "exact-lethal")
  const { root, sessionId } = yield* vm.openSession("brass-warden")
  const first = yield* vm.step(sessionId, root.id, recommendedUid(root.view, report))
  yield* vm.solve(sessionId, first.id, "optimal", "exact-lethal")
})

/**
 * A session at the table: a step, the rules dialog open and closed, the log tab, a mode change and a bead. Every
 * session shares one warmed VM, so the solves it shows (wall-clock time included) are the same ones.
 */
const session = (flush: TestHost.Flush, vm: Context.Context<DeckVm>) =>
  Effect.gen(function* () {
    const p = yield* play
    yield* p.click(button("Step Next"))
    yield* p.expect(byClass("verdict")).toHaveText("Exact lethal in 3 plays")
    yield* p.click(button("Full source →"))
    yield* p.expect(byClass("rules-popup")).toExist()
    yield* p.click(button("Close"))
    yield* p.click(HtmlLocator.role("tab", { name: "Log & Piles" }))
    yield* p.expect(HtmlLocator.role("tab", { name: "Log & Piles" })).toHaveAttribute("aria-selected", "true")
    yield* p.click(button("Play by Hand"))
    yield* p.click(Locator.attr("data-node", "0"))
    yield* p.expect(Locator.attr("data-node", "0")).toHaveAttribute("aria-current", "step")
    const log = p.root.log()
    // What the player did and what each step asked of the VM, as logged; the background work around them (the query
    // landing, tooltips mounting) may interleave differently with the render, but never changes the outcome.
    const steps = TestHost.formatTimeline(log)
      .split("\n")
      .filter((line) => /\(dom (click|keydown)\)/.test(line))
      .map((line) => line.replace(/#\d+\s*/, "").trim())
    return { log, steps, model: JSON.stringify(p.root.model()), text: p.root.text() }
  }).pipe(Effect.scoped, Effect.provide(appWith("/", Layer.succeedContext(vm), { flush })))

it.effect(
  "plays the same steps to the same table wherever the render runs",
  () =>
    Effect.gen(function* () {
      const vm = yield* Layer.build(warmDeckVm(warmSession))
      const reference = yield* session("queued", vm)
      assert.isAbove(reference.steps.length, 5)
      assert.match(reference.steps.join("\n"), /RequestedStepNext \(dom click\) -> forkdeck\/StepCard/)
      for (const flush of ["first", "last", { seed: 1 }, { seed: 2 }] as const) {
        const other = yield* session(flush, vm)
        assert.deepStrictEqual(other.steps, reference.steps, JSON.stringify(flush))
        assert.strictEqual(other.model, reference.model, JSON.stringify(flush))
        assert.strictEqual(other.text, reference.text, JSON.stringify(flush))
      }
    }),
  { timeout: 180_000 }
)

it.effect(
  "replays every instance's messages from the log to the same Models, Commands and events",
  () =>
    Effect.gen(function* () {
      const { log } = yield* session("last", yield* Layer.build(warmDeckVm(warmSession)))
      const mounted = log.filter((entry) => entry._tag === "Mounted")
      const pathsOf = (component: unknown) =>
        mounted.filter((entry) => entry.component === component).map((entry) => entry.path)
      const replays = [
        ...pathsOf(App).map((path) => Story.fromLog(App, log, { path })),
        ...pathsOf(RulesDialog).map((path) => Story.fromLog(RulesDialog, log, { path })),
        ...pathsOf(CombatLog).map((path) => Story.fromLog(CombatLog, log, { path })),
        ...pathsOf(Tabs).map((path) => Story.fromLog(Tabs, log, { path })),
        ...pathsOf(ToggleGroup).map((path) => Story.fromLog(ToggleGroup, log, { path })),
        ...pathsOf(Tooltip).map((path) => Story.fromLog(Tooltip, log, { path })),
        ...pathsOf(TooltipProvider).map((path) => Story.fromLog(TooltipProvider, log, { path })),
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
      assert.isAbove(pathsOf(Dialog).length, 0)
      assert.isAbove(pathsOf(CombatLog).length, 0)
      for (const replay of replays) assert.isUndefined(replay.divergence, replay.path)
    }),
  { timeout: 180_000 }
)
