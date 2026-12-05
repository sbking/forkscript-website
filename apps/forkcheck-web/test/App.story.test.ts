import { Component, Router, Subscription } from "@effect/ui"
import { Story } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { ExpansionNode } from "@forkscript-website/forkcheck-core"
import { Effect, Layer, Record, Schema } from "effect"

import { noReveal } from "#components/EditorPane"
import {
  bundledSource,
  childrenOf,
  defaultSearchOptions,
  type Exploration,
  fingerprintOf,
  isCollapsedNode,
  isLeafKind,
  keyOfPath,
  pathOfKey,
} from "#domain/StudioState"
import { playheadKeyOf } from "#domain/TreeLayout"

import {
  AppMessage,
  type AppModel,
  AppNoDeps,
  checkStateOf,
  COPY_FAILED_NOTICE,
  CopyReplay,
  ExpandPrefix,
  InspectPath,
  ProbePrefix,
  RunCheck,
  SavePreferences,
  shownCheck,
  searchOf,
  shownExploration,
  stepOfNode,
  type StudioQueries,
} from "../src/App.ts"
import { AppRoute } from "../src/routes.ts"
import { CheckerClient } from "../src/services/CheckerClient.ts"
import {
  BundledRuns,
  cacheScenario,
  checkBundled,
  checkSource,
  findAllOptions,
  firstScenario,
  restoredModel,
  secondScenario,
  studioAt,
} from "./fixtures.ts"

const decodeNode = Schema.decodeUnknownSync(ExpansionNode)

/** The tree the studio shows for its current run. */
const treeOf = (model: AppModel, queries: StudioQueries): Exploration =>
  shownExploration(model, shownCheck(model, queries))

/** A fork whose children are fetched and shown. */
const openForkOf = (exploration: Exploration) =>
  Record.values(exploration.nodes).find(
    (node) => node.key !== "" && !isLeafKind(node.kind) && !isCollapsedNode(exploration, node)
  )

/** A fork none of whose children are fetched yet. */
const unfetchedForkOf = (exploration: Exploration) =>
  Record.values(exploration.nodes).find(
    (node) => !isLeafKind(node.kind) && childrenOf(exploration.nodes, node.key).length === 0
  )

const leafOf = (exploration: Exploration) => Record.values(exploration.nodes).find((node) => isLeafKind(node.kind))

/** What a slice Command of the bundled model's run carries, as the studio's request `requestId`. */
const sliceOf = (fingerprint: string, key: string, requestId: number) => ({
  fingerprint,
  requestId,
  key,
  source: bundledSource(firstScenario.meta.id, "buggy"),
  maxDepth: defaultSearchOptions.maxDepth,
})

const tabIs = (route: AppRoute, tab: "swimlane" | "tree") => Router.patchSearch(AppRoute, route, { tab })

