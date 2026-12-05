import { Popover, PopoverEvents, ToggleGroup, ToggleGroupEvents } from "@effect/ui-kit"
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

// @vitest-environment happy-dom
import {
  DecisionTreeView,
  DecisionTreeViewEvents,
  type DecisionTreeViewProps,
  PanZoomTree,
  PILL_MIN_SCALE,
  READABLE_ZOOM_SCALE,
  selectionFocusOf,
} from "#components/DecisionTreeView"
import {
  AttachEditor,
  EditorPane,
  EditorPaneEvents,
  type EditorPaneProps,
  FitBlurb,
  noReveal,
} from "#components/EditorPane"
import {
  bundledSource,
  changedLines,
  defaultSearchOptions,
  initialExploration,
  keyOfPath,
  laneActorsOf,
  liveFramesAt,
  type StudioRun,
} from "#domain/StudioState"
import { BUTTON_ZOOM, cameraOf, cameraTransform, heatOf, layoutTree, zoomAround, zoomOnto } from "#domain/TreeLayout"

import { BundledRuns, cacheScenario, firstScenario, secondScenario } from "./fixtures.ts"

const byId = (id: string) => Locator.attr("id", id)

// ---------------------------------------------------------------------------
// EditorPane
// ---------------------------------------------------------------------------

const source = bundledSource(firstScenario.meta.id, "buggy")
const diff = changedLines(source, bundledSource(firstScenario.meta.id, "fixed"))

const editorProps = (overrides: Partial<EditorPaneProps> = {}): EditorPaneProps => ({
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
  ...overrides,
})

const field = HtmlLocator.role("textbox", { name: "TypeScript model source" })

const editorAt = (props: EditorPaneProps) =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(EditorPane, props)
    s.expectMount(FitBlurb()).expectMount(AttachEditor({ reveal: props.reveal, source: props.source }))
    return s
  })

