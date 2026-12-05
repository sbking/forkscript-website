import { Popover, PopoverEvents } from "@effect/ui-kit"
import { HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { scenarios } from "@forkscript-website/forkcheck-core"
import { Effect } from "effect"

// @vitest-environment happy-dom
import { DecisionTreeView, type DecisionTreeViewProps, PanZoomTree } from "#components/DecisionTreeView"
import { AttachEditor, EditorPane, type EditorPaneProps, FitBlurb, noReveal } from "#components/EditorPane"
import { TrackSplitter } from "#components/ResizeSplitter"
import { AttachRhythmOverlay } from "#components/RhythmOverlay"
import { FollowPlayhead } from "#components/SwimlaneView"
import { RestorePreferences, WarmVm } from "#components/TopBar"
import { RevealLitLine } from "#components/VmPeekModal"
import { SCENARIO_WALKTHROUGHS, walkthroughOf } from "#domain/ExplainContent"
import {
  bundledSource,
  changedLines,
  defaultSearchOptions,
  initialExploration,
  type StudioRun,
} from "#domain/StudioState"

import { AppNoDeps } from "../src/App.ts"
import { BundledRuns, firstScenario, studioAt, webMcpMountAt } from "./fixtures.ts"

const byId = (id: string) => Locator.attr("id", id)

const openStudio = (run: StudioRun, search: Record<string, string> = {}) =>
  Effect.gen(function* () {
    const webMcp = webMcpMountAt(studioAt(search), run)
    const s = yield* HtmlScene.make(AppNoDeps, { route: studioAt(search) })
    s.expectMount(AttachRhythmOverlay({ mode: "off" }))
      .mounted(RestorePreferences, { theme: "dark", grid: null, apple: false })
      .mounted(WarmVm, { _tag: "Ready", kind: "worker" })
      .loaded("initial", run)
      .expectMount(TrackSplitter())
      .expectMount(webMcp)
    if (search["tab"] === "swimlane") s.expectMount(FollowPlayhead())
    return s
  })

describe("ExplainContent", () => {
  it("provides a complete 4-part walkthrough for every catalog scenario", () => {
    for (const scenario of scenarios) {
      const w = SCENARIO_WALKTHROUGHS[scenario.meta.id]
      assert.isDefined(w, `missing walkthrough for ${scenario.meta.id}`)
      assert.strictEqual(walkthroughOf(scenario.meta.id).id, scenario.meta.id)
      assert.isAbove(w.setup.trim().length, 20)
      assert.isAbove(w.bug.trim().length, 20)
      assert.isAbove(w.whyMissed.trim().length, 20)
      assert.isAbove(w.fix.trim().length, 20)
    }
  })
})

it.layer(BundledRuns.layer, { timeout: 120_000 })("Explain contextual guidance", (it) => {
  describe("global ? Explain X-ray overlay", () => {
    it.effect(
      "starts off, illuminates all 4 regions when toggled, closes on Escape, and never stacks with VM Peek",
      () =>
        Effect.gen(function* () {
          const { firstBuggy } = yield* BundledRuns
          const s = yield* openStudio(firstBuggy)

          s.expect(byId("explain-toggle-btn"))
            .toHaveAttribute("aria-pressed", "false")
            .expect(byId("explain-overlay"))
            .toBeAbsent()
            .click(byId("explain-toggle-btn"))
            .expect(byId("explain-toggle-btn"))
            .toHaveAttribute("aria-pressed", "true")
            .expect(byId("explain-overlay"))
            .toExist()
            .expect(Locator.attr("data-xray-area", "editor"))
            .toExist()
            .expect(Locator.attr("data-xray-area", "verdict"))
            .toExist()
            .expect(Locator.attr("data-xray-area", "tree"))
            .toExist()
            .expect(Locator.attr("data-xray-area", "inspector"))
            .toExist()
            .fireDocument("keydown", { key: "Escape" })
            .expect(byId("explain-overlay"))
            .toBeAbsent()
            .expect(byId("explain-toggle-btn"))
            .toHaveAttribute("aria-pressed", "false")

          // Opening How it works while X-ray is active closes X-ray cleanly.
          s.click(byId("explain-toggle-btn"))
            .expect(byId("explain-overlay"))
            .toExist()
            .click(byId("vm-peek-btn"))
            .expectMount(RevealLitLine())
            .expect(byId("explain-overlay"))
            .toBeAbsent()
            .expect(byId("explain-toggle-btn"))
            .toHaveAttribute("aria-pressed", "false")
        })
    )
  })

  describe("inline ? popovers", () => {
    it.effect("opens and closes the Verdict and Inspector explain popovers in the studio", () =>
      Effect.gen(function* () {
        const { firstBuggy } = yield* BundledRuns
        const s = yield* openStudio(firstBuggy)

        s.expect(byId("explain-verdict-btn"))
          .toExist()
          .expect(byId("explain-inspector-btn"))
          .toExist()
          .childEmit(
            Popover,
            "explain-verdict",
            PopoverEvents.RequestedOpen({ triggerId: null, reason: "trigger-press" })
          )
          .expect(Locator.attr("data-explain-topic", "explain-verdict"))
          .toHaveText(/Find All Bugs/)
          .expect(Locator.attr("data-explain-topic", "explain-verdict"))
          .toHaveText(/Compare Fix/)
          .childEmit(Popover, "explain-verdict", PopoverEvents.RequestedClose({ reason: "escape-key" }))
          .expect(Locator.attr("data-explain-topic", "explain-verdict"))
          .toBeAbsent()
          .childEmit(
            Popover,
            "explain-inspector",
            PopoverEvents.RequestedOpen({ triggerId: null, reason: "trigger-press" })
          )
          .expect(Locator.attr("data-explain-topic", "explain-inspector"))
          .toHaveText(/WATCHED STATE/)
          .expect(Locator.attr("data-explain-topic", "explain-inspector"))
          .toHaveText(/ACTOR STACKS/)
          .childEmit(Popover, "explain-inspector", PopoverEvents.RequestedClose({ reason: "outside-press" }))
          .expect(Locator.attr("data-explain-topic", "explain-inspector"))
          .toBeAbsent()
      })
    )

    it.effect("opens the Swimlane explain popover on the swimlane tab", () =>
      Effect.gen(function* () {
        const { firstBuggy } = yield* BundledRuns
        const s = yield* openStudio(firstBuggy, { tab: "swimlane" })

        s.expect(byId("explain-swimlane-btn"))
          .toExist()
          .childEmit(
            Popover,
            "explain-swimlane",
            PopoverEvents.RequestedOpen({ triggerId: null, reason: "trigger-press" })
          )
          .expect(Locator.attr("data-explain-topic", "explain-swimlane"))
          .toHaveText(/SCHEDULER \/ CHOICE/)
          .childEmit(Popover, "explain-swimlane", PopoverEvents.RequestedClose({ reason: "close-press" }))
          .expect(Locator.attr("data-explain-topic", "explain-swimlane"))
          .toBeAbsent()
      })
    )

    it.effect("opens the Scenario Walkthrough and Model Code explain popovers in EditorPane", () =>
      Effect.gen(function* () {
        const source = bundledSource(firstScenario.meta.id, "buggy")
        const diff = changedLines(source, bundledSource(firstScenario.meta.id, "fixed"))
        const props: EditorPaneProps = {
          scenario: firstScenario.meta.id,
          variant: "buggy",
          source,
          edited: false,
          diffLines: diff,
          diffNote: { count: diff.length, against: "fixed", firstLine: diff[0]! },
          errorLine: null,
          traceLine: 0,
          frames: [],
          actors: [],
          reveal: noReveal,
          live: true,
          running: false,
          stale: false,
          options: defaultSearchOptions,
          apple: false,
        }
        const s = yield* HtmlScene.make(EditorPane, props)
        s.expectMount(FitBlurb())
          .expectMount(AttachEditor({ reveal: props.reveal, source: props.source }))
          .expect(byId("walkthrough-btn"))
          .toExist()
          .expect(byId("explain-editor-btn"))
          .toExist()
          .childEmit(
            Popover,
            "explain-walkthrough",
            PopoverEvents.RequestedOpen({ triggerId: null, reason: "trigger-press" })
          )
          .expect(Locator.attr("data-explain-topic", "walkthrough"))
          .toHaveText(/1\. The Setup/)
          .expect(Locator.attr("data-explain-topic", "walkthrough"))
          .toHaveText(/2\. The Bug/)
          .expect(Locator.attr("data-explain-topic", "walkthrough"))
          .toHaveText(/3\. Why normal unit tests miss it/)
          .expect(Locator.attr("data-explain-topic", "walkthrough"))
          .toHaveText(/4\. What the Fix changes/)
          .childEmit(
            Popover,
            "explain-editor",
            PopoverEvents.RequestedOpen({ triggerId: null, reason: "trigger-press" })
          )
          .expect(Locator.attr("data-explain-topic", "walkthrough"))
          .toBeAbsent()
          .expect(Locator.attr("data-explain-topic", "explain-editor"))
          .toHaveText(/check\.spawn/)
          .expect(Locator.attr("data-explain-topic", "explain-editor"))
          .toHaveText(/check\.assert/)
          .childEmit(Popover, "explain-editor", PopoverEvents.RequestedClose({ reason: "escape-key" }))
          .expect(Locator.attr("data-explain-topic", "explain-editor"))
          .toBeAbsent()
      })
    )

    it.effect("opens the Decision Tree explain popover in DecisionTreeView", () =>
      Effect.gen(function* () {
        const { firstBuggy } = yield* BundledRuns
        const exploration = initialExploration(firstBuggy)
        const props: DecisionTreeViewProps = {
          mode: "tree",
          emptyMessage: null,
          source: firstBuggy.source,
          exploration,
          actors: firstBuggy.result.actors,
          failingKeys: [],
          heatmap: false,
          playhead: null,
          totalBranches: firstBuggy.result.metrics.branches,
          stoppedAfter: firstBuggy.result.metrics.branches,
          probing: false,
          playing: false,
          canPlay: true,
        }
        const s = yield* HtmlScene.make(DecisionTreeView, props)
        s.expectMount(PanZoomTree())
          .expect(byId("explain-tree-btn"))
          .toExist()
          .childEmit(Popover, "explain-tree", PopoverEvents.RequestedOpen({ triggerId: null, reason: "trigger-press" }))
          .expect(Locator.attr("data-explain-topic", "explain-tree"))
          .toHaveText(/Scheduler fork/)
          .expect(Locator.attr("data-explain-topic", "explain-tree"))
          .toHaveText(/Tree \| Timeline/)
          .childEmit(Popover, "explain-tree", PopoverEvents.RequestedClose({ reason: "escape-key" }))
          .expect(Locator.attr("data-explain-topic", "explain-tree"))
          .toBeAbsent()
      })
    )
  })
})
