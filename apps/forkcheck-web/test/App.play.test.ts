import { Mount, Router } from "@effect/ui"
import { Dialog, Popover, Tabs, ToggleGroup, Toolbar, Tooltip, TooltipProvider } from "@effect/ui-kit"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator, Story, TestHost } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { Effect, Schema } from "effect"

// @vitest-environment happy-dom
import { DecisionTreeView, PanZoomTree } from "#components/DecisionTreeView"
import { EditorPane } from "#components/EditorPane"
import { initialExploration } from "#domain/StudioState"
import { cameraOf, cameraTransform, layoutTree, zoomAround } from "#domain/TreeLayout"

import { App } from "../src/App.ts"
import { AppRoute } from "../src/routes.ts"
import { appAt, BundledRuns, firstScenario, secondScenario } from "./fixtures.ts"

// The studio as it ships: its own Commands and queries, the real Tabs, Tooltips and ToggleGroups, a memory Router,
// and a checker that answers the bundled models with real runs. A Play doesn't run mount bodies: each step answers
// a live mount as the browser would.

const byId = (id: string) => Locator.attr("id", id)
const world = Locator.className("stree-world")
const treeTab = HtmlLocator.role("tab", { name: "Decision Tree" })
const swimlaneTab = HtmlLocator.role("tab", { name: "Swimlane" })

const play = HtmlPlay.make(App, Router.props(AppRoute))

/**
 * Stands in for the kit Tabs' own `LeavePanel` mount, which a Play answers by name: in the browser it reports a
 * leaving panel's exit transitions finished, and the panel goes.
 */
const LeavePanel = Mount.make("LeavePanel", { args: { value: Schema.String } }, (_node: unknown, { value }) =>
  Effect.succeed({ _tag: "FinishedTransition" as const, value })
)