describe("EditorPane scene", () => {
  it.effect("reports an edit and a run, from the button or the editor's shortcut", () =>
    Effect.gen(function* () {
      const s = yield* editorAt(editorProps())
      const edited = `${source}\n// more\n`
      s.expect(field)
        .toHaveValue(source)
        .expect(byId("reset"))
        .toHaveAttribute("hidden", "")
        // The edited badge stays out of the head until there is an edit.
        .expect(Locator.className("file"))
        .toBeAbsent()
        // While live checking keeps the verdict current, Run Check is quiet.
        .expect(byId("run"))
        .toHaveAttribute("class", "run")
        .expect(byId("run-kbd"))
        .toHaveText("Ctrl ↵")
        .type(field, edited)
        .emitted(EditorPaneEvents.Edited({ source: edited }))
        .click(byId("run"))
        .emitted(EditorPaneEvents.RequestedRun())
        .mounted(AttachEditor, { _tag: "PressedRunShortcut" })
        .emitted(EditorPaneEvents.RequestedRun())
    })
  )

  it.effect("tracks the caret in its own Model and marks the active line while focused", () =>
    Effect.gen(function* () {
      const s = yield* editorAt(editorProps({ apple: true }))
      s.expect(byId("run-kbd"))
        .toHaveText("⌘↵")
        .mounted(AttachEditor, { _tag: "MovedCaret", line: 3, column: 7, focused: true })
        // The caret's position isn't chrome: only its line is marked.
        .expect(byId("cursor"))
        .toBeAbsent()
        .expect(Locator.inside(Locator.className("ed-gutter"), Locator.className("is-active")))
        .toHaveText("3")
        .mounted(AttachEditor, { _tag: "MovedCaret", line: 3, column: 7, focused: false })
        .expect(Locator.className("is-active"))
        .toHaveCount(0)
    })
  )

  it.effect("marks the lines that differ, counts them as highlighted, and scrolls to the first on request", () =>
    Effect.gen(function* () {
      const s = yield* editorAt(editorProps())
      const label = `${diff.length} ${diff.length === 1 ? "line" : "lines"} highlighted`
      s.expect(Locator.inside(Locator.className("ed-gutter"), Locator.className("is-diff")))
        .toHaveCount(diff.length)
        .expect(Locator.inside(byId("diffnote"), Locator.className("label-desktop")))
        .toHaveText(label)
        .expect(Locator.inside(byId("diffnote"), Locator.className("label-mobile")))
        .toHaveText(label)
        .expect(byId("diffnote"))
        .toHaveAttribute("aria-label", `${label}, compared with fixed`)
        .expect(Locator.text("differ"))
        .toBeAbsent()
        .click(byId("diffnote"))
        .emitted(EditorPaneEvents.RequestedReveal({ line: diff[0]! }))
    })
  )

  it.effect("offers a reset once the model is edited", () =>
    Effect.gen(function* () {
      const s = yield* editorAt(editorProps({ edited: true, source: "// mine" }))
      s.expect(Locator.className("file"))
        .toHaveText("Edited")
        .expect(byId("edit-note"))
        .toHaveText("Edited, checks as you type")
        .expect(byId("run"))
        .toHaveAttribute("class", "run is-primary")
        .expect(byId("diffnote"))
        .toBeAbsent()
        .click(byId("reset"))
        .emitted(EditorPaneEvents.RequestedReset())
    })
  )

  it.effect("picks a scenario and a variant, and keeps the search options in a popover", () =>
    Effect.gen(function* () {
      const s = yield* editorAt(editorProps())
      s.change(byId("model"), secondScenario.meta.id)
        .emitted(EditorPaneEvents.PickedScenario({ model: secondScenario.meta.id }))
        .childEmit(ToggleGroup, "variant", ToggleGroupEvents.Toggled({ value: ["fixed"] }))
        .emitted(EditorPaneEvents.PickedVariant({ variant: "fixed" }))
        // Pressing the pressed item again unpresses it in the group; the variant stays.
        .childEmit(ToggleGroup, "variant", ToggleGroupEvents.Toggled({ value: [] }))
        // The search options wait in a popover until asked for.
        .expect(byId("search-options-btn"))
        .toHaveText("Options")
        .expect(byId("max-branches"))
        .toBeAbsent()
        .childEmit(Popover, "search-options", PopoverEvents.RequestedOpen({ triggerId: null, reason: "trigger-press" }))
        .expect(byId("search-options"))
        .toExist()
        .childEmit(ToggleGroup, "strategy", ToggleGroupEvents.Toggled({ value: ["dfs"] }))
        .emitted(EditorPaneEvents.PickedStrategy({ strategy: "dfs" }))
        .change(byId("max-branches"), "128")
        .emitted(EditorPaneEvents.EnteredMaxBranches({ value: "128" }))
        .change(byId("max-depth"), "9")
        .emitted(EditorPaneEvents.EnteredMaxDepth({ value: "9" }))
        .expect(HtmlLocator.role("switch", { name: "Live check" }))
        .toHaveAttribute("aria-checked", "true")
        .click(HtmlLocator.role("switch", { name: "Live check" }))
        .emitted(EditorPaneEvents.ToggledLive({ live: false }))
        // Escape, a press outside or Done ask the popover to close, and it does.
        .childEmit(Popover, "search-options", PopoverEvents.RequestedClose({ reason: "escape-key" }))
        .expect(byId("search-options"))
        .toBeAbsent()
    })
  )

  it.effect("keeps a typed budget until it is committed, then enters it once", () =>
    Effect.gen(function* () {
      const s = yield* editorAt(editorProps())
      const open = () =>
        s.childEmit(
          Popover,
          "search-options",
          PopoverEvents.RequestedOpen({ triggerId: null, reason: "trigger-press" })
        )
      open()
        .expect(byId("max-branches"))
        .toHaveValue(String(defaultSearchOptions.maxBranches))
        // Typing keeps the draft in the field, without snapping back to the budget or entering anything yet.
        .type(byId("max-branches"), "12")
        .expect(byId("max-branches"))
        .toHaveValue("12")
        .type(byId("max-branches"), "128")
        .expect(byId("max-branches"))
        .toHaveValue("128")
        // Enter commits it.
        .keydown(byId("max-branches"), "Enter")
        .emitted(EditorPaneEvents.EnteredMaxBranches({ value: "128" }))
        // A depth typed and then left by blur (the browser's change event) commits too.
        .type(byId("max-depth"), "9")
        .expect(byId("max-depth"))
        .toHaveValue("9")
        .change(byId("max-depth"), "9")
        .emitted(EditorPaneEvents.EnteredMaxDepth({ value: "9" }))
      // Done (or Escape, or a press outside) commits what is still typed.
      open()
        .type(byId("max-depth"), "12")
        .childEmit(Popover, "search-options", PopoverEvents.RequestedClose({ reason: "close-press" }))
        .emitted(EditorPaneEvents.EnteredMaxDepth({ value: "12" }))
        .expect(byId("search-options"))
        .toBeAbsent()
      // An invalid draft is dropped, and the field shows the budget again.
      open()
        .type(byId("max-branches"), "0")
        .change(byId("max-branches"), "0")
        .expect(byId("max-branches"))
        .toHaveValue(String(defaultSearchOptions.maxBranches))
    })
  )

  it.effect("asks for Run Check on an unchecked edit with live checking off, and draws no stale marks", () =>
    Effect.gen(function* () {
      const s = yield* editorAt(editorProps({ edited: true, source: "// mine", live: false, stale: true }))
      s.expect(byId("edit-note"))
        .toHaveText("Edited · click Run Check")
        .expect(byId("run-label"))
        .toHaveText("Run Check")
        .expect(byId("run"))
        .toHaveAttribute("class", "run is-primary")
        .expect(Locator.className("is-trace"))
        .toHaveCount(0)
        .expect(Locator.className("ed-pin"))
        .toHaveCount(0)
      const checking = yield* editorAt(
        editorProps({ edited: true, source: "// mine", live: true, stale: true, running: true })
      )
      checking
        .expect(byId("edit-note"))
        .toHaveText("Checking your edit…")
        .expect(byId("run-label"))
        .toHaveText("Running…")
    })
  )

  it.effect("makes Run Check the primary action once live checking is off", () =>
    Effect.gen(function* () {
      const s = yield* editorAt(editorProps({ live: false }))
      s.expect(byId("run")).toHaveAttribute("class", "run is-primary")
    })
  )
})