// The bundled runs are checked once for the file, in-process; edits are checked by the same checker.
it.layer(Layer.mergeAll(BundledRuns.layer, CheckerClient.layerInline), { timeout: 120_000 })("App story", (it) => {
  /** The studio on its default route, with the bundled model's check loaded. */
  const start = Effect.gen(function* () {
    const runs = yield* BundledRuns
    const s = yield* Story.make(AppNoDeps, { route: studioAt() })
    s.loaded("initial", runs.firstBuggy)
    return { s, runs }
  })

  describe("checks", () => {
    it.effect("starts from the bundled model and shows its InitialCheck", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start
        assert.strictEqual(s.model.source, bundledSource(firstScenario.meta.id, "buggy"))
        const shown = shownCheck(s.model, s.queries)
        assert.deepStrictEqual(shown, {
          fingerprint: runs.firstBuggy.fingerprint,
          source: s.model.source,
          run: runs.firstBuggy,
          failure: null,
          pending: false,
        })
        assert.isAbove(runs.firstBuggy.result.counterexamples.length, 0)
      })
    )

    it.effect("checks an edit once typing pauses, and shows that run", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start
        const source = `${s.model.source}\n// an edit\n`
        s.send(AppMessage.EditedEditorSource({ source }))
        const fingerprint = fingerprintOf(source, s.model.options)
        // A Subscription's key is its name and its JSON-encoded key.
        assert.deepStrictEqual(
          s.subscriptions.filter((key) => key.startsWith("live-check:")),
          [`live-check:${JSON.stringify(fingerprint)}`]
        )
        // Until the edit's run lands, the last run stays on screen, marked pending.
        const stale = shownCheck(s.model, s.queries)
        assert.strictEqual(stale?.fingerprint, runs.firstBuggy.fingerprint)
        assert.isTrue(stale?.pending)
        s.send(AppMessage.PausedTyping()).expectExact(RunCheck.make({ source, options: s.model.options }))
        const run = yield* checkSource(source)
        s.resolve(RunCheck, AppMessage.SucceededRunCheck({ source, run }))
        assert.strictEqual(s.model.run?.fingerprint, fingerprint)
        assert.deepStrictEqual(
          s.subscriptions.filter((key) => key.startsWith("live-check:")),
          []
        )
        const shown = shownCheck(s.model, s.queries)
        assert.strictEqual(shown?.source, source)
        assert.isFalse(shown?.pending)
      })
    )

    it.effect("keeps a failed check's message and line", () =>
      Effect.gen(function* () {
        const { s } = yield* start
        const source = "const broken = ("
        s.send(AppMessage.EditedEditorSource({ source }))
          .send(AppMessage.RequestedEditorRun())
          .expectExact(RunCheck.make({ source, options: s.model.options }))
          .resolve(
            RunCheck,
            AppMessage.FailedRunCheck({
              source,
              fingerprint: fingerprintOf(source, s.model.options),
              message: "Unexpected end of input",
              line: 1,
            })
          )
        assert.deepStrictEqual(shownCheck(s.model, s.queries)?.failure, { message: "Unexpected end of input", line: 1 })
      })
    )

    it.effect("puts the bundled model back on reset", () =>
      Effect.gen(function* () {
        const { s } = yield* start
        const bundled = s.model.source
        s.send(AppMessage.EditedEditorSource({ source: "// mine" }))
          .send(AppMessage.ToggledEditorLive({ live: false }))
          .send(AppMessage.RequestedEditorReset())
        assert.strictEqual(s.model.source, bundled)
        assert.isFalse(s.model.live)
        assert.isFalse(shownCheck(s.model, s.queries)?.pending)
      })
    )

    it.effect("reruns an edited model when its budget changes, and clamps what was typed", () =>
      Effect.gen(function* () {
        const { s } = yield* start
        const source = "// mine"
        s.send(AppMessage.EditedEditorSource({ source })).send(AppMessage.ToggledEditorLive({ live: false }))
        s.send(AppMessage.EnteredEditorMaxBranches({ value: "0" }))
          .expectExact(RunCheck.make({ source, options: { ...defaultSearchOptions, maxBranches: 1 } }))
          .resolve(RunCheck, AppMessage.FailedRunCheck({ source, fingerprint: "x", message: "x", line: null }))
        s.send(AppMessage.EnteredEditorMaxDepth({ value: "12.7" }))
          .expectExact(RunCheck.make({ source, options: { ...defaultSearchOptions, maxBranches: 1, maxDepth: 12 } }))
          .resolve(RunCheck, AppMessage.FailedRunCheck({ source, fingerprint: "x", message: "x", line: null }))
        // Text that isn't a number keeps the budget it had.
        s.send(AppMessage.EnteredEditorMaxDepth({ value: "deep" }))
          .expectExact(RunCheck.make({ source, options: { ...defaultSearchOptions, maxBranches: 1, maxDepth: 12 } }))
          .resolve(RunCheck, AppMessage.FailedRunCheck({ source, fingerprint: "x", message: "x", line: null }))
        s.send(AppMessage.PickedEditorStrategy({ strategy: "dfs" }))
          .expectExact(
            RunCheck.make({ source, options: { strategy: "dfs", maxBranches: 1, maxDepth: 12, findAll: false } })
          )
          .resolve(RunCheck, AppMessage.FailedRunCheck({ source, fingerprint: "x", message: "x", line: null }))
      })
    )

    it.effect("refetches the bundled model's check when its budget changes", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start
        s.send(AppMessage.EnteredEditorMaxBranches({ value: "512" }))
        assert.strictEqual(s.model.options.maxBranches, 512)
        // The InitialCheck query follows its args: no RunCheck, and the old verdict stays up, pending.
        assert.strictEqual(shownCheck(s.model, s.queries)?.run, runs.firstBuggy)
        assert.isTrue(shownCheck(s.model, s.queries)?.pending)
        const checker = yield* CheckerClient
        const run = yield* checker.checkSource(s.model.source, s.model.options)
        s.loaded("initial", run)
        assert.isFalse(shownCheck(s.model, s.queries)?.pending)
      })
    )
  })

  describe("the URL", () => {
    it.effect("writes a scenario pick to the URL, and loads it when the route changes", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start
        const route = s.model.route
        s.send(AppMessage.PickedEditorScenario({ model: secondScenario.meta.id }))
          .expectExact(Router.patchSearch(AppRoute, route, { model: secondScenario.meta.id, variant: "buggy" }))
          .resolve(Router.PatchSearch, "navigated")
          .send(AppMessage.ChangedRoute({ route: studioAt({ model: secondScenario.meta.id }) }))
        assert.strictEqual(s.model.source, bundledSource(secondScenario.meta.id, "buggy"))
        assert.isNull(s.model.run)
        // A new model scrolls the editor to its top.
        assert.deepStrictEqual(s.model.reveal, { line: 1, focus: false, seq: 1 })
        s.loaded("initial", runs.secondBuggy)
        assert.strictEqual(shownCheck(s.model, s.queries)?.run?.fingerprint, runs.secondBuggy.fingerprint)
      })
    )

    it.effect("opens a newly picked scenario on its buggy variant, leaving the variant out of the URL", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start
        s.send(AppMessage.ChangedRoute({ route: studioAt({ variant: "fixed" }) })).loaded("initial", runs.firstFixed)
        assert.strictEqual(s.model.source, bundledSource(firstScenario.meta.id, "fixed"))
        const patch = Router.patchSearch(AppRoute, studioAt({ variant: "fixed" }), {
          model: secondScenario.meta.id,
          variant: "buggy",
        })
        s.send(AppMessage.PickedEditorScenario({ model: secondScenario.meta.id }))
          .expectExact(patch)
          .resolve(Router.PatchSearch, "navigated")
          .send(AppMessage.ChangedRoute({ route: studioAt({ model: secondScenario.meta.id }) }))
        assert.strictEqual(searchOf(s.model.route).variant, "buggy")
        assert.strictEqual(s.model.source, bundledSource(secondScenario.meta.id, "buggy"))
        s.loaded("initial", runs.secondBuggy)
        // "buggy" is the default, so the scenario's link carries only its model.
        const href = AppRoute.Studio.href({ search: searchOf(s.model.route) })
        assert.strictEqual(href, AppRoute.Studio.href({ search: { model: secondScenario.meta.id } }))
        assert.notInclude(href, "variant")
      })
    )

    it.effect("writes the result tab to the URL, and ignores a tab it doesn't have", () =>
      Effect.gen(function* () {
        const { s } = yield* start
        s.send(AppMessage.SelectedResultTab({ value: "swimlane" }))
          .expectExact(tabIs(s.model.route, "swimlane"))
          .resolve(Router.PatchSearch, "navigated")
          .send(AppMessage.SelectedResultTab({ value: "settings" }))
          .expectNone()
      })
    )
  })

  describe("the swimlane", () => {
    it.effect("steps through the trace and clamps at its ends", () =>
      Effect.gen(function* () {
        const { s } = yield* start
        const stepOf = () => treeOf(s.model, s.queries).selectedStep
        s.send(AppMessage.PickedStep({ index: 0 })).send(AppMessage.ClickedPreviousStep())
        assert.strictEqual(stepOf(), 0)
        s.send(AppMessage.PressedNextStepKey()).send(AppMessage.ClickedNextStep())
        assert.strictEqual(stepOf(), 2)
        s.send(AppMessage.PickedStep({ index: 10_000 }))
        const last = stepOf()
        s.send(AppMessage.PressedNextStepKey())
        assert.strictEqual(stepOf(), last)
      })
    )
  })

  describe("the decision tree", () => {
    it.effect("replays a picked fork's path once, however often it is clicked meanwhile", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start
        const fork = openForkOf(treeOf(s.model, s.queries))
        assert.isDefined(fork)
        const branchPath = treeOf(s.model, s.queries).prefixStats[fork.key]?.failPath ?? fork.branchPath
        s.send(AppMessage.PickedTreeNode({ key: fork.key })).expectExact(
          InspectPath.make({ ...sliceOf(runs.firstBuggy.fingerprint, fork.key, 1), branchPath })
        )
        assert.deepStrictEqual(s.model.slicing, { key: fork.key, requestId: 1 })
        assert.strictEqual(treeOf(s.model, s.queries).selectedKey, fork.key)
        // The second click of a double click: the path is already on its way.
        s.send(AppMessage.PickedTreeNode({ key: fork.key })).expectExact(InspectPath)
        s.resolve(
          InspectPath,
          AppMessage.FailedInspectPath({
            fingerprint: runs.firstBuggy.fingerprint,
            requestId: 1,
            key: fork.key,
            message: "x",
          })
        )
        assert.strictEqual(s.model.notice, "Couldn't replay that path: x")
        assert.isNull(s.model.slicing)
      })
    )

    it.effect("fetches an unfetched fork's subtree, and selects it when it lands", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start
        const fingerprint = runs.firstBuggy.fingerprint
        // The opening slice of this small tree is complete; a slice of a larger one lists forks it didn't open.
        const fork = decodeNode({
          key: "2",
          parentKey: "",
          branchPath: [2],
          depth: 1,
          kind: "pending",
          edgeLabel: "",
          prompt: "",
          actor: null,
          isTrue: false,
          isFalse: false,
          message: "",
          childrenCount: 2,
          expanded: false,
        })
        // The root's replay stands in for the slice that listed it.
        s.send(AppMessage.PickedTreeNode({ key: "" }))
          .expectExact(InspectPath)
          .resolve(
            InspectPath,
            AppMessage.SucceededExpandPrefix({ fingerprint, requestId: 1, key: "", nodes: [fork], spine: null })
          )
        assert.deepStrictEqual(unfetchedForkOf(treeOf(s.model, s.queries)), fork)
        s.send(AppMessage.PickedTreeNode({ key: fork.key })).expectExact(
          ExpandPrefix.make({ ...sliceOf(fingerprint, fork.key, 2), prefix: [2], replay: [2] })
        )
        assert.deepStrictEqual(s.model.slicing, { key: fork.key, requestId: 2 })
        s.resolve(
          ExpandPrefix,
          AppMessage.SucceededExpandPrefix({ fingerprint, requestId: 2, key: fork.key, nodes: [], spine: null })
        )
        assert.strictEqual(treeOf(s.model, s.queries).selectedKey, fork.key)
        assert.isNull(s.model.slicing)
      })
    )

    it.effect("collapses an open fork on double click, and reopens it on the next", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start
        const fork = openForkOf(treeOf(s.model, s.queries))
        assert.isDefined(fork)
        s.send(AppMessage.ActivatedTreeNode({ key: fork.key }))
        assert.include(treeOf(s.model, s.queries).collapsed, fork.key)
        // Its children are fetched already, so reopening replays the path instead of fetching them again.
        const branchPath = treeOf(s.model, s.queries).prefixStats[fork.key]?.failPath ?? fork.branchPath
        s.send(AppMessage.ActivatedTreeNode({ key: fork.key })).expectExact(
          InspectPath.make({ ...sliceOf(runs.firstBuggy.fingerprint, fork.key, 1), branchPath })
        )
        assert.notInclude(treeOf(s.model, s.queries).collapsed, fork.key)
        s.resolve(
          InspectPath,
          AppMessage.FailedInspectPath({
            fingerprint: runs.firstBuggy.fingerprint,
            requestId: 1,
            key: fork.key,
            message: "x",
          })
        )
      })
    )

    it.effect("opens a double-clicked leaf in the swimlane once its own path is the one shown", () =>
      Effect.gen(function* () {
        const { s } = yield* start
        const exploration = treeOf(s.model, s.queries)
        const shownKey = keyOfPath(exploration.spine!.terminal.branchPath)
        // A leaf on another path, with no replay of its own on its way: the swimlane would show the shown leaf's trace.
        const other = Record.values(exploration.nodes).find((node) => isLeafKind(node.kind) && node.key !== shownKey)
        if (other !== undefined) s.send(AppMessage.ActivatedTreeNode({ key: other.key })).expectNone()
        const leaf = exploration.nodes[shownKey]
        assert.isDefined(leaf)
        s.send(AppMessage.ActivatedTreeNode({ key: leaf.key }))
          .expectExact(tabIs(s.model.route, "swimlane"))
          .resolve(Router.PatchSearch, "navigated")
      })
    )

    it.effect("slices the shown run with the depth budget it was checked with, not the editor's lowered one", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start
        const fingerprint = runs.firstBuggy.fingerprint
        assert.strictEqual(runs.firstBuggy.options.maxDepth, defaultSearchOptions.maxDepth)
        s.send(AppMessage.EnteredEditorMaxDepth({ value: "2" })).keepPending("initial")
        assert.strictEqual(s.model.options.maxDepth, 2)
        // The refetch is pending, so the previous run and its tree stay on screen.
        assert.strictEqual(shownCheck(s.model, s.queries)?.run, runs.firstBuggy)
        const fork = openForkOf(treeOf(s.model, s.queries))
        assert.isDefined(fork)
        const branchPath = treeOf(s.model, s.queries).prefixStats[fork.key]?.failPath ?? fork.branchPath
        s.send(AppMessage.PickedTreeNode({ key: fork.key }))
          .expectExact(InspectPath.make({ ...sliceOf(fingerprint, fork.key, 1), branchPath }))
          .resolve(
            InspectPath,
            AppMessage.FailedInspectPath({ fingerprint, requestId: 1, key: fork.key, message: "x" })
          )
        s.send(AppMessage.RequestedTreeProbe())
          .expectExact(ProbePrefix.make({ ...sliceOf(fingerprint, fork.key, 2), prefix: pathOfKey(fork.key) }))
          .resolve(
            ProbePrefix,
            AppMessage.FailedProbePrefix({ fingerprint, requestId: 2, key: fork.key, message: "x" })
          )
      })
    )

    it.effect("probes the selected subtree and keeps its counts", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start
        const exploration = treeOf(s.model, s.queries)
        const key = exploration.selectedKey
        s.send(AppMessage.RequestedTreeProbe()).expectExact(
          ProbePrefix.make({ ...sliceOf(runs.firstBuggy.fingerprint, key, 1), prefix: pathOfKey(key) })
        )
        assert.strictEqual(s.model.probing, 1)
        const checker = yield* CheckerClient
        const result = yield* checker.probePrefix(s.model.source, pathOfKey(key), {
          maxBranches: 64,
          maxDepth: defaultSearchOptions.maxDepth,
        })
        s.resolve(
          ProbePrefix,
          AppMessage.SucceededProbePrefix({ fingerprint: runs.firstBuggy.fingerprint, requestId: 1, key, result })
        )
        assert.deepStrictEqual(treeOf(s.model, s.queries).probe, { key, result })
        assert.isNull(s.model.probing)
      })
    )

    it.effect("keeps a Find All run's heatmap when a probe lands over it", () =>
      Effect.gen(function* () {
        const runs = yield* BundledRuns
        const s = yield* Story.make(AppNoDeps, { route: studioAt({ model: cacheScenario.meta.id, findAll: "true" }) })
        s.loaded("initial", runs.cacheFindAll)
        const before = treeOf(s.model, s.queries)
        assert.isAbove(before.prefixStats[""]?.fail ?? 0, 0)
        s.send(AppMessage.RequestedTreeProbe()).expectExact(ProbePrefix)
        const checker = yield* CheckerClient
        const result = yield* checker.probePrefix(s.model.source, [], {
          maxBranches: 4,
          maxDepth: defaultSearchOptions.maxDepth,
        })
        s.resolve(
          ProbePrefix,
          AppMessage.SucceededProbePrefix({ fingerprint: runs.cacheFindAll.fingerprint, requestId: 1, key: "", result })
        )
        const after = treeOf(s.model, s.queries)
        assert.deepStrictEqual(after.probe, { key: "", result })
        // Every count the search made stands; the probe only adds what the search had no count for.
        for (const [key, stat] of Object.entries(before.prefixStats))
          assert.deepStrictEqual(after.prefixStats[key], stat)
      })
    )

    it.effect("applies only the latest slice request's reply, and only it clears the busy flag", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start
        const fingerprint = runs.firstBuggy.fingerprint
        const exploration = treeOf(s.model, s.queries)
        const fork = openForkOf(exploration)
        const leaf = leafOf(exploration)
        assert.isDefined(fork)
        assert.isDefined(leaf)
        // A replay switches out the one before it, but a reply already on its way still arrives.
        s.send(AppMessage.PickedTreeNode({ key: fork.key }))
          .expectExact(InspectPath)
          .send(AppMessage.PickedTreeNode({ key: leaf.key }))
          .expectExact(InspectPath)
        assert.deepStrictEqual(s.model.slicing, { key: leaf.key, requestId: 2 })
        const before = treeOf(s.model, s.queries)
        // The first click's reply lands late: it is stale, so neither its failure, its nodes nor its flag apply.
        s.send(AppMessage.FailedInspectPath({ fingerprint, requestId: 1, key: fork.key, message: "old" }))
        s.send(AppMessage.SucceededExpandPrefix({ fingerprint, requestId: 1, key: fork.key, nodes: [], spine: null }))
        assert.deepStrictEqual(treeOf(s.model, s.queries), before)
        assert.isNull(s.model.notice)
        assert.deepStrictEqual(s.model.slicing, { key: leaf.key, requestId: 2 })
        assert.strictEqual(treeOf(s.model, s.queries).selectedKey, leaf.key)
        s.resolve(
          InspectPath,
          AppMessage.FailedInspectPath({ fingerprint, requestId: 2, key: leaf.key, message: "new" })
        )
        assert.strictEqual(s.model.notice, "Couldn't replay that path: new")
        assert.isNull(s.model.slicing)
      })
    )

    it.effect("applies only the latest probe's reply, and only for the run it probed", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start
        const fingerprint = runs.firstBuggy.fingerprint
        s.send(AppMessage.RequestedTreeProbe())
          .expectExact(ProbePrefix)
          .send(AppMessage.RequestedTreeProbe())
          .expectExact(ProbePrefix)
        assert.strictEqual(s.model.probing, 2)
        // The first probe's reply, landing late, is stale.
        s.send(AppMessage.FailedProbePrefix({ fingerprint, requestId: 1, key: "", message: "old" }))
        assert.strictEqual(s.model.probing, 2)
        assert.isNull(s.model.notice)
        // The latest reply, for a run no longer shown: it clears the flag, but says nothing about the shown run.
        s.resolve(
          ProbePrefix,
          AppMessage.FailedProbePrefix({ fingerprint: "stale", requestId: 2, key: "", message: "x" })
        )
        assert.isNull(s.model.probing)
        assert.isNull(s.model.notice)
      })
    )

    it.effect("drops a slice result for a run that is no longer shown", () =>
      Effect.gen(function* () {
        const { s } = yield* start
        const before = treeOf(s.model, s.queries)
        s.send(AppMessage.PickedTreeNode({ key: "" }))
          .expectExact(InspectPath)
          .resolve(
            InspectPath,
            AppMessage.SucceededExpandPrefix({ fingerprint: "stale", requestId: 1, key: "", nodes: [], spine: null })
          )
        assert.deepStrictEqual(treeOf(s.model, s.queries).nodes, before.nodes)
        assert.deepStrictEqual(treeOf(s.model, s.queries).spine, before.spine)
        assert.isNull(s.model.slicing)
      })
    )

    it.effect("opens a node in the swimlane at the step where the replayed path reaches it", () =>
      Effect.gen(function* () {
        const { s } = yield* start
        const exploration = treeOf(s.model, s.queries)
        const spine = exploration.spine!
        const last = spine.trace.length - 1
        // Each fork on the path, the root included, opens at its own event: the pick or choice made there, where the
        // playhead has just taken the path's decision out of it.
        spine.spine.forEach((fork, depth) => {
          if (depth >= spine.terminal.branchPath.length) return
          const key = keyOfPath(spine.terminal.branchPath.slice(0, depth))
          const step = stepOfNode(exploration, key)
          assert.strictEqual(step, fork.traceIndex)
          assert.strictEqual(
            playheadKeyOf(spine.trace, spine.terminal.branchPath, step),
            keyOfPath(spine.terminal.branchPath.slice(0, depth + 1))
          )
        })
        assert.strictEqual(stepOfNode(exploration, ""), spine.spine[0]!.traceIndex)
        const leafKey = keyOfPath(spine.terminal.branchPath)
        assert.strictEqual(stepOfNode(exploration, leafKey), last)
        assert.strictEqual(playheadKeyOf(spine.trace, spine.terminal.branchPath, last), leafKey)
        // A node off the replayed path opens at the path's end.
        const off = Record.values(exploration.nodes).find((node) =>
          node.branchPath.some((decision, depth) => spine.terminal.branchPath[depth] !== decision)
        )
        if (off !== undefined) assert.strictEqual(stepOfNode(exploration, off.key), last)
        s.send(AppMessage.ClickedTogglePlay())
        const fork = spine.spine[0]
        assert.isDefined(fork)
        s.send(AppMessage.ActivatedTreeNode({ key: leafKey }))
          .expectExact(tabIs(s.model.route, "swimlane"))
          .resolve(Router.PatchSearch, "navigated")
        assert.strictEqual(treeOf(s.model, s.queries).selectedStep, last)
        assert.isFalse(s.model.playing)
      })
    )

    it.effect("starts the tree over on reset", () =>
      Effect.gen(function* () {
        const { s } = yield* start
        const before = treeOf(s.model, s.queries)
        const fork = openForkOf(before)
        assert.isDefined(fork)
        s.send(AppMessage.ActivatedTreeNode({ key: fork.key }))
          .send(AppMessage.ClickedTogglePlay())
          .send(AppMessage.RequestedTreeReset())
        assert.deepStrictEqual(treeOf(s.model, s.queries), before)
        assert.isFalse(s.model.playing)
      })
    )

    it.effect("jumps from the inspector to the line a step ran", () =>
      Effect.gen(function* () {
        const { s } = yield* start
        s.send(AppMessage.ClickedSourceLine({ line: 7 }))
        assert.deepStrictEqual(s.model.reveal, { line: 7, focus: true, seq: 1 })
        s.send(AppMessage.RequestedEditorReveal({ line: 3 }))
        assert.deepStrictEqual(s.model.reveal, { line: 3, focus: true, seq: 2 })
      })
    )
  })

  describe("the chrome", () => {
    it.effect("saves the theme, keeping the grid mode an audit restored", () =>
      Effect.gen(function* () {
        const { s } = yield* start
        s.send(AppMessage.ClickedThemeToggle())
          .expectExact(SavePreferences.make({ theme: "light", grid: "off" }))
          .resolve(SavePreferences, Component.noop)
        assert.strictEqual(s.model.theme, "light")
        // The grid has no button: an audit sets it in storage, and saving the theme keeps it.
        s.send(AppMessage.CompletedRestorePreferences({ theme: null, grid: "swiss", apple: false }))
          .send(AppMessage.ClickedThemeToggle())
          .expectExact(SavePreferences.make({ theme: "dark", grid: "swiss" }))
          .resolve(SavePreferences, Component.noop)
        assert.strictEqual(s.model.grid, "swiss")
      })
    )

    it.effect("restores saved preferences over the defaults, and only what was saved", () =>
      Effect.gen(function* () {
        const { s } = yield* start
        s.send(AppMessage.CompletedRestorePreferences({ theme: null, grid: "swiss", apple: false }))
        assert.strictEqual(s.model.theme, "dark")
        assert.strictEqual(s.model.grid, "swiss")
        assert.isFalse(s.model.apple)
      })
    )

    it.effect("reports where checks run, or why they can't", () =>
      Effect.gen(function* () {
        const { s } = yield* start
        s.send(AppMessage.CompletedWarmVm({ kind: "worker" }))
        assert.strictEqual(s.model.vm, "ready")
        s.send(AppMessage.FailedWarmVm({ message: "blocked" }))
        assert.strictEqual(s.model.vm, "failed")
        assert.strictEqual(s.model.notice, "The check worker is unavailable: blocked")
      })
    )

    it.effect("opens and closes the theme toggle's tooltip", () =>
      Effect.gen(function* () {
        const { s } = yield* start
        s.send(AppMessage.RequestedOpenTopBarTip({ tip: "theme" }))
        assert.strictEqual(s.model.tip, "theme")
        s.send(AppMessage.RequestedCloseTopBarTip({ tip: "theme" }))
        assert.isNull(s.model.tip)
      })
    )

    it.effect("copies the replay and shows the notice until it expires", () =>
      Effect.gen(function* () {
        const { s } = yield* start
        s.send(AppMessage.ClickedCopyReplay({ decisions: "0,1,0" })).expectExact(
          CopyReplay.make({ decisions: "0,1,0" })
        )
        // Nothing says "Copied" until the clipboard took the decisions.
        assert.isFalse(s.model.copied)
        s.resolve(CopyReplay, AppMessage.SucceededCopyReplay())
        assert.isTrue(s.model.copied)
        assert.include(s.subscriptions, "copy-notice:0")
        s.subscription("copy-notice:0", AppMessage.ExpiredCopyNotice())
        assert.isFalse(s.model.copied)
      })
    )

    it.effect("leaves the replay uncopied when the clipboard refuses it", () =>
      Effect.gen(function* () {
        const { s } = yield* start
        s.send(AppMessage.ClickedCopyReplay({ decisions: "0,1,0" }))
          .expectExact(CopyReplay.make({ decisions: "0,1,0" }))
          .resolve(CopyReplay, AppMessage.FailedCopyReplay({ message: "NotAllowedError" }))
        assert.isFalse(s.model.copied)
        assert.strictEqual(s.model.notice, COPY_FAILED_NOTICE)
        assert.notInclude(s.subscriptions, "copy-notice:0")
        assert.include(s.subscriptions, "copy-failed-notice:0")
        s.subscription("copy-failed-notice:0", AppMessage.ExpiredCopyNotice())
        assert.isNull(s.model.notice)
        assert.isFalse(s.model.copied)
      })
    )

    it.effect("marks an unchecked edit stale, and running only while a check is on its way", () =>
      Effect.gen(function* () {
        const { s } = yield* start
        const bundled = s.model.source
        const state = () => checkStateOf(s.model, shownCheck(s.model, s.queries), false)
        assert.deepStrictEqual(state(), { stale: false, running: false })
        // Live checking on: an edit is stale, and its live check is about to run.
        s.send(AppMessage.EditedEditorSource({ source: `${bundled}\n// one` }))
        assert.deepStrictEqual(state(), { stale: true, running: true })
        // Live checking off: the edit is stale, and nothing runs until Run Check.
        s.send(AppMessage.ToggledEditorLive({ live: false }))
        assert.deepStrictEqual(state(), { stale: true, running: false })
        assert.isTrue(checkStateOf(s.model, shownCheck(s.model, s.queries), true).running)
        // Back to the bundled model: its own check is on screen again.
        s.send(AppMessage.RequestedEditorReset())
        assert.deepStrictEqual(state(), { stale: false, running: false })
      })
    )

    it.effect("snaps the splitter to whole 24px columns", () =>
      Effect.gen(function* () {
        const { s } = yield* start
        s.send(AppMessage.MeasuredWorkbench({ width: 1440 })).send(AppMessage.DraggedSplitter({ x: 611, width: 1440 }))
        const px = Math.round(s.model.split.ratio * 1440)
        assert.strictEqual(px % 24, 0)
        s.send(AppMessage.NudgedSplitter({ columns: 1 }))
        assert.strictEqual(Math.round(s.model.split.ratio * 1440), px + 24)
      })
    )
  })

  describe("playback", () => {
    const stepOf = (s: { readonly model: AppModel; readonly queries: StudioQueries }) =>
      treeOf(s.model, s.queries).selectedStep
    const playbackKeys = (subscriptions: ReadonlyArray<string>) =>
      subscriptions.filter((key) => key.startsWith("playback:"))

    it.effect("plays a played-through trace from the top, one tick per interval, and stops at its last event", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start
        const total = runs.firstBuggy.spine!.trace.length
        // The swimlane opens on the violation, the trace's last event: Play starts over from the first.
        assert.strictEqual(stepOf(s), total - 1)
        assert.deepStrictEqual(playbackKeys(s.subscriptions), [])
        s.send(AppMessage.ClickedTogglePlay())
        assert.isTrue(s.model.playing)
        assert.strictEqual(stepOf(s), 0)
        assert.deepStrictEqual(playbackKeys(s.subscriptions), [Subscription.keyOf("playback", 650)])
        s.subscription(Subscription.keyOf("playback", 650), AppMessage.TickedPlayback())
        assert.strictEqual(stepOf(s), 1)
        // A new speed restarts the ticks at its interval: the speed button goes 1× → 2×.
        s.send(AppMessage.ClickedSpeed())
        assert.strictEqual(s.model.speed, "2")
        assert.deepStrictEqual(playbackKeys(s.subscriptions), [Subscription.keyOf("playback", 320)])
        for (let step = 2; step < total; step++) {
          s.subscription(Subscription.keyOf("playback", 320), AppMessage.TickedPlayback())
          assert.strictEqual(stepOf(s), step)
        }
        assert.isFalse(s.model.playing)
        assert.deepStrictEqual(playbackKeys(s.subscriptions), [])
        // A tick that arrives after the stop changes nothing.
        s.send(AppMessage.TickedPlayback())
        assert.strictEqual(stepOf(s), total - 1)
      })
    )

    it.effect("keeps playing through a scrub, pauses on a step by hand, and cycles the speed 1× → 2× → 0.5×", () =>
      Effect.gen(function* () {
        const { s } = yield* start
        s.send(AppMessage.ClickedTogglePlay()).send(AppMessage.ScrubbedStep({ index: 3 }))
        assert.strictEqual(stepOf(s), 3)
        assert.isTrue(s.model.playing)
        s.send(AppMessage.ClickedNextStep())
        assert.strictEqual(stepOf(s), 4)
        assert.isFalse(s.model.playing)
        s.send(AppMessage.ClickedTogglePlay()).send(AppMessage.PressedPreviousStepKey())
        assert.strictEqual(stepOf(s), 3)
        assert.isFalse(s.model.playing)
        // Pause and play again resume where playback is, rather than from the top.
        s.send(AppMessage.ClickedTogglePlay()).send(AppMessage.ClickedTogglePlay()).send(AppMessage.ClickedTogglePlay())
        assert.strictEqual(stepOf(s), 3)
        assert.isTrue(s.model.playing)
        s.send(AppMessage.ClickedSpeed())
        assert.strictEqual(s.model.speed, "2")
        s.send(AppMessage.ClickedSpeed())
        assert.strictEqual(s.model.speed, "0.5")
        s.send(AppMessage.ClickedSpeed())
        assert.strictEqual(s.model.speed, "1")
        // The scrubber clamps to the trace.
        s.send(AppMessage.ScrubbedStep({ index: 10_000 }))
        assert.strictEqual(stepOf(s), treeOf(s.model, s.queries).spine!.trace.length - 1)
      })
    )

    it.effect("pauses on a picked step, a picked or expanded node, and either reset", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start
        const fork = openForkOf(treeOf(s.model, s.queries))
        assert.isDefined(fork)
        s.send(AppMessage.ClickedTogglePlay()).send(AppMessage.PickedStep({ index: 2 }))
        assert.strictEqual(stepOf(s), 2)
        assert.isFalse(s.model.playing)
        s.send(AppMessage.ClickedTogglePlay())
          .send(AppMessage.PickedTreeNode({ key: fork.key }))
          .expectExact(InspectPath)
        assert.isFalse(s.model.playing)
        // Collapsing and reopening it: the reopening replays its path, switching out the pick's replay.
        s.send(AppMessage.ClickedTogglePlay())
          .send(AppMessage.ActivatedTreeNode({ key: fork.key }))
          .send(AppMessage.ActivatedTreeNode({ key: fork.key }))
          .expectExact(InspectPath)
        assert.isFalse(s.model.playing)
        s.resolve(
          InspectPath,
          AppMessage.FailedInspectPath({
            fingerprint: runs.firstBuggy.fingerprint,
            requestId: 2,
            key: fork.key,
            message: "x",
          })
        )
        s.send(AppMessage.ClickedTogglePlay()).send(AppMessage.RequestedTreeReset())
        assert.isFalse(s.model.playing)
        s.send(AppMessage.ClickedTogglePlay()).send(AppMessage.RequestedEditorReset())
        assert.isFalse(s.model.playing)
      })
    )

    it.effect("pauses when a replay leaves no trace to play", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start
        const fingerprint = runs.firstBuggy.fingerprint
        const spine = treeOf(s.model, s.queries).spine!
        s.send(AppMessage.ClickedTogglePlay()).send(AppMessage.RequestedTreeProbe()).expectExact(ProbePrefix)
        assert.isTrue(s.model.playing)
        // An expansion that brings an empty replay: nothing is left to play.
        s.send(AppMessage.PickedTreeNode({ key: "" })).expectExact(ProbePrefix, InspectPath)
        s.send(AppMessage.ClickedTogglePlay())
        assert.isTrue(s.model.playing)
        s.resolve(
          InspectPath,
          AppMessage.SucceededInspectPath({ fingerprint, requestId: 2, key: "", spine: { ...spine, trace: [] } })
        )
        assert.isFalse(s.model.playing)
        s.resolve(ProbePrefix, AppMessage.FailedProbePrefix({ fingerprint, requestId: 1, key: "", message: "x" }))
      })
    )

    it.effect("pauses when a replay leaves a single event, which has nothing after it to play", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start
        const fingerprint = runs.firstBuggy.fingerprint
        const spine = treeOf(s.model, s.queries).spine!
        assert.isAbove(spine.trace.length, 1)
        s.send(AppMessage.PickedTreeNode({ key: "" })).expectExact(InspectPath)
        s.send(AppMessage.ClickedTogglePlay())
        assert.isTrue(s.model.playing)
        s.resolve(
          InspectPath,
          AppMessage.SucceededInspectPath({
            fingerprint,
            requestId: 1,
            key: "",
            spine: { ...spine, trace: spine.trace.slice(0, 1) },
          })
        )
        assert.isFalse(s.model.playing)
      })
    )

    it.effect("stops when the model is edited, checked again, or swapped for another", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start
        s.send(AppMessage.ClickedTogglePlay()).send(
          AppMessage.EditedEditorSource({ source: `${s.model.source}\n// edit\n` })
        )
        assert.isFalse(s.model.playing)
        // The edit's run is pending, and its last run's trace still plays meanwhile.
        s.send(AppMessage.ClickedTogglePlay())
        assert.isTrue(s.model.playing)
        s.send(AppMessage.RequestedEditorRun()).expectExact(RunCheck)
        assert.isFalse(s.model.playing)
        s.resolve(
          RunCheck,
          AppMessage.FailedRunCheck({ source: s.model.source, fingerprint: "x", message: "x", line: null })
        )
        s.send(AppMessage.RequestedEditorReset())
          .send(AppMessage.ClickedTogglePlay())
          .send(AppMessage.ChangedRoute({ route: studioAt({ model: secondScenario.meta.id }) }))
        assert.isFalse(s.model.playing)
        s.loaded("initial", runs.secondBuggy)
        assert.deepStrictEqual(playbackKeys(s.subscriptions), [])
      })
    )
  })

  describe("find all", () => {
    it.effect("writes Find All to the URL and checks the bundled model with it", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start
        const route = s.model.route
        s.send(AppMessage.ToggledFindAll({ findAll: true }))
          .expectExact(Router.patchSearch(AppRoute, route, { findAll: true }))
          .resolve(Router.PatchSearch, "navigated")
        assert.isTrue(s.model.options.findAll)
        // The InitialCheck query follows its args: the first-counterexample verdict stays up, pending.
        assert.strictEqual(shownCheck(s.model, s.queries)?.run, runs.firstBuggy)
        assert.isTrue(shownCheck(s.model, s.queries)?.pending)
        const all = yield* checkBundled(firstScenario.meta.id, "buggy", findAllOptions)
        s.loaded("initial", all)
        // The Router hands the route back; Find All is already on, so nothing runs again.
        s.send(AppMessage.ChangedRoute({ route: studioAt({ findAll: "true" }) })).expectNone()
        assert.isTrue(s.model.options.findAll)
        const shown = shownCheck(s.model, s.queries)
        assert.isFalse(shown?.pending)
        assert.strictEqual(shown?.fingerprint, fingerprintOf(s.model.source, findAllOptions))
        assert.notStrictEqual(shown?.fingerprint, runs.firstBuggy.fingerprint)
      })
    )

    it.effect("checks an edited model again with Find All, and writes it to the URL", () =>
      Effect.gen(function* () {
        const { s } = yield* start
        const source = `${s.model.source}\n// mine\n`
        s.send(AppMessage.EditedEditorSource({ source })).send(AppMessage.ToggledEditorLive({ live: false }))
        s.send(AppMessage.ToggledFindAll({ findAll: true }))
          .expectExact(
            RunCheck.make({ source, options: findAllOptions }),
            Router.patchSearch(AppRoute, studioAt(), { findAll: true })
          )
          .resolve(Router.PatchSearch, "navigated")
          .resolve(RunCheck, AppMessage.FailedRunCheck({ source, fingerprint: "x", message: "x", line: null }))
      })
    )

    it.effect("starts from the URL's Find All, and follows Back across a toggle", () =>
      Effect.gen(function* () {
        const runs = yield* BundledRuns
        const route = studioAt({ model: cacheScenario.meta.id, findAll: "true" })
        const s = yield* Story.make(AppNoDeps, { route })
        assert.isTrue(s.model.options.findAll)
        s.loaded("initial", runs.cacheFindAll)
        const shown = shownCheck(s.model, s.queries)
        assert.strictEqual(shown?.run, runs.cacheFindAll)
        assert.strictEqual(shown?.run?.result.counterexamples.length, 2)
        s.send(AppMessage.ChangedRoute({ route: studioAt({ model: cacheScenario.meta.id }) }))
        assert.isFalse(s.model.options.findAll)
        s.loaded("initial", runs.cacheBuggy)
        assert.strictEqual(shownCheck(s.model, s.queries)?.run, runs.cacheBuggy)
      })
    )
  })

  describe("the verdict's actions and the narrow screen's views", () => {
    it.effect("flips to the other variant from the verdict", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start
        s.send(AppMessage.ClickedCompareVariant())
          .expectExact(Router.patchSearch(AppRoute, studioAt(), { variant: "fixed" }))
          .resolve(Router.PatchSearch, "navigated")
          .send(AppMessage.ChangedRoute({ route: studioAt({ variant: "fixed" }) }))
          .loaded("initial", runs.firstFixed)
        assert.strictEqual(s.model.source, bundledSource(firstScenario.meta.id, "fixed"))
        s.send(AppMessage.ClickedCompareVariant())
          .expectExact(Router.patchSearch(AppRoute, studioAt({ variant: "fixed" }), { variant: "buggy" }))
          .resolve(Router.PatchSearch, "navigated")
      })
    )

    it.effect("opens on the tree, shows the code without touching the URL, and picks the trace by its tab", () =>
      Effect.gen(function* () {
        const { s } = yield* start
        assert.strictEqual(s.model.mobileView, "tree")
        s.send(AppMessage.PickedMobileView({ view: "code" })).expectNone()
        assert.strictEqual(s.model.mobileView, "code")
        s.send(AppMessage.PickedMobileView({ view: "trace" }))
          .expectExact(Router.patchSearch(AppRoute, studioAt(), { tab: "swimlane" }))
          .resolve(Router.PatchSearch, "navigated")
        assert.strictEqual(s.model.mobileView, "trace")
        s.send(AppMessage.ChangedRoute({ route: studioAt({ tab: "swimlane" }) }))
          .send(AppMessage.PickedMobileView({ view: "tree" }))
          .expectExact(Router.patchSearch(AppRoute, studioAt({ tab: "swimlane" }), { tab: "tree" }))
          .resolve(Router.PatchSearch, "navigated")
      })
    )
  })

  describe("the VM Peek dialog", () => {
    it.effect("opens over the top bar's tooltip and closes when the dialog asks", () =>
      Effect.gen(function* () {
        const { s } = yield* start
        s.send(AppMessage.RequestedOpenTopBarTip({ tip: "theme" })).send(AppMessage.ClickedOpenVmPeek())
        assert.isTrue(s.model.vmPeekOpen)
        assert.isNull(s.model.tip)
        s.send(AppMessage.RequestedCloseVmPeek())
        assert.isFalse(s.model.vmPeekOpen)
      })
    )
  })

  describe("restore", () => {
    it.effect("keeps the user's work and drops what waited on a Command or the DOM", () =>
      Effect.gen(function* () {
        const { runs, s } = yield* start
        const exploration = treeOf(s.model, s.queries)
        const fork = openForkOf(exploration)
        const leaf = leafOf(exploration)
        assert.isDefined(fork)
        assert.isDefined(leaf)
        s.send(AppMessage.ToggledEditorLive({ live: false }))
          .send(AppMessage.ActivatedTreeNode({ key: fork.key }))
          .send(AppMessage.ClickedSourceLine({ line: 4 }))
          .send(AppMessage.RequestedOpenTopBarTip({ tip: "theme" }))
          .send(AppMessage.PickedMobileView({ view: "code" }))
          .send(AppMessage.CompletedWarmVm({ kind: "worker" }))
          .send(AppMessage.ClickedTogglePlay())
          .send(AppMessage.ClickedOpenVmPeek())
          .send(AppMessage.ClickedCopyReplay({ decisions: "0" }))
          .expectExact(CopyReplay)
          .resolve(CopyReplay, AppMessage.SucceededCopyReplay())
          .send(AppMessage.PickedTreeNode({ key: leaf.key }))
          .expectExact(InspectPath)
        const model = s.model
        assert.deepStrictEqual(model.slicing, { key: leaf.key, requestId: 1 })
        assert.isTrue(model.vmPeekOpen)
        assert.strictEqual(model.mobileView, "code")
        assert.deepStrictEqual(restoredModel(model, { route: model.route }), {
          ...model,
          copied: false,
          vm: "loading",
          rhythm: null,
          notice: null,
          slicing: null,
          probing: null,
          reveal: noReveal,
          tip: null,
          playing: false,
          vmPeekOpen: false,
        })
        s.resolve(
          InspectPath,
          AppMessage.FailedInspectPath({
            fingerprint: runs.firstBuggy.fingerprint,
            requestId: 1,
            key: leaf.key,
            message: "x",
          })
        )
      })
    )
  })
})