it.layer(appAt("/"), { buildPerTest: true, timeout: 120_000 })("App on the tree tab, the default, as a Play", (it) => {
  it.effect("keeps the tree's camera while the swimlane is shown", () =>
    Effect.gen(function* () {
      const { firstBuggy } = yield* BundledRuns
      const p = yield* play
      const exploration = initialExploration(firstBuggy)
      const layout = layoutTree(exploration.nodes, new Set(exploration.collapsed))
      const viewport = { width: 800, height: 600 }
      const zoomed = zoomAround(cameraOf(null, layout, viewport, exploration.selectedKey), 2, { x: 120, y: 80 })

      yield* p.expect(treeTab).toHaveAttribute("aria-selected", "true")
      yield* p.mounted(PanZoomTree, { _tag: "Resized", ...viewport })
      yield* p.mounted(PanZoomTree, { _tag: "Wheeled", factor: 2, x: 120, y: 80 })
      yield* p.expect(world).toHaveAttribute("transform", cameraTransform(zoomed))

      // The real Tabs select the swimlane; the studio writes it to the URL, and the Router hands the route back.
      yield* p.click(swimlaneTab)
      yield* p.expect(swimlaneTab).toHaveAttribute("aria-selected", "true")
      // The tree's panel plays its exit, inert, until the browser reports its transitions finished.
      yield* p
        .expect(Locator.attr("aria-labelledby", /-tab-tree$/))
        .toHaveAttributes({ inert: "", "data-ending-style": "" })
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "tree" })
      yield* p.expect(world).toBeAbsent()
      const total = firstBuggy.result.counterexamples[0]!.trace.length
      yield* p.expect(byId("step-pos")).toHaveText(`${total} / ${total}`)
      const router = yield* Router.Router
      assert.strictEqual(router.location().url, "/?tab=swimlane")

      yield* p.click(treeTab)
      // Kept alive: the tree comes back with the camera the user left it at, not a fresh fit.
      yield* p.expect(world).toHaveAttribute("transform", cameraTransform(zoomed))
      // The decision tree is the default tab, so the URL drops it.
      assert.strictEqual(router.location().url, "/")
    })
  )

  it.effect("handles rapid tab switches back to Decision Tree while LeavePanel is still running", () =>
    Effect.gen(function* () {
      const { firstBuggy } = yield* BundledRuns
      const p = yield* play
      const exploration = initialExploration(firstBuggy)
      const layout = layoutTree(exploration.nodes, new Set(exploration.collapsed))
      const viewport = { width: 800, height: 600 }
      const zoomed = zoomAround(cameraOf(null, layout, viewport, exploration.selectedKey), 2, { x: 120, y: 80 })

      yield* p.mounted(PanZoomTree, { _tag: "Resized", ...viewport })
      yield* p.mounted(PanZoomTree, { _tag: "Wheeled", factor: 2, x: 120, y: 80 })
      yield* p.expect(world).toHaveAttribute("transform", cameraTransform(zoomed))

      // Switch away to Swimlane, then immediately switch back to Decision Tree BEFORE LeavePanel finishes.
      yield* p.click(swimlaneTab)
      yield* p.expect(swimlaneTab).toHaveAttribute("aria-selected", "true")
      yield* p.click(treeTab)
      yield* p.expect(treeTab).toHaveAttribute("aria-selected", "true")
      yield* p.expect(world).toHaveAttribute("transform", cameraTransform(zoomed))

      // Repeat rapid bounces without settling LeavePanel in between, then settle LeavePanel for swimlane.
      yield* p.click(swimlaneTab)
      yield* p.click(treeTab)
      yield* p.mounted(LeavePanel, { _tag: "FinishedTransition", value: "swimlane" })
      yield* p.expect(treeTab).toHaveAttribute("aria-selected", "true")
      yield* p.expect(world).toHaveAttribute("transform", cameraTransform(zoomed))
    })
  )

  it.effect("toggles the ? Explain X-ray overlay and opens inline ? popovers cleanly", () =>
    Effect.gen(function* () {
      const p = yield* play
      // Starts OFF by default.
      yield* p.expect(byId("explain-toggle-btn")).toHaveAttribute("aria-pressed", "false")
      yield* p.expect(byId("explain-overlay")).toBeAbsent()

      // Toggle X-ray overlay ON, verify all 4 regions, then dismiss with Escape.
      yield* p.click(byId("explain-toggle-btn"))
      yield* p.expect(byId("explain-toggle-btn")).toHaveAttribute("aria-pressed", "true")
      yield* p.expect(byId("explain-overlay")).toExist()
      yield* p.expect(Locator.attr("data-xray-area", "editor")).toExist()
      yield* p.expect(Locator.attr("data-xray-area", "verdict")).toExist()
      yield* p.expect(Locator.attr("data-xray-area", "tree")).toExist()
      yield* p.expect(Locator.attr("data-xray-area", "inspector")).toExist()
      yield* p.press("Escape")
      yield* p.expect(byId("explain-overlay")).toBeAbsent()
      yield* p.expect(byId("explain-toggle-btn")).toHaveAttribute("aria-pressed", "false")

      // Open Walkthrough popover and verify its 4-part scenario breakdown.
      yield* p.click(byId("walkthrough-btn"))
      yield* p.expect(Locator.attr("data-explain-topic", "walkthrough")).toExist()
      yield* p.expect(Locator.attr("data-explain-topic", "walkthrough")).toHaveText(/1\. The Setup/)
      yield* p.expect(Locator.attr("data-explain-topic", "walkthrough")).toHaveText(/4\. What the Fix changes/)
      yield* p.click(byId("walkthrough-close"))
      yield* p.expect(Locator.attr("data-explain-topic", "walkthrough")).toBeAbsent()

      // Open the Verdict / Find All ? popover.
      yield* p.click(byId("explain-verdict-btn"))
      yield* p.expect(Locator.attr("data-explain-topic", "explain-verdict")).toExist()
      yield* p.click(byId("explain-verdict-close"))
      yield* p.expect(Locator.attr("data-explain-topic", "explain-verdict")).toBeAbsent()
    })
  )

  it.effect("goes back and forward between models, as the browser's buttons do", () =>
    Effect.gen(function* () {
      const p = yield* play
      const router = yield* Router.Router
      assert.strictEqual(p.root.head().title, `${firstScenario.meta.name} · forkcheck`)
      yield* router.navigate(`/?model=${secondScenario.meta.id}`)
      yield* p.expect(byId("status")).toHaveAttribute("data-status", "fail")
      assert.strictEqual(p.root.head().title, `${secondScenario.meta.name} · forkcheck`)
      yield* p.expect(HtmlLocator.role("combobox", { name: "Scenario" })).toHaveValue(secondScenario.meta.id)
      yield* router.back
      yield* p.expect(HtmlLocator.role("combobox", { name: "Scenario" })).toHaveValue(firstScenario.meta.id)
      assert.strictEqual(p.root.head().title, `${firstScenario.meta.name} · forkcheck`)
      yield* router.forward
      yield* p.expect(HtmlLocator.role("combobox", { name: "Scenario" })).toHaveValue(secondScenario.meta.id)
    })
  )
})