const pin = (actor: string) => Locator.inside(byId("ed-pins"), Locator.attr("data-actor", actor))

it.layer(BundledRuns.layer, { timeout: 120_000 })("EditorPane live stack pins scene", (it) => {
  it.effect("pins every actor to its line in its swimlane color, live ones before finished ones", () =>
    Effect.gen(function* () {
      const { cacheBuggy } = yield* BundledRuns
      const trace = cacheBuggy.spine!.trace
      const actors = laneActorsOf(trace, cacheBuggy.result.actors)
      const cache = bundledSource(cacheScenario.meta.id, "buggy")
      const at = (step: number) =>
        editorAt(
          editorProps({
            scenario: cacheScenario.meta.id,
            source: cache,
            diffLines: [],
            diffNote: null,
            traceLine: trace[step]!.line ?? 0,
            frames: liveFramesAt(trace, step),
            actors,
          })
        )
      // The writer is scheduled while the reader holds `loaded` across its `m.yield`.
      const scheduled = yield* at(3)
      scheduled
        .expect(Locator.className("ed-pin"))
        .toHaveCount(2)
        .expect(pin("reader"))
        .toHaveAttributes({ "data-status": "yielded", "data-line": "23" })
        .expect(pin("reader"))
        .toHaveAttribute("title", 'reader · suspended at check.yield · Ln 23\nloaded: {"value": "v1", "version": 1}')
        .expect(pin("writer"))
        .toHaveAttributes({ "data-status": "yielded", "data-line": "30" })
        .expect(Locator.inside(Locator.className("lane-0"), Locator.className("lane-dot")))
        .toExist()
        .expect(Locator.inside(byId("ed-pins"), Locator.className("lane-0")))
        .toHaveText("reader")
        .expect(Locator.inside(byId("ed-pins"), Locator.className("lane-1")))
        .toHaveText("writer")
        .expect(Locator.inside(Locator.className("ed-gutter"), Locator.className("is-trace")))
        .toHaveText("30")
        .click(pin("reader"))
        .emitted(EditorPaneEvents.RequestedReveal({ line: 23 }))
      // At the violation both actors are done: their pins stay, dimmed, where they finished.
      const done = yield* at(trace.length - 1)
      const doneFrames = liveFramesAt(trace, trace.length - 1)
      const readerDoneLine = String(doneFrames.find((frame) => frame.actor === "reader")?.line ?? 0)
      const writerDoneLine = String(doneFrames.find((frame) => frame.actor === "writer")?.line ?? 0)
      done
        .expect(pin("reader"))
        .toHaveAttributes({ "data-status": "done", "data-line": readerDoneLine })
        .expect(pin("writer"))
        .toHaveAttributes({ "data-status": "done", "data-line": writerDoneLine })
    })
  )

  it.effect("draws no pins without frames", () =>
    Effect.gen(function* () {
      const s = yield* editorAt(editorProps())
      s.expect(Locator.className("ed-pin")).toHaveCount(0)
    })
  )

  it.effect("pins several actors on one line side by side, makes room for them, and steps back from the caret", () =>
    Effect.gen(function* () {
      const { cacheBuggy } = yield* BundledRuns
      const trace = cacheBuggy.spine!.trace
      const actors = laneActorsOf(trace, cacheBuggy.result.actors)
      const cache = bundledSource(cacheScenario.meta.id, "buggy")
      // Both actors on line 22: one row, two pins, told apart by their actor ids.
      const frames = liveFramesAt(trace, 3).map((frame) => ({ ...frame, line: 22 }))
      assert.lengthOf(frames, 2)
      assert.notStrictEqual(frames[0]!.actorId, frames[1]!.actorId)
      const props = editorProps({
        scenario: cacheScenario.meta.id,
        source: cache,
        diffLines: [],
        diffNote: null,
        frames,
        actors,
      })
      const s = yield* editorAt(props)
      const row = Locator.className("ed-pin-row")
      const caretRow = Locator.and(row, Locator.className("is-caret-line"))
      s.expect(row)
        .toHaveCount(1)
        .expect(Locator.inside(row, Locator.className("ed-pin")))
        .toHaveCount(2)
        .expect(Locator.attr("data-actor-id", String(frames[0]!.actorId)))
        .toExist()
        .expect(Locator.attr("data-actor-id", String(frames[1]!.actorId)))
        .toExist()
        // The code scrolls far enough that its longest line clears the row.
        .expect(byId("editor"))
        .toHaveAttribute("style", /--pin-pad: ?\d+px/)
        .expect(caretRow)
        .toHaveCount(0)
        // The caret moves onto line 22: its pins fade, and let clicks through to the text.
        .mounted(AttachEditor, { _tag: "MovedCaret", line: 22, column: 4, focused: true })
        .expect(caretRow)
        .toHaveCount(1)
        .mounted(AttachEditor, { _tag: "MovedCaret", line: 22, column: 4, focused: false })
        .expect(caretRow)
        .toHaveCount(0)
    })
  )
})

