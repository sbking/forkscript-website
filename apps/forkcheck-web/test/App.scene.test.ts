import { Router, Subscription } from "@effect/ui"
import { Dialog, DialogEvents, Tabs, TabsEvents } from "@effect/ui-kit"
import { BrowserHost } from "@effect/ui/html"
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { webMcpInspector } from "@forkscript-website/forkscript-runtime/webmcp"
import type { WebMcpToolInput, WebMcpToolResult } from "@forkscript-website/forkscript-runtime/webmcp"
import { Effect, Layer, Record, Schema } from "effect"

// @vitest-environment happy-dom
import { DecisionTreeView, DecisionTreeViewEvents } from "#components/DecisionTreeView"
import { EditorPane, EditorPaneEvents } from "#components/EditorPane"
import { ForkcheckWebMcp, ForkcheckWebMcpState, WebMcpIntent } from "#components/forkcheck-webmcp"
import { TrackSplitter } from "#components/ResizeSplitter"
import { AttachRhythmOverlay } from "#components/RhythmOverlay"
import { FollowPlayhead } from "#components/SwimlaneView"
import { RestorePreferences, WarmVm } from "#components/TopBar"
import { RevealLitLine } from "#components/VmPeekModal"
import {
  bundledSource,
  defaultSearchOptions,
  fingerprintOf,
  initialExploration,
  isCollapsedNode,
  isLeafKind,
  keyOfPath,
  liveFramesAt,
  pathOfKey,
  type StudioRun,
} from "#domain/StudioState"

import {
  App,
  AppMessage,
  AppNoDeps,
  COPY_FAILED_NOTICE,
  CopyReplay,
  InspectPath,
  ProbePrefix,
  RunCheck,
} from "../src/App.ts"
import { AppRoute } from "../src/routes.ts"
import { CheckerClient } from "../src/services/CheckerClient.ts"
import {
  BundledRuns,
  cacheScenario,
  checkSource,
  firstScenario,
  PlatformTest,
  routeAt,
  secondScenario,
  studioAt,
  webMcpMountAt,
} from "./fixtures.ts"

const byId = (id: string) => Locator.attr("id", id)

/** A model with two assertions where only the second, on line 8, can fail. */
const twoAsserts = `import type { CheckAPI } from "@forkscript-website/forkcheck-core"

export default function twoAsserts(m: CheckAPI) {
  let flipped = false
  m.spawn('worker', () => {
    flipped = m.maybe('flip')
    m.assert(true, 'the first check holds')
    m.assert(!flipped, 'the second check fails once flipped')
  })
}
`

/** The studio at `route` with every mount of its own acknowledged, as the browser would answer them. */
const openAt = (route: AppRoute) =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, { route })
    s.expectMount(AttachRhythmOverlay({ mode: "off" }))
      .mounted(RestorePreferences, { theme: "light", grid: null, apple: false })
      .mounted(WarmVm, { _tag: "Ready", kind: "worker" })
    return s
  })

/**
 * The studio with `run` as its InitialCheck, on the decision tree unless `search` names the swimlane. The swimlane
 * keeps its selected row in view from the start.
 */
const open = (run: StudioRun, search: Record<string, string> = {}) =>
  Effect.gen(function* () {
    const webMcp = webMcpMountAt(studioAt(search), run)
    const s = yield* openAt(studioAt(search))
    s.loaded("initial", run).expectMount(TrackSplitter()).expectMount(webMcp)
    if (search["tab"] === "swimlane") s.expectMount(FollowPlayhead())
    return s
  })