it.layer(appAt("/?tab=swimlane"), { buildPerTest: true, timeout: 120_000 })("App on the swimlane, as a Play", (it) => {
  it.effect("steps with the page's arrow keys, but leaves them to a focused tab", () =>
    Effect.gen(function* () {
      const { firstBuggy } = yield* BundledRuns
      const total = firstBuggy.result.counterexamples[0]!.trace.length
      const p = yield* play
      yield* p.expect(byId("step-pos")).toHaveText(`${total} / ${total}`)
      yield* p.press("ArrowLeft")
      yield* p.expect(byId("step-pos")).toHaveText(`${total - 1} / ${total}`)
      // On a tab, the arrows move between tabs and the swimlane stays where it was.
      yield* p.focus(swimlaneTab)
      yield* p.press("ArrowLeft")
      yield* p.expect(treeTab).toBeFocused()
      yield* p.expect(byId("step-pos")).toHaveText(`${total - 1} / ${total}`)
    })
  )

  it.effect("navigates from swimlane to another scenario on the default tree and back/forward without crashing", () =>
    Effect.gen(function* () {
      const p = yield* play
      const router = yield* Router.Router
      yield* router.navigate(`/?model=${secondScenario.meta.id}`)
      yield* p.expect(byId("status")).toHaveAttribute("data-status", "fail")
      yield* p.expect(treeTab).toHaveAttribute("aria-selected", "true")
      yield* router.back
      yield* p.expect(byId("status")).toHaveAttribute("data-status", "fail")
      yield* p.expect(swimlaneTab).toHaveAttribute("aria-selected", "true")
      yield* router.forward
      yield* p.expect(byId("status")).toHaveAttribute("data-status", "fail")
      yield* p.expect(treeTab).toHaveAttribute("aria-selected", "true")
    })
  )
})

it.layer(appAt("/?model=cache-stampede&findAll=true&tab=swimlane"), { buildPerTest: true, timeout: 120_000 })(
  "App with Find All on the cache race, as a Play",
  (it) => {
    it.effect("scrubs the trace, steps it, and opens the How it works dialog on the step it is at", () =>
      Effect.gen(function* () {
        const { cacheFindAll } = yield* BundledRuns
        const total = cacheFindAll.result.counterexamples[0]!.trace.length
        const p = yield* play
        yield* p.expect(byId("status-tally")).toHaveText("2 failing paths · 8 passed")
        yield* p.expect(byId("step-pos")).toHaveText(`${total} / ${total}`)
        yield* p.type(byId("scrubber"), "2")
        yield* p.expect(byId("step-pos")).toHaveText(`3 / ${total}`)
        yield* p
          .expect(Locator.inside(byId("ed-pins"), Locator.attr("data-actor", "reader")))
          .toHaveAttribute("data-status", "yielded")
        yield* p
          .expect(Locator.inside(byId("insp-stacks"), Locator.attr("data-actor", "reader")))
          .toHaveText('readeryieldedLn 23loaded: {"value": "v1", "version": 1}')
        yield* p.click(byId("next"))
        yield* p.expect(byId("step-pos")).toHaveText(`4 / ${total}`)
        yield* p.expect(Locator.inside(byId("ed-pins"), Locator.attr("data-actor", "writer"))).toHaveAttributes({
          "data-status": "yielded",
          "data-line": "30",
        })
        yield* p.expect(HtmlLocator.role("switch", { name: "Find All Bugs" })).toHaveAttribute("aria-checked", "true")
        // On the tree, every failing path runs hot, and the playhead stands where the trace is: the writer's first turn.
        yield* p.click(treeTab)
        yield* p
          .expect(Locator.inside(Locator.attr("data-key", ""), Locator.className("heat-badge")))
          .toHaveText("2✗8✓")
        yield* p.expect(Locator.inside(Locator.attr("data-key", "0,0"), Locator.className("node-playhead"))).toExist()
        yield* p.expect(Locator.className("stree-trail")).toHaveCount(2)
        // The tree has no playbar over it: the page's arrow keys step it, away from the tabs that take them.
        yield* p.expect(byId("playbar")).toBeAbsent()
        yield* p.focus(byId("play"))
        yield* p.press("ArrowRight")
        yield* p.expect(Locator.inside(Locator.attr("data-key", "0,0,1"), Locator.className("node-playhead"))).toExist()
        yield* p.expect(Locator.className("node-playhead")).toHaveCount(1)
        yield* p.press("ArrowLeft")
        yield* p.click(byId("vm-peek-btn"))
        yield* p.expect(Locator.className("peek-popup")).toExist()
        yield* p.expect(byId("vm-peek-step")).toHaveText(`EVENT 4 / ${total} · SCHEDULE`)
        yield* p.expect(Locator.attr("data-clause", "schedule")).toHaveAttribute("class", "peek-line is-active")
        yield* p.expect(byId("vm-peek-explain")).toHaveText(/resumed it with writer/)
        // The arrows step the trace inside the dialog, once each: the page's own shortcut stays out while it is open.
        yield* p.press("ArrowLeft")
        yield* p.expect(byId("vm-peek-step")).toHaveText(`EVENT 3 / ${total} · STEP`)
        yield* p.expect(Locator.attr("data-clause", "yield")).toHaveAttribute("class", "peek-line is-active")
        yield* p.press("ArrowRight")
        yield* p.expect(byId("vm-peek-step")).toHaveText(`EVENT 4 / ${total} · SCHEDULE`)
        yield* p.click(byId("vm-peek-prev"))
        yield* p.expect(byId("vm-peek-step")).toHaveText(`EVENT 3 / ${total} · STEP`)
        yield* p.click(byId("vm-peek-next"))
        // The tree's playhead follows the dialog's steps: back on the writer's first turn.
        yield* p.expect(Locator.inside(Locator.attr("data-key", "0,0"), Locator.className("node-playhead"))).toExist()
        // Escape and the focus it hands back to the VM Peek button are the Dialog's own DOM work, which the built
        // app's browser check (scripts/verify-rhythm.ts) presses for real.
        yield* p.click(byId("vm-peek-close"))
        yield* p.expect(Locator.className("peek-popup")).toBeAbsent()
      })
    )
  }
)