// ---------------------------------------------------------------------------
// DecisionTreeView
// ---------------------------------------------------------------------------

const treeProps = (run: StudioRun, overrides: Partial<DecisionTreeViewProps> = {}): DecisionTreeViewProps => ({
  mode: "tree",
  emptyMessage: null,
  source: run.source,
  exploration: initialExploration(run),
  actors: run.result.actors,
  failingKeys: [keyOfPath(run.result.counterexamples[0]!.branchPath)],
  heatmap: false,
  playhead: null,
  totalBranches: run.result.metrics.branches,
  stoppedAfter: null,
  probing: false,
  playing: false,
  canPlay: true,
  ...overrides,
})

const world = Locator.className("stree-world")
const node = (key: string) => Locator.attr("data-key", key)

it.layer(BundledRuns.layer, { timeout: 120_000 })("DecisionTreeView scene", (it) => {
  it.effect("fits the tree to its viewport, zooms around the wheel, and fits again on request", () =>
    Effect.gen(function* () {
      const { firstBuggy } = yield* BundledRuns
      const props = treeProps(firstBuggy)
      const layout = layoutTree(props.exploration.nodes, new Set(props.exploration.collapsed))
      const viewport = { width: 800, height: 600 }
      const fitted = cameraOf(null, layout, viewport, props.exploration.selectedKey)
      const s = yield* HtmlScene.make(DecisionTreeView, props)
      s.expectMount(PanZoomTree())
        .expect(Locator.className("stree-node"))
        .toHaveCount(layout!.nodes.length)
        .mounted(PanZoomTree, { _tag: "Resized", ...viewport })
        .expect(world)
        .toHaveAttribute("transform", cameraTransform(fitted))
        .mounted(PanZoomTree, { _tag: "Wheeled", factor: 1.5, x: 200, y: 100 })
        .expect(world)
        .toHaveAttribute("transform", cameraTransform(zoomAround(fitted, 1.5, { x: 200, y: 100 })))
        .click(byId("btn-fit"))
        .expect(world)
        .toHaveAttribute("transform", cameraTransform(fitted))
        .click(byId("btn-zoom-in"))
        .click(byId("btn-tree-reset"))
        .emitted(DecisionTreeViewEvents.RequestedReset())
        .expect(world)
        .toHaveAttribute("transform", cameraTransform(fitted))
    })
  )

  it.effect("picks a node by click or keyboard, and activates it on double click", () =>
    Effect.gen(function* () {
      const { firstBuggy } = yield* BundledRuns
      const s = yield* HtmlScene.make(DecisionTreeView, treeProps(firstBuggy))
      s.expectMount(PanZoomTree())
        .expect(node("0"))
        .toHaveAttributes({ role: "button", tabindex: "0" })
        .click(node("0"))
        .emitted(DecisionTreeViewEvents.PickedNode({ key: "0" }))
        .keydown(node("1"), "Enter")
        .expectDefaultPrevented()
        .emitted(DecisionTreeViewEvents.PickedNode({ key: "1" }))
        .fire(node("1"), "dblclick")
        .emitted(DecisionTreeViewEvents.ActivatedNode({ key: "1" }))
    })
  )

  it.effect("switches to the timeline, which picks forks and opens the leaf", () =>
    Effect.gen(function* () {
      const { firstBuggy } = yield* BundledRuns
      const s = yield* HtmlScene.make(DecisionTreeView, treeProps(firstBuggy))
      s.expectMount(PanZoomTree())
        .childEmit(ToggleGroup, ToggleGroupEvents.Toggled({ value: ["timeline"] }))
        .emitted(DecisionTreeViewEvents.PickedMode({ mode: "timeline" }))
      const timeline = yield* HtmlScene.make(DecisionTreeView, treeProps(firstBuggy, { mode: "timeline" }))
      const firstFork = Locator.inside(Locator.attr("data-tl-key", ""), Locator.className("card-head"))
      timeline
        .expect(Locator.className("spine-row-fork"))
        .toHaveCount(firstBuggy.spine!.spine.length)
        .expect(byId("btn-fit"))
        .toBeAbsent()
        .keydown(firstFork, " ")
        .emitted(DecisionTreeViewEvents.PickedFork({ key: "" }))
        .click(byId("tl-open-swim"))
        .emitted(DecisionTreeViewEvents.RequestedOpenLeaf({ key: keyOfPath(firstBuggy.spine!.terminal.branchPath) }))
    })
  )

  it.effect("asks for a probe of a subtree left to count, once at a time, and offers none on a whole tree", () =>
    Effect.gen(function* () {
      const { firstBuggy } = yield* BundledRuns
      // The hero's tree is fetched whole, down to its pass and fail leaves: there is nothing left to probe.
      const whole = yield* HtmlScene.make(DecisionTreeView, treeProps(firstBuggy))
      whole.expectMount(PanZoomTree()).expect(byId("btn-probe-cur")).toBeAbsent()
      const opening = initialExploration(firstBuggy)
      const folded = { exploration: { ...opening, collapsed: ["0"] } }
      const s = yield* HtmlScene.make(DecisionTreeView, treeProps(firstBuggy, folded))
      s.expectMount(PanZoomTree())
        .expect(byId("btn-probe-cur"))
        .toHaveText("Probe subtree")
        .click(byId("btn-probe-cur"))
        .emitted(DecisionTreeViewEvents.RequestedProbe())
      const probing = yield* HtmlScene.make(DecisionTreeView, treeProps(firstBuggy, { ...folded, probing: true }))
      probing
        .expectMount(PanZoomTree())
        .expect(byId("btn-probe-cur"))
        .toHaveText("Probing…")
        // A toolbar item stays focusable while disabled: it is `aria-disabled`, and its clicks are cancelled.
        .expect(byId("btn-probe-cur"))
        .toHaveAttributes({ "aria-disabled": "true", disabled: false })
    })
  )

  it.effect("draws the Find All heatmap: hot failing edges, warm mixed ones, and a tally on every open fork", () =>
    Effect.gen(function* () {
      const { cacheFindAll } = yield* BundledRuns
      const failingKeys = cacheFindAll.result.counterexamples.map((counterexample) =>
        keyOfPath(counterexample.branchPath)
      )
      assert.lengthOf(failingKeys, 2)
      const props = treeProps(cacheFindAll, { heatmap: true, failingKeys })
      const layout = layoutTree(props.exploration.nodes, new Set(props.exploration.collapsed))!
      const tones = layout.edges.map((edge) => heatOf(props.exploration.prefixStats[edge.key])?.tone)
      const count = (tone: string) => tones.filter((entry) => entry === tone).length
      const openForks = layout.nodes.filter((placed) => !placed.leaf && !placed.collapsed)
      assert.isAbove(count("hot"), 0)
      assert.isAbove(count("warm"), 0)
      const s = yield* HtmlScene.make(DecisionTreeView, props)
      s.expectMount(PanZoomTree())
        // Two lines beside the node, failing over passing; the node's label says them.
        .expect(Locator.inside(node(""), Locator.className("heat-badge")))
        .toHaveText("2✗8✓")
        .expect(Locator.inside(node(""), Locator.className("heat-badge")))
        .toHaveAttribute("data-heat-text", "2✗ · 8✓")
        .expect(Locator.inside(node(""), Locator.className("heat-badge-fail")))
        .toHaveText("2✗")
        .expect(Locator.inside(node(""), Locator.className("heat-badge-pass")))
        .toHaveText("8✓")
        .expect(node(""))
        .toHaveAttribute("aria-label", /, 2 failing, 8 passing \(/)
        .expect(Locator.className("heat-badge"))
        .toHaveCount(openForks.length)
        .expect(Locator.attr("data-edge", failingKeys[0]!))
        .toHaveAttribute("data-heat", "1.00")
        .expect(Locator.inside(Locator.className("stree-edges"), Locator.className("heat-hot")))
        .toHaveCount(count("hot"))
        .expect(Locator.inside(Locator.className("stree-edges"), Locator.className("heat-warm")))
        .toHaveCount(count("warm"))
        .expect(Locator.inside(Locator.className("stree-edges"), Locator.className("heat-cool")))
        .toHaveCount(count("cool"))
        .expect(Locator.className("legend-heat"))
        .toExist()
        // Every failing leaf's path is drawn red, and a click on a failing leaf picks it.
        .expect(Locator.inside(node(failingKeys[1]!), Locator.className("tree-icon-fail")))
        .toExist()
        .click(node(failingKeys[1]!))
        .emitted(DecisionTreeViewEvents.PickedNode({ key: failingKeys[1]! }))
      const plain = yield* HtmlScene.make(DecisionTreeView, treeProps(cacheFindAll))
      plain
        .expectMount(PanZoomTree())
        .expect(Locator.className("heat-badge"))
        .toHaveCount(0)
        .expect(Locator.className("has-heat"))
        .toHaveCount(0)
    })
  )

  it.effect("labels the root start, and captions a first-counterexample map without the search's partial count", () =>
    Effect.gen(function* () {
      const { firstBuggy } = yield* BundledRuns
      const stopped = firstBuggy.result.metrics.branches
      const props = treeProps(firstBuggy, { stoppedAfter: stopped })
      const layout = layoutTree(props.exploration.nodes, new Set(props.exploration.collapsed))!
      const s = yield* HtmlScene.make(DecisionTreeView, props)
      s.expectMount(PanZoomTree())
        .expect(Locator.className("stree-root-label"))
        .toHaveText("start")
        .expect(Locator.className("caption-wide"))
        .toHaveText(
          `${layout.nodes.length} nodes shown · map preview (initial search stopped after ${stopped} branches)`
        )
        .expect(Locator.className("caption-narrow"))
        .toHaveText(`Map preview (${layout.nodes.length} nodes) · tap a node to inspect`)
      // A phone's overview of that map says it is a map preview too, before what a tap does.
      const phone = yield* HtmlScene.make(
        DecisionTreeView,
        treeProps(firstBuggy, { stoppedAfter: stopped, opening: true })
      )
      phone
        .expectMount(PanZoomTree())
        .mounted(PanZoomTree, { _tag: "Resized", width: 358, height: 216 })
        .expect(Locator.className("is-overview"))
        .toHaveCount(2)
        .expect(Locator.className("caption-narrow"))
        .toHaveText(`Map preview (${layout.nodes.length} nodes) · tap + to zoom`)
      // With the heatmap on, the search covered every path: its count stands beside the tree.
      const { cacheFindAll } = yield* BundledRuns
      const heat = treeProps(cacheFindAll, { heatmap: true, stoppedAfter: 1 })
      const heatLayout = layoutTree(heat.exploration.nodes, new Set(heat.exploration.collapsed))!
      const hot = yield* HtmlScene.make(DecisionTreeView, heat)
      hot
        .expectMount(PanZoomTree())
        .expect(Locator.className("stree-root-label"))
        .toHaveText("start")
        .expect(Locator.className("caption-wide"))
        .toHaveText(
          new RegExp(
            `^${heatLayout.nodes.length} nodes shown \\(${cacheFindAll.result.metrics.branches} branches\\) · `
          )
        )
    })
  )

  it.effect("on a phone, opens as an overview that one tap of + makes readable, Reset aside until there is one", () =>
    Effect.gen(function* () {
      const { firstBuggy } = yield* BundledRuns
      const props = treeProps(firstBuggy, { opening: true })
      const layout = layoutTree(props.exploration.nodes, new Set(props.exploration.collapsed))!
      const viewport = { width: 358, height: 224 }
      const fitted = cameraOf(null, layout, viewport, props.exploration.selectedKey)
      assert.isBelow(fitted.scale, PILL_MIN_SCALE)
      const target = Math.max(READABLE_ZOOM_SCALE, fitted.scale * BUTTON_ZOOM)
      // The zoom frames the edge into the selected failing leaf, not the viewport's center.
      const focus = selectionFocusOf(layout, props.exploration.selectedKey)
      assert.isNotNull(focus)
      const zoomed = zoomOnto(target, focus!, { x: viewport.width / 2, y: viewport.height * 0.56 })
      assert.isAtLeast(zoomed.scale, READABLE_ZOOM_SCALE)
      const selected = layout.byKey.get(props.exploration.selectedKey)!
      assert.strictEqual(selected.node.kind, "fail")
      const at = { x: zoomed.x + selected.x * zoomed.scale, y: zoomed.y + selected.y * zoomed.scale }
      assert.isTrue(at.x > 0 && at.x < viewport.width && at.y > 0 && at.y < viewport.height, JSON.stringify(at))
      const kinds = new Set(layout.nodes.map((placed) => placed.node.kind))
      assert.isFalse(kinds.has("async"))
      const s = yield* HtmlScene.make(DecisionTreeView, props)
      s.expectMount(PanZoomTree())
        .mounted(PanZoomTree, { _tag: "Resized", ...viewport })
        .expect(world)
        .toHaveAttribute("transform", cameraTransform(fitted))
        // The overview: no edge labels, no root "start" speck, a caption that says how to read them.
        .expect(Locator.className("is-overview"))
        .toHaveCount(2)
        .expect(Locator.className("caption-narrow"))
        .toHaveText(`${layout.nodes.length} nodes · tap + to zoom · tap node to inspect`)
        // Nothing to reset yet; the legend keys only the kinds drawn.
        .expect(byId("btn-tree-reset"))
        .toBeAbsent()
        .expect(Locator.className("lg-async"))
        .toBeAbsent()
        .expect(Locator.className("lg-sched"))
        .toHaveCount(kinds.has("schedule") ? 1 : 0)
        .expect(Locator.className("lg-fault"))
        .toHaveCount(kinds.has("choice") ? 1 : 0)
        .click(byId("btn-zoom-in"))
        .expect(world)
        .toHaveAttribute("transform", cameraTransform(zoomed))
        .expect(Locator.className("is-overview"))
        .toHaveCount(0)
        .expect(Locator.className("caption-narrow"))
        .toHaveText(`${layout.nodes.length} nodes · tap a node to inspect`)
        .expect(byId("btn-tree-reset"))
        .toExist()
    })
  )

  it.effect("plays and pauses the trace from its own bar", () =>
    Effect.gen(function* () {
      const { cacheBuggy } = yield* BundledRuns
      const s = yield* HtmlScene.make(DecisionTreeView, treeProps(cacheBuggy))
      s.expectMount(PanZoomTree())
        .expect(byId("play"))
        .toHaveText("▶Play")
        .click(byId("play"))
        .emitted(DecisionTreeViewEvents.RequestedTogglePlay())
      const playing = yield* HtmlScene.make(DecisionTreeView, treeProps(cacheBuggy, { playing: true }))
      playing
        .expectMount(PanZoomTree())
        .expect(byId("play"))
        .toHaveText("⏸Pause")
        .expect(byId("play"))
        .toHaveAttribute("aria-pressed", "true")
    })
  )

  it.effect("rings the playhead's node and lights the trail down to it", () =>
    Effect.gen(function* () {
      const { cacheBuggy } = yield* BundledRuns
      const s = yield* HtmlScene.make(DecisionTreeView, treeProps(cacheBuggy, { playhead: "0,0" }))
      s.expectMount(PanZoomTree())
        .expect(Locator.className("node-playhead"))
        .toHaveCount(1)
        .expect(Locator.inside(node("0,0"), Locator.className("node-playhead")))
        .toExist()
        .expect(node("0,0"))
        .toHaveAttribute("aria-current", "step")
        .expect(Locator.className("stree-trail"))
        .toHaveCount(2)
      const none = yield* HtmlScene.make(DecisionTreeView, treeProps(cacheBuggy))
      none
        .expectMount(PanZoomTree())
        .expect(Locator.className("node-playhead"))
        .toHaveCount(0)
        .expect(Locator.className("stree-trail"))
        .toHaveCount(0)
    })
  )

  it.effect("shows why there is no tree", () =>
    Effect.gen(function* () {
      const { firstBuggy } = yield* BundledRuns
      const s = yield* HtmlScene.make(
        DecisionTreeView,
        treeProps(firstBuggy, { emptyMessage: "Running the ForkScript VM…" })
      )
      s.expect(Locator.className("empty-msg"))
        .toHaveText("Running the ForkScript VM…")
        .expect(byId("tree-viewport"))
        .toBeAbsent()
    })
  )
})