it.layer(BundledRuns.layer, { timeout: 120_000 })("App scene", (it) => {
  describe("the verdict", () => {
    it.effect("shows the buggy variant's bug, its size in one line, its replay and the way to the fix", () =>
      Effect.gen(function* () {
        const { firstBuggy } = yield* BundledRuns
        const s = yield* open(firstBuggy)
        const { branches, completed } = firstBuggy.result.metrics
        s.expect(byId("status"))
          .toHaveAttribute("data-status", "fail")
          .expect(byId("status"))
          .toHaveText(/^BUG FOUND · \d+ DECISIONS?/)
          .expect(byId("status-msg"))
          .toHaveText(firstBuggy.result.counterexamples[0]!.message)
          .expect(byId("status-stats"))
          .toHaveText(new RegExp(`^${branches} branches · ${completed} passed · [\\d.]+ ms$`))
          .expect(byId("copy-replay"))
          .toHaveText("Copy replay")
          .expect(byId("copy-replay"))
          .toHaveAttribute("data-replay", firstBuggy.result.counterexamples[0]!.decisions.join(","))
          .expect(byId("compare-variant"))
          .toHaveText("Compare Fix →")
          .expect(byId("find-all"))
          .toHaveAttributes({ role: "switch", "aria-checked": "false" })
          .expect(byId("vm-peek-btn"))
          .toHaveText("How it works")
          .expect(Locator.attr("aria-label", "Cycle 24px rhythm grid overlay"))
          .toBeAbsent()
          .expect(byId("vm"))
          .toHaveAttribute("data-state", "ready")
          .expect(byId("vm"))
          .toHaveText("")
          .expect(byId("result"))
          .toHaveAttribute("data-state", "done")
          .click(byId("compare-variant"))
          .expectExact(Router.patchSearch(AppRoute, studioAt(), { variant: "fixed" }))
          .resolve(Router.PatchSearch, "navigated")
      })
    )

    it.effect("shows the fixed variant passing", () =>
      Effect.gen(function* () {
        const { firstFixed } = yield* BundledRuns
        const s = yield* open(firstFixed, { variant: "fixed" })
        s.expect(byId("status"))
          .toHaveAttribute("data-status", "pass")
          .expect(byId("status"))
          .toHaveText(/^VERIFIED · 0 BUGS/)
          .expect(byId("compare-variant"))
          .toHaveText("← View Buggy")
          .expect(byId("app-shell"))
          .toHaveAttribute("data-variant", "fixed")
      })
    )

    it.effect("says when the check worker is unavailable", () =>
      Effect.gen(function* () {
        const { firstBuggy } = yield* BundledRuns
        const webMcp = webMcpMountAt(studioAt(), firstBuggy)
        const s = yield* HtmlScene.make(AppNoDeps, { route: studioAt() })
        s.expectMount(AttachRhythmOverlay({ mode: "off" }))
          .mounted(RestorePreferences, { theme: null, grid: null, apple: true })
          .mounted(WarmVm, { _tag: "Failed", message: "blocked by policy" })
          .loaded("initial", firstBuggy)
          .expectMount(TrackSplitter())
          .expectMount(webMcp)
          .expect(byId("vm"))
          .toHaveAttribute("data-state", "failed")
          .expect(byId("vm"))
          .toHaveText("Checks can't run in this browser")
          .expect(HtmlLocator.role("status"))
          .toHaveText("The check worker is unavailable: blocked by policy")
      })
    )
  })

  describe("the swimlane", () => {
    const swimlane = { tab: "swimlane" }

    it.effect("steps with the stepper, a click, the keyboard on a row, and the page's arrow keys", () =>
      Effect.gen(function* () {
        const { firstBuggy } = yield* BundledRuns
        const s = yield* open(firstBuggy, swimlane)
        const total = firstBuggy.result.counterexamples[0]!.trace.length
        const row = (index: number) => Locator.attr("data-idx", String(index))
        // The swimlane opens on the violation, the trace's last step.
        s.expect(byId("step-pos"))
          .toHaveText(`${total} / ${total}`)
          .expect(byId("next"))
          .toBeDisabled()
          .expect(row(total - 1))
          .toHaveAttributes({ "aria-current": "step", tabindex: "0" })
          .click(byId("prev"))
          .expect(byId("step-pos"))
          .toHaveText(`${total - 1} / ${total}`)
          .click(row(0))
          .expect(byId("step-pos"))
          .toHaveText(`1 / ${total}`)
          .expect(byId("prev"))
          .toBeDisabled()
          .keydown(row(1), "Enter")
          .expectDefaultPrevented()
          .expect(byId("step-pos"))
          .toHaveText(`2 / ${total}`)
          // Tab moves focus as usual: a row only takes Enter and Space.
          .keydown(row(1), "Tab")
        assert.isFalse(s.defaultPrevented)
        s.expectIgnored()
          .fireDocument("keydown", { key: "ArrowRight" })
          .expect(byId("step-pos"))
          .toHaveText(`3 / ${total}`)
          .fireDocument("keydown", { key: "ArrowLeft" })
          .expect(byId("step-pos"))
          .toHaveText(`2 / ${total}`)
          // A key a control already took, or typed into a field, doesn't step as well.
          .fireDocument("keydown", { key: "ArrowLeft", defaultPrevented: true })
          .expectIgnored()
          .fireDocument("keydown", { key: "ArrowLeft", editable: true })
          .expectIgnored()
          .expect(byId("step-pos"))
          .toHaveText(`2 / ${total}`)
      })
    )

    it.effect("steps once per arrow on the scrubber, which cancels its own move", () =>
      Effect.gen(function* () {
        const { firstBuggy } = yield* BundledRuns
        const s = yield* open(firstBuggy, swimlane)
        const total = firstBuggy.result.counterexamples[0]!.trace.length
        s.expect(byId("scrubber"))
          .toBeDisabled(false)
          .keydown(byId("scrubber"), "ArrowLeft")
          .expectDefaultPrevented()
          .expect(byId("step-pos"))
          .toHaveText(`${total - 1} / ${total}`)
          .keydown(byId("scrubber"), "ArrowRight")
          .expectDefaultPrevented()
          .expect(byId("step-pos"))
          .toHaveText(`${total} / ${total}`)
          // The page's own shortcut sees the cancelled key, and leaves it.
          .fireDocument("keydown", { key: "ArrowLeft", defaultPrevented: true })
          .expectIgnored()
          .expect(byId("step-pos"))
          .toHaveText(`${total} / ${total}`)
      })
    )

    it.effect("steps with the arrow keys on the tree tab too, once there is a trace", () =>
      Effect.gen(function* () {
        const { firstBuggy } = yield* BundledRuns
        const total = firstBuggy.result.counterexamples[0]!.trace.length
        const trace = firstBuggy.result.counterexamples[0]!.trace
        // The tree has no playbar: the inspector's stacks show which step the keys reached.
        const stacksAt = (step: number) =>
          liveFramesAt(trace, step)
            .map((frame) => `${frame.actorId}:${frame.status}`)
            .join(" ")
        // The latest earlier step whose stacks differ from the last one's, so the keys' moves show.
        let earlier = total - 2
        while (earlier > 0 && stacksAt(earlier) === stacksAt(total - 1)) earlier--
        assert.notStrictEqual(stacksAt(earlier), stacksAt(total - 1))
        const shows = (step: number) => {
          for (const frame of liveFramesAt(trace, step)) {
            s.expect(
              Locator.inside(byId("insp-stacks"), Locator.attr("data-actor-id", String(frame.actorId)))
            ).toHaveAttribute("data-status", frame.status)
          }
        }
        const s = yield* open(firstBuggy, { tab: "tree" })
        s.expect(byId("playbar")).toBeAbsent()
        shows(total - 1)
        for (let step = total - 1; step > earlier; step--) s.fireDocument("keydown", { key: "ArrowLeft" })
        shows(earlier)
        for (let step = earlier; step < total - 1; step++) s.fireDocument("keydown", { key: "ArrowRight" })
        shows(total - 1)
      })
    )
  })

  // The editor and the tree draw their own views, which a scene of the studio doesn't render: their pins, heatmap and
  // playhead are in the components' scenes and the Play.
  describe("lockstep playback", () => {
    const cache = { model: cacheScenario.meta.id, tab: "swimlane" }
    const stack = (actor: string) => Locator.inside(byId("insp-stacks"), Locator.attr("data-actor", actor))

    it.effect("jumps the editor to the line an actor's stack card names", () =>
      Effect.gen(function* () {
        const { cacheBuggy } = yield* BundledRuns
        const s = yield* open(cacheBuggy, cache)
        s.type(byId("scrubber"), "3")
          .expect(Locator.inside(stack("reader"), Locator.className("stack-line")))
          .toHaveText("Ln 23")
          .expect(byId("app-shell"))
          .toHaveAttribute("data-mobile-view", "trace")
          .click(Locator.inside(stack("reader"), Locator.className("stack-line")))
          .expectHandled()
          // On a phone the line is in the Code view: the tap switches to it.
          .expect(byId("app-shell"))
          .toHaveAttribute("data-mobile-view", "code")
      })
    )

    it.effect("moves the swimlane and the inspector's stacks together", () =>
      Effect.gen(function* () {
        const { cacheBuggy } = yield* BundledRuns
        const s = yield* open(cacheBuggy, cache)
        const total = cacheBuggy.spine!.trace.length
        s.expect(byId("playbar"))
          .toExist()
          .expect(byId("step-pos"))
          .toHaveText(`${total} / ${total}`)
          .expect(byId("scrubber"))
          .toHaveAttributes({ min: "0", max: String(total - 1) })
          // The violation: both actors are done, and hold no locals any more.
          .expect(stack("reader"))
          .toHaveAttribute("data-status", "done")
          .expect(Locator.className("stack-local"))
          .toHaveCount(0)
          // Scrub to the writer's first turn: the reader is parked in `m.yield`, holding what it loaded.
          .type(byId("scrubber"), "3")
          .expect(byId("step-pos"))
          .toHaveText(`4 / ${total}`)
          .expect(Locator.attr("data-idx", "3"))
          .toHaveAttribute("aria-current", "step")
          .expect(stack("reader"))
          .toHaveText('readeryieldedLn 23loaded: {"value": "v1", "version": 1}')
          // The scheduler picks the writer here: its recorded status stands, marked as the pick's actor.
          .expect(stack("writer"))
          .toHaveText("writeryieldednextLn 30")
          .expect(stack("writer"))
          .toHaveAttribute("data-scheduled", "true")
          .expect(Locator.attr("data-scheduled", "true"))
          .toHaveCount(1)
          .expect(Locator.inside(stack("reader"), Locator.className("lane-dot")))
          .toExist()
          .expect(stack("reader"))
          .toHaveAttribute("class", "stack-card lane-0 is-yielded")
          .expect(stack("writer"))
          .toHaveAttribute("class", "stack-card lane-1 is-yielded is-next")
      })
    )

    it.effect("plays from the top on a Stream.tick Subscription, and pauses on Pause", () =>
      Effect.gen(function* () {
        const { cacheBuggy } = yield* BundledRuns
        const s = yield* open(cacheBuggy, cache)
        const total = cacheBuggy.spine!.trace.length
        s.expect(byId("play"))
          .toHaveText("▶Play Trace")
          .click(byId("play"))
          .expect(byId("play"))
          .toHaveAttribute("aria-pressed", "true")
          .expect(byId("play"))
          .toHaveText("⏸Pause")
          .expect(byId("step-pos"))
          .toHaveText(`1 / ${total}`)
          .expect(Locator.attr("data-idx", "0"))
          .toHaveAttribute("aria-current", "step")
          .subscription(Subscription.keyOf("playback", 650), AppMessage.TickedPlayback())
          .expect(byId("step-pos"))
          .toHaveText(`2 / ${total}`)
          // One speed button cycles 1× → 2× → 0.5×.
          .expect(byId("speed-btn"))
          .toHaveText("1×")
          .click(byId("speed-btn"))
          .expect(byId("speed-btn"))
          .toHaveAttribute("data-speed", "2")
          .click(byId("speed-btn"))
          .expect(byId("speed-btn"))
          .toHaveText("0.5×")
          .subscription(Subscription.keyOf("playback", 1200), AppMessage.TickedPlayback())
          .expect(byId("step-pos"))
          .toHaveText(`3 / ${total}`)
          .click(byId("play"))
          .expect(byId("play"))
          .toHaveAttribute("aria-pressed", "false")
      })
    )

    it.effect("plays the tree from its own bar, with no playbar over it, and the inspector follows the stacks", () =>
      Effect.gen(function* () {
        const { cacheBuggy } = yield* BundledRuns
        const s = yield* open(cacheBuggy, { ...cache, tab: "tree" })
        const tick = () => s.subscription(Subscription.keyOf("playback", 650), AppMessage.TickedPlayback())
        s.expect(byId("playbar"))
          .toBeAbsent()
          .expect(byId("scrubber"))
          .toBeAbsent()
          .expect(Locator.text("WATCHED STATE (FINAL)"))
          .toExist()
          // Played through already: the tree's Play starts from the top.
          .childEmit(DecisionTreeView, DecisionTreeViewEvents.RequestedTogglePlay())
          // The first event is the scheduler's pick of the reader: its recorded status, marked as the pick's actor.
          .expect(stack("reader"))
          .toHaveAttribute("data-status", "yielded")
          .expect(stack("reader"))
          .toHaveAttribute("data-scheduled", "true")
        tick()
        tick()
        tick()
        tick()
        // The scheduler's pick of the writer, both actors as recorded: the writer marked as the one it resumes.
        s.expect(stack("writer"))
          .toHaveAttribute("data-status", "yielded")
          .expect(stack("writer"))
          .toHaveAttribute("data-scheduled", "true")
          .expect(stack("reader"))
          .toHaveAttribute("data-status", "yielded")
          // Paused, the next tick moves nothing.
          .childEmit(DecisionTreeView, DecisionTreeViewEvents.RequestedTogglePlay())
          .expect(byId("playbar"))
          .toBeAbsent()
      })
    )
  })

  describe("find all", () => {
    it.effect("tallies every failing path beside the verdict and turns the tree into a heatmap", () =>
      Effect.gen(function* () {
        const { cacheFindAll } = yield* BundledRuns
        const s = yield* open(cacheFindAll, { model: cacheScenario.meta.id, findAll: "true", tab: "tree" })
        s.expect(byId("status"))
          .toHaveAttribute("data-status", "fail")
          .expect(byId("status-tally"))
          .toHaveText("2 failing paths · 8 passed")
          // The tally counts the passing paths, so the run's size beside it doesn't repeat them.
          .expect(byId("status-stats"))
          .toHaveText(new RegExp(`^${cacheFindAll.result.metrics.branches} branches · [\\d.]+ ms$`))
          .expect(byId("find-all"))
          .toHaveAttribute("aria-checked", "true")
          .expect(byId("find-all"))
          .toHaveAttribute("title", "Showing failures found within the search budget")
          .expect(byId("find-all"))
          .toHaveText("Find All Bugs")
          .click(byId("find-all"))
          .expectExact(
            Router.patchSearch(AppRoute, studioAt({ model: cacheScenario.meta.id, findAll: "true", tab: "tree" }), {
              findAll: false,
            })
          )
          .resolve(Router.PatchSearch, "navigated")
          // The bundled model's check follows the budget: it is fetched afresh without Find All.
          .keepPending("initial")
      })
    )

    it.effect("replays and copies the failing leaf the tree picks, not just the first counterexample", () =>
      Effect.gen(function* () {
        const { cacheFindAll } = yield* BundledRuns
        const s = yield* open(cacheFindAll, { model: cacheScenario.meta.id, findAll: "true", tab: "tree" })
        const [first, second] = cacheFindAll.result.counterexamples
        assert.isDefined(first)
        assert.isDefined(second)
        assert.notDeepEqual(second.decisions, first.decisions)
        const key = keyOfPath(second.branchPath)
        const source = bundledSource(cacheScenario.meta.id, "buggy")
        const spine = yield* Effect.flatMap(CheckerClient, (checker) =>
          checker.inspectPath(source, second.branchPath, { maxDepth: defaultSearchOptions.maxDepth })
        ).pipe(Effect.provide(CheckerClient.layerInline))
        s.expect(byId("copy-replay"))
          .toHaveAttribute("data-replay", first.decisions.join(","))
          .childEmit(DecisionTreeView, DecisionTreeViewEvents.PickedNode({ key }))
          .expectExact(InspectPath)
          .resolve(
            InspectPath,
            AppMessage.SucceededInspectPath({ fingerprint: cacheFindAll.fingerprint, requestId: 1, key, spine })
          )
          .expect(byId("copy-replay"))
          .toHaveAttribute("data-replay", second.decisions.join(","))
          .click(byId("copy-replay"))
          .expectExact(CopyReplay.make({ decisions: second.decisions.join(",") }))
          // "Copied" waits for the clipboard to take the decisions.
          .expect(byId("copy-replay"))
          .toHaveText("Copy replay")
          .resolve(CopyReplay, AppMessage.SucceededCopyReplay())
          .expect(byId("copy-replay"))
          .toHaveText("Copied")
      })
    )

    it.effect("says nothing extra without Find All", () =>
      Effect.gen(function* () {
        const { cacheBuggy } = yield* BundledRuns
        const s = yield* open(cacheBuggy, { model: cacheScenario.meta.id, tab: "tree" })
        s.expect(byId("status-tally")).toBeAbsent().expect(byId("find-all")).toHaveAttribute("aria-checked", "false")
      })
    )
  })

  describe("the VM Peek dialog", () => {
    it.effect("shows the run's live VM counters and the handler clause of the selected step", () =>
      Effect.gen(function* () {
        const { cacheFindAll } = yield* BundledRuns
        const s = yield* open(cacheFindAll, { model: cacheScenario.meta.id, findAll: "true" })
        const metrics = cacheFindAll.result.metrics
        const counter = (id: string) =>
          Locator.inside(Locator.attr("data-counter", id), Locator.className("peek-counter-value"))
        assert.isAbove(metrics.continuationsCaptured, 0)
        assert.isAbove(metrics.continuationsResumed, 0)
        assert.isAbove(metrics.worldsForked, 0)
        const popup = Locator.className("peek-popup")
        s.expect(popup)
          .toBeAbsent()
          .click(byId("vm-peek-btn"))
          .expectMount(RevealLitLine())
          .expect(byId("vm-peek-btn"))
          .toHaveAttribute("aria-expanded", "true")
          .expect(popup)
          .toExist()
          .expect(HtmlLocator.role("dialog", { name: "How forkcheck runs this" }))
          .toExist()
          .expect(counter("captured"))
          .toHaveText(String(metrics.continuationsCaptured))
          .expect(counter("resumed"))
          .toHaveText(String(metrics.continuationsResumed))
          .expect(counter("worlds"))
          .toHaveText(String(metrics.worldsForked))
          .expect(counter("schedule"))
          .toHaveText(String(metrics.scheduleForks))
          .expect(counter("branches"))
          .toHaveText(String(metrics.branches))
          .expect(counter("fault"))
          .toHaveText(String(metrics.choiceForks))
          .expect(counter("completed"))
          .toHaveText(String(metrics.completed))
          .expect(counter("elapsed"))
          .toHaveText(`${metrics.elapsedMs.toFixed(1)} ms`)
          .expect(Locator.className("peek-counter"))
          .toHaveCount(8)
          // The violation: the assert clause and the prune that aborts its world.
          .expect(byId("vm-peek-step"))
          .toHaveText(/ASSERT$/)
          .expect(Locator.attr("data-clause", "assert"))
          .toHaveAttribute("class", "peek-line is-active")
          .expect(Locator.attr("data-clause", "handle"))
          .toHaveAttribute("class", "peek-line is-active")
          .expect(Locator.attr("data-clause", "schedule"))
          .toHaveAttribute("class", "peek-line")
          // Breadth first: the handler queues each captured fork into its Fx.shared queue.
          .expect(Locator.className("peek-code"))
          .toHaveText(/queue\.value\.push\(/)
          // The dialog's own Escape and Close ask the studio to close it.
          .childEmit(Dialog, "vm-peek", DialogEvents.RequestedClose({ reason: "escape-key" }))
          .expect(popup)
          .toBeAbsent()
          .expect(byId("vm-peek-btn"))
          .toHaveAttribute("aria-expanded", "false")
          // Behind any other modal, the arrows leave the trace alone.
          .fireDocument("keydown", { key: "ArrowLeft", modal: true })
          .expectIgnored()
      })
    )

    it.effect("steps and plays the trace from inside the dialog, by its buttons and its arrow keys", () =>
      Effect.gen(function* () {
        const { cacheBuggy } = yield* BundledRuns
        const s = yield* open(cacheBuggy, { model: cacheScenario.meta.id, tab: "swimlane" })
        const total = cacheBuggy.spine!.trace.length
        s.click(byId("vm-peek-btn"))
          .expectMount(RevealLitLine())
          .expect(byId("vm-peek-step"))
          .toHaveText(new RegExp(`^EVENT ${total} / ${total}`))
          .expect(byId("vm-peek-next"))
          .toBeDisabled()
          .click(byId("vm-peek-prev"))
          .expect(byId("vm-peek-step"))
          .toHaveText(new RegExp(`^EVENT ${total - 1} / ${total}`))
          .expect(byId("step-pos"))
          .toHaveText(`${total - 1} / ${total}`)
          // Behind the modal the page's arrows still step, while it is the VM Peek dialog.
          .fireDocument("keydown", { key: "ArrowLeft", modal: true })
          .expectDefaultPrevented()
          .expect(byId("vm-peek-step"))
          .toHaveText(new RegExp(`^EVENT ${total - 2} / ${total}`))
          .fireDocument("keydown", { key: "ArrowRight", modal: true })
          .expectDefaultPrevented()
          .expect(byId("vm-peek-step"))
          .toHaveText(new RegExp(`^EVENT ${total - 1} / ${total}`))
          .click(byId("vm-peek-next"))
          .expect(byId("vm-peek-step"))
          .toHaveText(new RegExp(`^EVENT ${total} / ${total}`))
          // Play starts over from the top, as the playback bar's does, and the dialog's button says it plays.
          .click(byId("vm-peek-play"))
          .expect(byId("vm-peek-play"))
          .toHaveAttribute("aria-pressed", "true")
          .expect(byId("vm-peek-step"))
          .toHaveText(new RegExp(`^EVENT 1 / ${total}`))
          .expect(byId("vm-peek-prev"))
          .toBeDisabled()
          .subscription(Subscription.keyOf("playback", 650), AppMessage.TickedPlayback())
          .expect(byId("vm-peek-step"))
          .toHaveText(new RegExp(`^EVENT 2 / ${total}`))
          .click(byId("vm-peek-play"))
          .expect(byId("vm-peek-play"))
          .toHaveAttribute("aria-pressed", "false")
      })
    )

    it.effect("keeps Find All intro copy and dashes when no check completed yet", () =>
      Effect.gen(function* () {
        const webMcp = webMcpMountAt(studioAt({ findAll: "true" }))
        const s = yield* HtmlScene.make(AppNoDeps, { route: studioAt({ findAll: "true" }) })
        s.expectMount(AttachRhythmOverlay({ mode: "off" }))
          .mounted(RestorePreferences, { theme: "light", grid: null, apple: false })
          .mounted(WarmVm, { _tag: "Ready", kind: "worker" })
          .keepPending("initial")
          .expectMount(TrackSplitter())
          .expectMount(webMcp)
          .click(byId("vm-peek-btn"))
          .expectMount(RevealLitLine())
          .expect(byId("vm-peek-intro"))
          .toHaveText(/across every reachable path within budget\.$/)
          .expect(byId("vm-peek-step"))
          .toHaveText("NO EVENT")
          .expect(Locator.text("NO COMPLETED CHECK"))
          .toExist()
          .expect(Locator.inside(Locator.attr("data-counter", "captured"), Locator.className("peek-counter-value")))
          .toHaveText("—")
      })
    )
  })

  describe("the narrow screen's view switch", () => {
    it.effect("opens on the tree, shows the code in place, and picks the trace through the URL", () =>
      Effect.gen(function* () {
        const { firstBuggy } = yield* BundledRuns
        const s = yield* open(firstBuggy)
        const view = (value: string) => Locator.inside(byId("mobile-switch"), Locator.attr("data-view", value))
        s.expect(Locator.inside(byId("mobile-switch"), Locator.attr("data-view", /./)))
          .toHaveCount(3)
          .expect(byId("app-shell"))
          .toHaveAttribute("data-mobile-view", "tree")
          .expect(view("tree"))
          .toHaveAttribute("aria-pressed", "true")
          .click(view("code"))
          .expect(byId("app-shell"))
          .toHaveAttribute("data-mobile-view", "code")
          .expect(view("code"))
          .toHaveAttribute("aria-pressed", "true")
          .click(view("trace"))
          .expectExact(Router.patchSearch(AppRoute, studioAt(), { tab: "swimlane" }))
          .resolve(Router.PatchSearch, "navigated")
      })
    )
  })

  describe("the result tabs", () => {
    it.effect("writes the selected tab to the URL", () =>
      Effect.gen(function* () {
        const { firstBuggy } = yield* BundledRuns
        const s = yield* open(firstBuggy)
        // The decision tree is the default tab, and the first.
        s.expect(HtmlLocator.role("tab", { name: "Decision Tree" }))
          .toHaveAttribute("aria-selected", "true")
          .expect(HtmlLocator.role("tab", { name: "Swimlane" }))
          .toHaveAttribute("aria-selected", "false")
          .expect(HtmlLocator.role("tabpanel"))
          .toHaveCount(1)
          .childEmit(Tabs, TabsEvents.Selected({ value: "swimlane", activationDirection: "right" }))
          .expectExact(Router.patchSearch(AppRoute, studioAt(), { tab: "swimlane" }))
          .resolve(Router.PatchSearch, "navigated")
      })
    )

    it.effect("shows the node inspector beside the tree, and acts on its buttons", () =>
      Effect.gen(function* () {
        const { firstBuggy } = yield* BundledRuns
        const s = yield* open(firstBuggy, { tab: "tree" })
        const exploration = initialExploration(firstBuggy)
        const fork = Record.values(exploration.nodes).find(
          (node) => node.key !== "" && !isLeafKind(node.kind) && !isCollapsedNode(exploration, node)
        )
        assert.isDefined(fork)
        const slice = {
          fingerprint: firstBuggy.fingerprint,
          requestId: 1,
          key: fork.key,
          source: bundledSource(firstScenario.meta.id, "buggy"),
          maxDepth: defaultSearchOptions.maxDepth,
        }
        // It opens on the violation: a leaf, with its final state.
        s.expect(HtmlLocator.role("tab", { name: "Decision Tree" }))
          .toHaveAttribute("aria-selected", "true")
          .expect(Locator.text("WATCHED STATE (FINAL)"))
          .toExist()
          .expect(byId("insp-run-probe"))
          .toBeAbsent()
          // The tree picks a fork: the inspector offers to probe and collapse it. Its replay lands on a path through it.
          .childEmit(DecisionTreeView, DecisionTreeViewEvents.PickedNode({ key: fork.key }))
          .expectExact(InspectPath)
          .resolve(InspectPath, AppMessage.SucceededInspectPath({ ...slice, spine: exploration.spine! }))
          .expect(Locator.text("WATCHED STATE AT THIS FORK"))
          .toExist()
          .click(byId("insp-run-probe"))
          .expectExact(ProbePrefix.make({ ...slice, requestId: 2, prefix: pathOfKey(fork.key) }))
          .resolve(ProbePrefix, AppMessage.FailedProbePrefix({ ...slice, requestId: 2, message: "x" }))
          .expect(Locator.className("tab-notice"))
          .toHaveText("The probe failed: x")
          .expect(byId("insp-toggle-exp"))
          .toHaveText("Collapse")
          .click(byId("insp-toggle-exp"))
          .expect(byId("insp-toggle-exp"))
          .toHaveText("Expand")
          .click(byId("insp-open-swim"))
          .expectExact(Router.patchSearch(AppRoute, studioAt({ tab: "tree" }), { tab: "swimlane" }))
          .resolve(Router.PatchSearch, "navigated")
      })
    )

    it.effect("fetches the path to a node the tree picks", () =>
      Effect.gen(function* () {
        const { firstBuggy } = yield* BundledRuns
        const s = yield* open(firstBuggy, { tab: "tree" })
        s.childEmit(DecisionTreeView, DecisionTreeViewEvents.PickedNode({ key: "0" }))
          .expectExact(InspectPath)
          .resolve(
            InspectPath,
            AppMessage.FailedInspectPath({
              fingerprint: firstBuggy.fingerprint,
              requestId: 1,
              key: "0",
              message: "gone",
            })
          )
          .expect(Locator.className("tab-notice"))
          .toHaveText("Couldn't replay that path: gone")
          // The inspector says so too, for the fork whose replay failed, and offers it no swimlane.
          .expect(byId("insp-replay-note"))
          .toHaveText("Replay unavailable: gone")
          .expect(byId("insp-open-swim"))
          .toBeDisabled()
      })
    )
  })

  describe("the replay button", () => {
    it.effect("stays uncopied when the clipboard refuses, and says so", () =>
      Effect.gen(function* () {
        const { firstBuggy } = yield* BundledRuns
        const s = yield* open(firstBuggy)
        const decisions = firstBuggy.result.counterexamples[0]!.decisions.join(",")
        s.click(byId("copy-replay"))
          .expectExact(CopyReplay.make({ decisions }))
          .resolve(CopyReplay, AppMessage.FailedCopyReplay({ message: "NotAllowedError: Write permission denied." }))
          .expect(byId("copy-replay"))
          .toHaveText("Copy replay")
          .expect(HtmlLocator.role("status"))
          .toHaveText(COPY_FAILED_NOTICE)
          // The refusal is a brief notice: it clears on its own.
          .subscription(Subscription.keyOf("copy-failed-notice", 0), AppMessage.ExpiredCopyNotice())
          .expect(HtmlLocator.role("status"))
          .toHaveText("")
          .expect(byId("copy-replay"))
          .toHaveText("Copy replay")
      })
    )
  })

  describe("the editor", () => {
    it.effect("leaves an edit unchecked with live checking off, without claiming a check runs", () =>
      Effect.gen(function* () {
        const { firstBuggy } = yield* BundledRuns
        const s = yield* open(firstBuggy)
        const source = `${bundledSource(firstScenario.meta.id, "buggy")}\n// a note\n`
        s.childEmit(EditorPane, EditorPaneEvents.ToggledLive({ live: false }))
          .childEmit(EditorPane, EditorPaneEvents.Edited({ source }))
          // No check starts, and the result pane doesn't say one runs: the edit waits for Run Check.
          .expect(byId("result"))
          .toHaveAttribute("data-state", "done")
          .childEmit(EditorPane, EditorPaneEvents.RequestedRun())
          .expectExact(RunCheck.make({ source, options: defaultSearchOptions }))
          .expect(byId("result"))
          .toHaveAttribute("data-state", "running")
          .resolve(
            RunCheck,
            AppMessage.FailedRunCheck({
              source,
              fingerprint: fingerprintOf(source, defaultSearchOptions),
              message: "stopped",
              line: null,
            })
          )
          .expect(byId("result"))
          .toHaveAttribute("data-state", "done")
      })
    )

    it.effect("links a failing leaf to the m.assert that failed, not the first one in the model", () =>
      Effect.gen(function* () {
        const { firstBuggy } = yield* BundledRuns
        const run = yield* checkSource(twoAsserts).pipe(Effect.provide(CheckerClient.layerInline))
        assert.strictEqual(run.result.status, "COUNTEREXAMPLE")
        const s = yield* open(firstBuggy, { tab: "tree" })
        s.childEmit(EditorPane, EditorPaneEvents.ToggledLive({ live: false }))
          .childEmit(EditorPane, EditorPaneEvents.Edited({ source: twoAsserts }))
          .childEmit(EditorPane, EditorPaneEvents.RequestedRun())
          .expectExact(RunCheck.make({ source: twoAsserts, options: defaultSearchOptions }))
          .resolve(RunCheck, AppMessage.SucceededRunCheck({ source: twoAsserts, run }))
          .expect(Locator.text("LEAF INSPECTOR"))
          .toExist()
          // Line 8 is the second `m.assert(`, the one that failed; line 7 is the first, which held.
          .expect(byId("insp-goto-line"))
          .toHaveText("Ln 8")
          .click(byId("insp-goto-line"))
          .expect(byId("app-shell"))
          .toHaveAttribute("data-mobile-view", "code")
      })
    )

    it.effect("runs an explicit check of the editor's text", () =>
      Effect.gen(function* () {
        const { firstBuggy } = yield* BundledRuns
        const s = yield* open(firstBuggy)
        const source = "export default function model() {}"
        s.childEmit(EditorPane, EditorPaneEvents.Edited({ source }))
          .childEmit(EditorPane, EditorPaneEvents.ToggledLive({ live: false }))
          .childEmit(EditorPane, EditorPaneEvents.RequestedRun())
          .expectExact(RunCheck.make({ source, options: defaultSearchOptions }))
          .expect(byId("result"))
          .toHaveAttribute("data-state", "running")
          .resolve(
            RunCheck,
            AppMessage.FailedRunCheck({
              source,
              fingerprint: fingerprintOf(source, defaultSearchOptions),
              message: "Nothing to check",
              line: 1,
            })
          )
          .expect(byId("result"))
          .toHaveAttribute("data-state", "done")
      })
    )
  })

  describe("WebMCP tool requests", () => {
    it.effect("turn into the messages the studio's own controls send", () =>
      Effect.gen(function* () {
        const { firstBuggy } = yield* BundledRuns
        const s = yield* open(firstBuggy)
        s.mounted(ForkcheckWebMcp, WebMcpIntent.ToggleXray())
          .expect(byId("explain-overlay"))
          .toExist()
          .mounted(ForkcheckWebMcp, WebMcpIntent.OpenExplain({ topic: "verdict" }))
          .expect(byId("explain-overlay"))
          .toBeAbsent()
          .expect(Locator.attr("data-explain-topic", "explain-verdict"))
          .toExist()
          .mounted(ForkcheckWebMcp, WebMcpIntent.CloseExplain({ topic: "verdict" }))
          .expect(Locator.attr("data-explain-topic", "explain-verdict"))
          .toBeAbsent()
          .mounted(ForkcheckWebMcp, WebMcpIntent.SetTab({ tab: "swimlane" }))
          .expectExact(Router.patchSearch(AppRoute, studioAt(), { tab: "swimlane" }))
          .resolve(Router.PatchSearch, "navigated")
          .mounted(ForkcheckWebMcp, WebMcpIntent.SetVariant({ variant: "fixed" }))
          .expectExact(Router.patchSearch(AppRoute, studioAt(), { variant: "fixed" }))
          .resolve(Router.PatchSearch, "navigated")
          .mounted(ForkcheckWebMcp, WebMcpIntent.SelectScenario({ model: secondScenario.meta.id }))
          .expectExact(Router.patchSearch(AppRoute, studioAt(), { model: secondScenario.meta.id, variant: "buggy" }))
          .resolve(Router.PatchSearch, "navigated")
      })
    )
  })

  it.effect("shows a page that isn't part of the studio without checking anything", () =>
    Effect.gen(function* () {
      const webMcp = webMcpMountAt(routeAt("/nowhere"))
      const s = yield* openAt(routeAt("/nowhere"))
      s.expectMount(webMcp)
        .expect(HtmlLocator.role("heading", { name: "Nothing here" }))
        .toExist()
        .expect(HtmlLocator.role("link", { name: "Open the studio" }))
        .toHaveAttribute("href", "/")
        .expect(byId("workbench"))
        .toBeAbsent()
    })
  )
})

const StateReply = Schema.Struct({ settled: Schema.Boolean, state: ForkcheckWebMcpState })

const StudioReply = Schema.Struct({
  state: ForkcheckWebMcpState,
  walkthrough: Schema.Struct({ setup: Schema.String, bug: Schema.String }),
  scenarios: Schema.Array(Schema.Struct({ id: Schema.String })),
})

const ExplainReply = Schema.Struct({
  topic: Schema.String,
  open: Schema.Boolean,
  settled: Schema.Boolean,
  content: Schema.Struct({ title: Schema.String }),
})

const stateReplyOf = (result: WebMcpToolResult) => Schema.decodeUnknownEffect(StateReply)(result.structuredContent)

const explainReplyOf = (result: WebMcpToolResult) => Schema.decodeUnknownEffect(ExplainReply)(result.structuredContent)

const liveStudio = Layer.mergeAll(Router.memory({ routes: AppRoute, url: "/" }), PlatformTest)

describe("App WebMCP tools in a live document", () => {
  it.live(
    "register the studio's tools and drive the rendered studio through them",
    () =>
      Effect.gen(function* () {
        const { firstBuggy, firstFixed, secondBuggy } = yield* BundledRuns
        const container = document.createElement("div")
        document.body.append(container)
        const inspector = yield* Effect.scoped(
          Effect.gen(function* () {
            yield* BrowserHost.mountEffect(App, Router.props(AppRoute), container)
            const tools = webMcpInspector()
            assert.isDefined(tools)
            if (tools === undefined) return yield* Effect.die(new Error("WebMCP inspector missing"))
            const call = (name: string, input: WebMcpToolInput = {}) =>
              Effect.promise(() => tools.callTool(name, input))

            assert.deepStrictEqual(
              tools
                .listTools()
                .map((tool) => tool.name)
                .toSorted(),
              [
                "forkcheck_edit_code",
                "forkcheck_get_state",
                "forkcheck_reset_code",
                "forkcheck_select_scenario",
                "forkcheck_set_variant",
                "forkcheck_set_view",
                "forkcheck_toggle_explain",
                "forkcheck_toggle_find_all",
              ]
            )
            assert.isTrue(
              tools.listTools().find((tool) => tool.name === "forkcheck_get_state")?.annotations?.readOnlyHint
            )

            const buggy = yield* stateReplyOf(yield* call("forkcheck_set_variant", { variant: "buggy" }))
            assert.isTrue(buggy.settled)
            assert.strictEqual(buggy.state.check.status, "COUNTEREXAMPLE")
            assert.strictEqual(buggy.state.check.branchesExplored, firstBuggy.result.metrics.branches)
            assert.strictEqual(
              buggy.state.counterexample?.failingAssertion,
              firstBuggy.result.counterexamples[0]!.message
            )

            const studio = yield* Schema.decodeUnknownEffect(StudioReply)(
              (yield* call("forkcheck_get_state")).structuredContent
            )
            assert.strictEqual(studio.state.scenario.id, firstScenario.meta.id)
            assert.strictEqual(studio.state.source, bundledSource(firstScenario.meta.id, "buggy"))
            assert.isTrue(studio.scenarios.some((scenario) => scenario.id === secondScenario.meta.id))
            assert.isTrue(studio.state.trace.watchedState.length > 0)

            const edited = yield* stateReplyOf(yield* call("forkcheck_edit_code", { source: firstFixed.source }))
            assert.isTrue(edited.settled)
            assert.isTrue(edited.state.edited)
            assert.strictEqual(edited.state.check.status, "PASS")
            assert.strictEqual(container.querySelector("textarea")?.value, firstFixed.source)
            assert.strictEqual(container.querySelector("#status")?.getAttribute("data-status"), "pass")

            const reset = yield* stateReplyOf(yield* call("forkcheck_reset_code"))
            assert.isFalse(reset.state.edited)
            assert.strictEqual(reset.state.check.status, "COUNTEREXAMPLE")
            assert.strictEqual(
              container.querySelector("textarea")?.value,
              bundledSource(firstScenario.meta.id, "buggy")
            )

            const xray = yield* explainReplyOf(yield* call("forkcheck_toggle_explain"))
            assert.isTrue(xray.open && xray.settled)
            assert.isNotNull(document.querySelector("#explain-overlay"))
            const closed = yield* explainReplyOf(
              yield* call("forkcheck_toggle_explain", { topic: "xray", open: false })
            )
            assert.isFalse(closed.open)
            assert.isNull(document.querySelector("#explain-overlay"))

            const verdict = yield* explainReplyOf(yield* call("forkcheck_toggle_explain", { topic: "verdict" }))
            assert.isTrue(verdict.settled)
            assert.isNotNull(document.querySelector('[data-explain-topic="explain-verdict"]'))

            const editor = yield* explainReplyOf(yield* call("forkcheck_toggle_explain", { topic: "editor" }))
            assert.isTrue(editor.settled)
            assert.strictEqual(editor.content.title, "Model Code & ForkScript API")
            assert.isNotNull(document.querySelector('[data-explain-topic="explain-editor"]'))

            const swimlane = yield* stateReplyOf(yield* call("forkcheck_set_view", { tab: "swimlane" }))
            assert.strictEqual(swimlane.state.tab, "swimlane")
            assert.strictEqual((yield* Router.Router).location().url, "/?tab=swimlane")

            const second = yield* stateReplyOf(yield* call("forkcheck_select_scenario", { id: secondScenario.meta.id }))
            assert.isTrue(second.settled)
            assert.strictEqual(second.state.scenario.id, secondScenario.meta.id)
            assert.strictEqual(second.state.variant, "buggy")
            assert.strictEqual(second.state.check.status, secondBuggy.result.status)

            const unknown = yield* call("forkcheck_select_scenario", { id: "no-such-scenario" })
            assert.isTrue(unknown.isError)
            const invalid = yield* call("forkcheck_edit_code", {})
            assert.isTrue(invalid.isError)
            return tools
          })
        )
        assert.deepStrictEqual(inspector.listTools(), [])
        container.remove()
      }).pipe(Effect.provide(liveStudio)),
    120_000
  )
})