// ---------------------------------------------------------------------------
// The log: the same story wherever the render falls, and each instance replays from it
// ---------------------------------------------------------------------------

/** A session on the swimlane: a step picked, the arrows, and a trip to the tree and back. */
const session = (flush: TestHost.Flush) =>
  Effect.gen(function* () {
    const { firstBuggy } = yield* BundledRuns
    const total = firstBuggy.result.counterexamples[0]!.trace.length
    const p = yield* play
    yield* p.click(Locator.attr("data-idx", "0"))
    yield* p.press("ArrowRight")
    yield* p.expect(byId("step-pos")).toHaveText(`2 / ${total}`)
    yield* p.click(treeTab)
    yield* p.mounted(PanZoomTree, { _tag: "Resized", width: 640, height: 480 })
    yield* p.click(swimlaneTab)
    yield* p.expect(byId("step-pos")).toHaveText(`2 / ${total}`)
    const log = p.root.log()
    // Entry numbers follow the order entries were logged in, which a render that ran earlier or later changes.
    return { log, timeline: TestHost.formatTimeline(log).replace(/#\d+/g, "#") }
  }).pipe(Effect.scoped, Effect.provide(appAt("/?tab=swimlane", { flush })))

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
        ...pathsOf(EditorPane).map((path) => Story.fromLog(EditorPane, log, { path })),
        ...pathsOf(DecisionTreeView).map((path) => Story.fromLog(DecisionTreeView, log, { path })),
        ...pathsOf(Tabs).map((path) => Story.fromLog(Tabs, log, { path })),
        ...pathsOf(ToggleGroup).map((path) => Story.fromLog(ToggleGroup, log, { path })),
        ...pathsOf(Toolbar).map((path) => Story.fromLog(Toolbar, log, { path })),
        ...pathsOf(Tooltip).map((path) => Story.fromLog(Tooltip, log, { path })),
        ...pathsOf(TooltipProvider).map((path) => Story.fromLog(TooltipProvider, log, { path })),
        ...pathsOf(Dialog).map((path) => Story.fromLog(Dialog, log, { path })),
        ...pathsOf(Popover).map((path) => Story.fromLog(Popover, log, { path })),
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
      assert.isAbove(pathsOf(DecisionTreeView).length, 0)
      assert.isAbove(pathsOf(Dialog).length, 0)
      for (const replay of replays) assert.isUndefined(replay.divergence, replay.path)
    }),
  { timeout: 120_000 }
)
