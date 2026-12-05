import { Router } from "@effect/ui"
import { HtmlScene } from "@effect/ui/html/testing"
import { Locator, Story } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { scenarios, type TraceEvent, variantOf } from "@forkscript-website/forkcheck-core"
import { Effect, Layer } from "effect"

import { branchCount, DecisionTreeView, DecisionTreeViewEvents } from "#components/DecisionTreeView"
// @vitest-environment happy-dom
/**
 * What the studio says about a run must be true of it: the verdict's counts, what the VM Peek dialog says a failure
 * did, the model line a failing leaf links to, how the swimlane writes a step's payload and a passing path's final
 * state, that neither a bounded trace nor a pruned one reads as passing while a path that passed under a budget still
 * does, that an unchecked edit offers no jump to a line of other text, that a passing path's last step heads both
 * inspector columns with that step and shows the actor frames the guest recorded there, so a daemon is never shown
 * done when it never finished, that a model watching state without logging a step shows its final watched state,
 * that a run whose every path was pruned never reads as verified, that a deadlock at m.join() is the scheduler's, a
 * model's own assertion is its own, even worded like the scheduler's, and a failure either could have raised on one
 * line is blamed on neither, that the swimlane's failure banner and the timeline's failing leaf say the same (an
 * assertion, a deadlock, or only a failed branch) however the call is spaced, that the studio's premise never claims
 * every interleaving on a run its budget bounds, that the dialog never claims a fork's other
 * options or sibling branches ran when they may not have, that its opening says how edits re-check and
 * how far the search goes, that a fixed model opens on the race it survives, that an edited model's blurb never
 * describes the starter's bug, that an unchecked edit of a verified model never reads verified or claims a check is
 * running until Run Check checks it, that a choice fork is never called a fault, and that the wrapped bundled models are
 * the same programs. Checked against real runs of the bundled models and of small models written for each case.
 */
import {
  AttachEditor,
  EditorPane,
  EditorPaneEvents,
  editedBlurb,
  type EditorPaneProps,
  FitBlurb,
  MOBILE_TAGLINE,
  noReveal,
  pinRows,
  pinTitle,
} from "#components/EditorPane"
import {
  canOpenNode,
  failingLineOf,
  forkTraceIndexOf,
  pathsEqual,
  replayNoteOf,
  replayShowsNode,
} from "#components/LeafInspector"
import { TrackSplitter } from "#components/ResizeSplitter"
import { AttachRhythmOverlay } from "#components/RhythmOverlay"
import { earlierLabel, finalStateOf, FollowPlayhead, formatPayload, traceLabel } from "#components/SwimlaneView"
import { PREMISE, RestorePreferences, WarmVm } from "#components/TopBar"
import { CHECKING_EDIT_VERDICT, statsOf, UNCHECKED_VERDICT, verdictOf } from "#components/VerdictHeader"
import {
  activeClauses,
  DEADLOCK_EXPLAINED,
  DEADLOCK_PREFIX,
  explainEvent,
  failureOriginOf,
  handlerLinesOf,
  isSchedulerDeadlock,
  peekIntroOf,
  REPLAYED_SEPARATELY,
  RevealLitLine,
  splitTrailingComment,
  stepKindOf,
} from "#components/VmPeekModal"
import {
  applyProbe,
  applySpine,
  bundledSource,
  changedLines,
  childrenOf,
  cleanModelSource,
  COMMENT_WRAP,
  defaultSearchOptions,
  findSourceLine,
  initialExploration,
  isCodeLine,
  isCollapsedNode,
  isLeafKind,
  isFirstSearchFailureOf,
  keyOfPath,
  lineCallsOf,
  liveFramesAt,
  numberedStepsOf,
  pathOfKey,
  scheduledActorAt,
  type StudioRun,
  TEMPLATE_WRAP,
  traceOutcomeOf,
} from "#domain/StudioState"

import {
  AppMessage,
  AppNoDeps,
  emptyTraceMessage,
  ExpandPrefix,
  InspectPath,
  ProbePrefix,
  RunCheck,
  shownCheck,
  shownExploration,
  stepOfNode,
} from "../src/App.ts"
import { AppRoute } from "../src/routes.ts"
import { CheckerClient, mostExercisedPassOf } from "../src/services/CheckerClient.ts"
import {
  BundledRuns,
  cacheScenario,
  checkBundled,
  checkSource,
  findAllOptions,
  firstScenario,
  studioAt,
  webMcpMountAt,
} from "./fixtures.ts"

const byId = (id: string) => Locator.attr("id", id)
/** The swimlane tab, which the studio opens on only when the URL names it: the decision tree is its default. */
const swimlane = { tab: "swimlane" }

/**
 * The studio with `run` as its InitialCheck, every mount of its own acknowledged as the browser would. It opens on the
 * decision tree unless `search` names the swimlane.
 */
const openWith = (run: StudioRun, search: Record<string, string> = {}) =>
  Effect.gen(function* () {
    const webMcp = webMcpMountAt(studioAt(search), run)
    const s = yield* HtmlScene.make(AppNoDeps, { route: studioAt(search) })
    s.expectMount(AttachRhythmOverlay({ mode: "off" }))
      .mounted(RestorePreferences, { theme: "light", grid: null, apple: false })
      .mounted(WarmVm, { _tag: "Ready", kind: "worker" })
    s.loaded("initial", run).expectMount(TrackSplitter()).expectMount(webMcp)
    const trace = initialExploration(run).spine?.trace ?? run.result.counterexamples[0]?.trace ?? []
    if (search["tab"] === "swimlane" && trace.length > 0) s.expectMount(FollowPlayhead())
    return s
  })

/** Two actors: one waits for a flag nobody sets, so every interleaving deadlocks at `m.join()`. */
const deadlocks = `export default function deadlocks(m: CheckAPI) {
  let ready = false
  m.spawn('waiter', () => {
    m.waitUntil(() => ready)
    m.step('proceeds')
  })
  m.spawn('other', () => {
    m.step('finishes without setting ready')
  })
  m.join()
  m.assert(true, 'never reached')
}
`

/** The deadlock again, with an unrelated `m.assert` sharing the `m.join()` line the deadlock is recorded on. */
const deadlocksBesideAssert = `export default function deadlocksBesideAssert(m: CheckAPI) {
  let ready = false
  m.spawn('waiter', () => {
    m.waitUntil(() => ready)
    m.step('proceeds')
  })
  m.join(); m.assert(true, "ok")
}
`

/** A two-way boolean choice made with \`m.choose\`, not \`m.maybe\`: its fork looks just like an \`m.maybe\`'s. */
const choosesBoolean = `export default function choosesBoolean(m: CheckAPI) {
  const flag = m.choose("flag", [true, false])
  m.assert(flag, 'flag is set')
}
`

/** A fault injected with \`m.maybe\`. */
const maybePauses = `export default function maybePauses(m: CheckAPI) {
  const paused = m.maybe("A pauses for GC")
  m.assert(!paused, 'A never pauses')
}
`

/**
 * An \`m.choose\` made inside an \`m.maybe\`'s template-literal label: the choice's line calls both, so the
 * dialog names neither.
 */
const choosesInsideMaybe = `export default function choosesInsideMaybe(m: CheckAPI) {
  const retried = m.maybe(\`retry \${m.choose("flag", [true, false])}\`)
  m.assert(!retried, 'never retries')
}
`

/**
 * A failing \`m.exploreAsync\` check and a passing \`m.assert\` on one line: either call could have raised the line's
 * failure as far as the line says, so the studio blames neither.
 */
const checkBesideAssert = `export default function checkBesideAssert(m: CheckAPI) {
  m.exploreAsync(async () => 1, () => "async check failed"); m.assert(true, "later")
}
`

/** One actor logs a step, then \`m.assume(false)\` discards the path: it is pruned, never passing. */
const prunes = `export default function prunes(m: CheckAPI) {
  m.spawn('worker', () => {
    m.step('logs before pruning')
    m.assume(false)
  })
}
`

/** The same, pruned before it logs anything. */
const prunesAtOnce = `export default function prunesAtOnce(m: CheckAPI) {
  m.spawn('worker', () => {
    m.assume(false)
  })
}
`

/** A daemon that parks for good in `m.waitUntil` beside an ordinary actor that logs one step: every path passes. */
const parked = `export default function parked(m: CheckAPI) {
  m.spawn('main', () => {
    m.step('logs a step')
  })
  m.spawn('parked', () => {
    m.waitUntil(() => false)
  }, { daemon: true })
}
`

/** The parked daemon again, its option written in shorthand: `{ daemon }` names no `daemon: true` anywhere. */
const parkedShorthand = `export default function parkedShorthand(m: CheckAPI) {
  const daemon = true
  m.spawn('main', () => {
    m.step('logs a step')
  })
  m.spawn('parked', () => {
    m.waitUntil(() => false)
  }, { daemon })
}
`

/**
 * A daemon parked for good, then the model's own failing assertion, on its own line after \`m.join()\`, worded exactly
 * like the scheduler's deadlock: it is the assertion's failure all the same.
 */
const mimicsDeadlock = `export default function mimicsDeadlock(m: CheckAPI) {
  m.spawn('d', () => {
    m.waitUntil(() => false)
  }, { daemon: true })
  m.join()
  m.assert(false, "Deadlock: join() can't finish; blocked in waitUntil(...) forever: d")
}
`

/**
 * A daemon parked for good, then \`m.join(); m.assert(...)\` on one line, the assertion worded like the scheduler's
 * deadlock: either call could have raised the failure, and the run doesn't say which.
 */
const joinThenAssert = `export default function joinThenAssert(m: CheckAPI) {
  m.spawn('d', () => {
    m.waitUntil(() => false)
  }, { daemon: true })
  m.join(); m.assert(false, "Deadlock: join() can't finish; blocked in waitUntil(...) forever: d")
}
`

/** \`deadlocks\` again, its \`m.join()\` followed by a block comment that names \`m.assert\`: still the scheduler's. */
const blockCommentedDeadlocks = deadlocks.replace("m.join()", "m.join() /* m.assert(false) */")

/** \`deadlocks\` again, a block comment spanning lines that names \`m.assert\` around its \`m.join()\`. */
const multilineCommentedDeadlocks = deadlocks.replace(
  "m.join()",
  "/*\n   m.assert(false)\n  */ m.join() /* then\n  m.assert(false) */"
)

/** \`deadlocks\` again, its \`m.join ()\` spaced: still the scheduler's deadlock. */
const spacedDeadlocks = deadlocks.replace("m.join()", "m.join ()")

/** \`mimicsDeadlock\` again, its \`m.assert (false, ...)\` spaced: still the model's own assertion. */
const spacedMimics = mimicsDeadlock.replace("m.assert(false", "m.assert (false")

/** A two-option choice where both options pass: with one branch of budget, the second is never explored. */
const bothOptionsPass = `export default function bothOptionsPass(m: CheckAPI) {
  m.spawn('worker', () => {
    const pick = m.choose('pick', ['left', 'right'])
    m.step('picked ' + pick)
    m.assert(pick.length > 0, 'either pick passes')
  })
}
`

/** A model that watches its state and logs no step: the state it ends with is all there is to show. */
const watchesOnly = `export default function watchesOnly(m: CheckAPI) {
  let count = 0
  m.watch(() => ({ count }))
  count = 1
}
`

/** A two-option choice where either option fails: with one branch of budget, the second option is never explored. */
const eitherOptionFails = `export default function eitherOptionFails(m: CheckAPI) {
  const pick = m.choose('pick', ['left', 'right'])
  m.assert(false, 'fails on ' + pick)
}
`

/** Every path m.assume() discards: nothing completes, so nothing is verified. */
const allPruned = `export default function allPruned(m: CheckAPI) {
  m.assume(false)
}
`

/** The model's own assertion message names a deadlock; no actor is blocked anywhere. */
const saysDeadlock = `export default function saysDeadlock(m: CheckAPI) {
  m.assert(false, "Deadlock detected")
}
`

/** A two-option choice whose first option fails: a first-counterexample search may stop before the second runs. */
const firstOptionFails = `export default function firstOptionFails(m: CheckAPI) {
  const pick = m.choose('pick', ['bad', 'good'])
  m.assert(pick !== 'bad', 'picked bad')
}
`

/** An assertion that fails at once, before any fork: a search has no sibling branch to explore. */
const failsAtOnce = `export default function failsAtOnce(m: CheckAPI) {
  m.assert(false, 'fails at once')
}
`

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

it.layer(Layer.mergeAll(BundledRuns.layer, CheckerClient.layerInline), { timeout: 120_000 })("truthful copy", (it) => {
  describe("the verdict's counts", () => {
    it.effect("calls the completed paths passed, and leaves them to the Find All tally when it shows", () =>
      Effect.gen(function* () {
        const { cacheFindAll, firstBuggy } = yield* BundledRuns
        const { branches, completed } = firstBuggy.result.metrics
        assert.match(
          statsOf(firstBuggy.result)!,
          new RegExp(`^${branches} branches · ${completed} passed · [\\d.]+ ms$`)
        )
        const tallied = statsOf(cacheFindAll.result, true)!
        assert.match(tallied, new RegExp(`^${cacheFindAll.result.metrics.branches} branches · [\\d.]+ ms$`))
        assert.notInclude(tallied, "passed")
        assert.isNull(statsOf(null))
      })
    )
  })

  describe("the tree inspector's Path details", () => {
    const summary = Locator.inside(byId("insp-more"), Locator.tag("summary"))
    const counted = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

    it.effect("counts the steps the swimlane numbers: a leaf's whole path, and a fork's path up to it", () =>
      Effect.gen(function* () {
        const { cacheBuggy, cacheFindAll, firstBuggy } = yield* BundledRuns
        const cases = [
          { run: firstBuggy, search: {}, details: "Path details (6 steps · 5 decisions)" },
          {
            run: cacheBuggy,
            search: { model: cacheScenario.meta.id },
            details: "Path details (5 steps · 4 decisions)",
          },
          {
            run: cacheFindAll,
            search: { model: cacheScenario.meta.id, findAll: "true" },
            details: "Path details (5 steps · 4 decisions)",
          },
        ]
        for (const { details, run, search } of cases) {
          const exploration = initialExploration(run)
          const spine = exploration.spine!
          const steps = numberedStepsOf(spine.trace).length
          // The core's per-fork step lists add up to the same path: none is dropped or counted twice.
          const listed = [...spine.spine.flatMap((fork) => fork.stepsBefore), ...spine.terminal.stepsBefore]
          assert.strictEqual(listed.length, steps)
          // The swimlane numbers exactly those steps, 1 to the last.
          const swim = yield* openWith(run, { ...search, tab: "swimlane" })
          swim
            .expect(Locator.attr("aria-label", /^Step \d+: /))
            .toHaveCount(steps)
            .expect(Locator.attr("aria-label", new RegExp(`^Step ${steps}: `)))
            .toExist()
          // The failing leaf the tree opens on says the same, with the path's decisions.
          const tree = yield* openWith(run, { ...search, tab: "tree" })
          tree
            .expect(Locator.text("LEAF INSPECTOR", { exact: true }))
            .toExist()
            .expect(summary)
            .toHaveText(details)
          assert.strictEqual(
            details,
            `Path details (${counted(steps, "step", "steps")} · ${counted(spine.spine.length, "decision", "decisions")})`
          )
          // Each fork on the path counts the steps before it, as the swimlane numbers them up to its banner.
          spine.spine.forEach((fork, index) => {
            const key = keyOfPath(fork.prefixBefore)
            const before = numberedStepsOf(spine.trace, fork.traceIndex).length
            assert.strictEqual(spine.spine.slice(0, index + 1).flatMap((f) => f.stepsBefore).length, before)
            const branches = childrenOf(exploration.nodes, key).length
            const parts = [
              before > 0 ? counted(before, "step", "steps") : null,
              branches > 0 ? branchCount(branches) : null,
            ].filter((part) => part !== null)
            // Its replay lands on the same path, as the opening path runs through every fork on it.
            tree
              .childEmit(DecisionTreeView, DecisionTreeViewEvents.PickedNode({ key }))
              .expectExact(InspectPath)
              .resolve(
                InspectPath,
                AppMessage.SucceededInspectPath({ fingerprint: run.fingerprint, requestId: index + 1, key, spine })
              )
              .expect(Locator.text("FORK INSPECTOR", { exact: true }))
              .toExist()
            if (parts.length > 0) tree.expect(summary).toHaveText(`Path details (${parts.join(" · ")})`)
          })
        }
      })
    )
  })

  describe("the button over scrolled-up swimlane rows", () => {
    it("counts the numbered steps above, and says the trace starts there when only banners are", () => {
      assert.strictEqual(earlierLabel(0), "↑ Start of trace")
      assert.strictEqual(earlierLabel(1), "↑ 1 earlier step")
      assert.strictEqual(earlierLabel(4), "↑ 4 earlier steps")
    })
  })

  describe("a leaf picked in the tree before its replay lands", () => {
    const inspector = (locator: ReturnType<typeof byId>) => Locator.inside(byId("inspector"), locator)

    it("reads the shown path only once it is the leaf's own", () => {
      assert.isTrue(pathsEqual([0, 1, 2], [0, 1, 2]))
      assert.isFalse(pathsEqual([0, 1], [0, 1, 0]))
      assert.isFalse(pathsEqual([0, 1, 2], [0, 2, 2]))
    })

    it.effect("shows none of the previous leaf's decisions or state while loading, nor after its replay fails", () =>
      Effect.gen(function* () {
        const { cacheFindAll } = yield* BundledRuns
        const [first, second] = cacheFindAll.result.counterexamples
        assert.isDefined(first)
        assert.isDefined(second)
        assert.isFalse(pathsEqual(first.branchPath, second.branchPath))
        const key = keyOfPath(second.branchPath)
        const opening = initialExploration(cacheFindAll)
        const leaf = opening.nodes[key]!
        // The opening path is the first counterexample's: for the second leaf it is another leaf's path.
        assert.isTrue(pathsEqual(opening.spine!.terminal.branchPath, first.branchPath))
        assert.deepStrictEqual(replayNoteOf(opening, leaf, { pending: true, error: null }), {
          state: "loading",
          text: "Loading path…",
        })
        assert.deepStrictEqual(replayNoteOf(opening, leaf, { pending: false, error: "worker gone" }), {
          state: "failed",
          text: "Replay unavailable: worker gone",
        })
        assert.isNull(replayNoteOf(opening, opening.nodes[keyOfPath(first.branchPath)]!, undefined))

        const s = yield* openWith(cacheFindAll, { model: cacheScenario.meta.id, findAll: "true", tab: "tree" })
        // Settled on the first leaf: its decisions, its final state and its stacks.
        s.expect(inspector(Locator.text("LEAF INSPECTOR", { exact: true })))
          .toExist()
          .expect(inspector(byId("insp-more")))
          .toExist()
          .expect(inspector(Locator.className("insp-fields")))
          .toExist()
          .expect(inspector(byId("insp-replay-note")))
          .toBeAbsent()
        // The second leaf, picked: its replay is on its way, and nothing of the first leaf's path stands in for it.
        s.childEmit(DecisionTreeView, DecisionTreeViewEvents.PickedNode({ key }))
          .expectExact(InspectPath)
          .expect(inspector(Locator.text("LEAF INSPECTOR", { exact: true })))
          .toExist()
          .expect(byId("insp-replay-note"))
          .toHaveText("Loading path…")
          .expect(byId("insp-replay-note"))
          .toHaveAttribute("data-replay", "loading")
          .expect(inspector(byId("insp-more")))
          .toBeAbsent()
          .expect(inspector(Locator.text("PATH TO THIS LEAF")))
          .toBeAbsent()
          .expect(inspector(Locator.text("decision")))
          .toBeAbsent()
          .expect(inspector(Locator.className("insp-fields")))
          .toBeAbsent()
          .expect(inspector(Locator.className("insp-field")))
          .toHaveCount(0)
          .expect(inspector(byId("insp-stacks")))
          .toBeAbsent()
          // The replay fails: the inspector says so, still without the first leaf's decisions or state.
          .resolve(
            InspectPath,
            AppMessage.FailedInspectPath({
              fingerprint: cacheFindAll.fingerprint,
              requestId: 1,
              key,
              message: "worker gone",
            })
          )
          .expect(byId("insp-replay-note"))
          .toHaveText("Replay unavailable: worker gone")
          .expect(byId("insp-replay-note"))
          .toHaveAttribute("data-replay", "failed")
          .expect(inspector(byId("insp-more")))
          .toBeAbsent()
          .expect(inspector(Locator.className("insp-fields")))
          .toBeAbsent()
          .expect(inspector(byId("insp-stacks")))
          .toBeAbsent()
        // Picked again, its own replay lands: its decisions and final state show, as a settled leaf's do.
        const checker = yield* CheckerClient
        const spine = yield* checker.inspectPath(cacheFindAll.source, second.branchPath, {
          maxDepth: cacheFindAll.options.maxDepth,
        })
        assert.isTrue(pathsEqual(spine.terminal.branchPath, second.branchPath))
        s.childEmit(DecisionTreeView, DecisionTreeViewEvents.PickedNode({ key }))
          .expectExact(InspectPath)
          .expect(byId("insp-replay-note"))
          .toHaveText("Loading path…")
          .resolve(
            InspectPath,
            AppMessage.SucceededInspectPath({ fingerprint: cacheFindAll.fingerprint, requestId: 2, key, spine })
          )
          .expect(inspector(byId("insp-replay-note")))
          .toBeAbsent()
          .expect(inspector(byId("insp-more")))
          .toExist()
          .expect(inspector(Locator.className("insp-fields")))
          .toExist()
          .expect(inspector(byId("insp-stacks")))
          .toExist()
      })
    )
  })

  describe("a node whose own path isn't shown", () => {
    const inspector = (locator: ReturnType<typeof byId>) => Locator.inside(byId("inspector"), locator)

    /** The Find All cache run: it opens on its first counterexample, and a second leaf sits on another path. */
    const twoLeaves = Effect.gen(function* () {
      const { cacheFindAll } = yield* BundledRuns
      const [first, second] = cacheFindAll.result.counterexamples
      assert.isDefined(first)
      assert.isDefined(second)
      const opening = initialExploration(cacheFindAll)
      assert.isTrue(pathsEqual(opening.spine!.terminal.branchPath, first.branchPath))
      return { run: cacheFindAll, first, second, opening }
    })

    it.effect("never opens the previous leaf's swimlane while the picked leaf's replay is pending or failed", () =>
      Effect.gen(function* () {
        const { run, second, opening } = yield* twoLeaves
        const key = keyOfPath(second.branchPath)
        const s = yield* Story.make(AppNoDeps, {
          route: studioAt({ model: cacheScenario.meta.id, findAll: "true", tab: "tree" }),
        })
        s.loaded("initial", run)
        const tree = () => shownExploration(s.model, shownCheck(s.model, s.queries))
        const step = tree().selectedStep
        // The second leaf, picked: its path is on its way, and the shown one is the first leaf's.
        s.send(AppMessage.PickedTreeNode({ key })).expectExact(InspectPath)
        assert.isFalse(replayShowsNode(tree(), opening.nodes[key]!))
        // Neither the Open button nor the double click's activation shows the first leaf's trace as this one's: the
        // replay stays the only Command on its way.
        s.send(AppMessage.ClickedOpenInSwimlane({ key })).expectExact(InspectPath)
        s.send(AppMessage.ActivatedTreeNode({ key })).expectExact(InspectPath)
        assert.strictEqual(tree().selectedStep, step)
        // Its replay fails: the activation it was waiting on is dropped, and the swimlane stays shut to it.
        s.resolve(
          InspectPath,
          AppMessage.FailedInspectPath({ fingerprint: run.fingerprint, requestId: 1, key, message: "x" })
        ).expectNone()
        assert.isNull(s.model.slicing)
        s.send(AppMessage.ClickedOpenInSwimlane({ key })).expectNone()
        s.send(AppMessage.ActivatedTreeNode({ key })).expectNone()
        assert.strictEqual(tree().selectedStep, step)
        assert.isTrue(pathsEqual(tree().spine!.terminal.branchPath, opening.spine!.terminal.branchPath))
        // Picked again and double-clicked before its path lands: it opens once its own path does, at that path's end.
        const checker = yield* CheckerClient
        const spine = yield* checker.inspectPath(run.source, second.branchPath, { maxDepth: run.options.maxDepth })
        const route = s.model.route
        s.send(AppMessage.PickedTreeNode({ key })).expectExact(InspectPath)
        s.send(AppMessage.ActivatedTreeNode({ key })).expectExact(InspectPath)
        s.resolve(
          InspectPath,
          AppMessage.SucceededInspectPath({ fingerprint: run.fingerprint, requestId: 2, key, spine })
        )
          .expectExact(Router.patchSearch(AppRoute, route, { tab: "swimlane" }))
          .resolve(Router.PatchSearch, "navigated")
        assert.isTrue(pathsEqual(tree().spine!.terminal.branchPath, second.branchPath))
        assert.strictEqual(tree().selectedStep, spine.trace.length - 1)
      })
    )

    it.effect("disables Open in Swimlane in the inspector until the picked leaf's own path is shown", () =>
      Effect.gen(function* () {
        const { run, second } = yield* twoLeaves
        const key = keyOfPath(second.branchPath)
        const s = yield* openWith(run, { model: cacheScenario.meta.id, findAll: "true", tab: "tree" })
        s.expect(byId("insp-open-swim"))
          .toBeDisabled(false)
          .childEmit(DecisionTreeView, DecisionTreeViewEvents.PickedNode({ key }))
          .expectExact(InspectPath)
          .expect(byId("insp-replay-note"))
          .toHaveText("Loading path…")
          .expect(byId("insp-open-swim"))
          .toBeDisabled()
          .resolve(
            InspectPath,
            AppMessage.FailedInspectPath({ fingerprint: run.fingerprint, requestId: 1, key, message: "x" })
          )
          .expect(byId("insp-replay-note"))
          .toHaveText("Replay unavailable: x")
          .expect(byId("insp-open-swim"))
          .toBeDisabled()
      })
    )

    it.effect("reads a fork's state off the shown path only when that path runs through it", () =>
      Effect.gen(function* () {
        const { run, first, opening } = yield* twoLeaves
        const forks = Object.values(opening.nodes).filter((node) => !isLeafKind(node.kind))
        // A fork on another branch: the opening path doesn't run through it.
        const off = forks.find(
          (node) =>
            !isCollapsedNode(opening, node) &&
            node.branchPath.some((decision, depth) => first.branchPath[depth] !== decision)
        )
        assert.isDefined(off)
        assert.isFalse(replayShowsNode(opening, off))
        assert.deepStrictEqual(replayNoteOf(opening, off, { pending: true, error: null }), {
          state: "loading",
          text: "Loading path…",
        })
        assert.deepStrictEqual(replayNoteOf(opening, off, { pending: false, error: "worker gone" }), {
          state: "failed",
          text: "Replay unavailable: worker gone",
        })
        assert.deepStrictEqual(replayNoteOf(opening, off, undefined), {
          state: "failed",
          text: "Replay unavailable for this fork.",
        })
        // The root, and every fork the opening path runs through, read it as their own.
        assert.isNull(replayNoteOf(opening, opening.nodes[""]!, { pending: true, error: null }))
        for (const fork of forks.filter((node) => node.branchPath.every((d, i) => first.branchPath[i] === d))) {
          assert.isNull(replayNoteOf(opening, fork, undefined))
        }

        const s = yield* openWith(run, { model: cacheScenario.meta.id, findAll: "true", tab: "tree" })
        s.childEmit(DecisionTreeView, DecisionTreeViewEvents.PickedNode({ key: off.key }))
          .expectExact(InspectPath)
          .expect(inspector(Locator.text("FORK INSPECTOR", { exact: true })))
          .toExist()
          .expect(Locator.text("WATCHED STATE AT THIS FORK"))
          .toExist()
          .expect(byId("insp-replay-note"))
          .toHaveText("Loading path…")
          .expect(inspector(Locator.className("insp-fields")))
          .toBeAbsent()
          .expect(inspector(Locator.className("insp-field")))
          .toHaveCount(0)
          .expect(inspector(byId("insp-stacks")))
          .toBeAbsent()
          .expect(inspector(Locator.text("ACTOR STACKS")))
          .toBeAbsent()
          .expect(byId("insp-open-swim"))
          .toBeDisabled()
          // Its replay fails: still none of the other path's state or stacks.
          .resolve(
            InspectPath,
            AppMessage.FailedInspectPath({
              fingerprint: run.fingerprint,
              requestId: 1,
              key: off.key,
              message: "worker gone",
            })
          )
          .expect(byId("insp-replay-note"))
          .toHaveText("Replay unavailable: worker gone")
          .expect(byId("insp-replay-note"))
          .toHaveAttribute("data-replay", "failed")
          .expect(inspector(Locator.className("insp-fields")))
          .toBeAbsent()
          .expect(inspector(byId("insp-stacks")))
          .toBeAbsent()
          .expect(inspector(Locator.text("ACTOR STACKS")))
          .toBeAbsent()
          .expect(byId("insp-open-swim"))
          .toBeDisabled()
      })
    )

    /** A fork below the root that the opening path runs through, and the fork that led into it. */
    const forkOnPath = Effect.gen(function* () {
      const { run, opening } = yield* twoLeaves
      const spine = opening.spine!
      const incoming = spine.spine[0]!
      const fork = opening.nodes[keyOfPath(spine.spine[1]!.prefixBefore)]
      assert.isDefined(fork)
      assert.isFalse(isLeafKind(fork.kind))
      assert.isTrue(replayShowsNode(opening, fork))
      return { run, opening, fork, incoming }
    })

    it.effect("says a fork's replay failed even when the shown path runs through it, and offers no swimlane", () =>
      Effect.gen(function* () {
        const { fork, opening, run } = yield* forkOnPath
        // The failure comes first: the shown path running through the fork doesn't stand in for its own replay.
        assert.deepStrictEqual(replayNoteOf(opening, fork, { pending: false, error: "worker gone" }), {
          state: "failed",
          text: "Replay unavailable: worker gone",
        })
        assert.isFalse(canOpenNode(opening, fork, { pending: false, error: "worker gone" }))
        assert.isTrue(canOpenNode(opening, fork, { pending: false, error: null }))

        const s = yield* openWith(run, { model: cacheScenario.meta.id, findAll: "true", tab: "tree" })
        s.childEmit(DecisionTreeView, DecisionTreeViewEvents.PickedNode({ key: fork.key }))
          .expectExact(InspectPath)
          .resolve(
            InspectPath,
            AppMessage.FailedInspectPath({
              fingerprint: run.fingerprint,
              requestId: 1,
              key: fork.key,
              message: "worker gone",
            })
          )
          .expect(inspector(Locator.text("FORK INSPECTOR", { exact: true })))
          .toExist()
          .expect(byId("insp-replay-note"))
          .toHaveText("Replay unavailable: worker gone")
          .expect(byId("insp-replay-note"))
          .toHaveAttribute("data-replay", "failed")
          .expect(inspector(Locator.className("insp-fields")))
          .toBeAbsent()
          .expect(byId("insp-open-swim"))
          .toBeDisabled()

        // Nor does the Open message open the swimlane on the path it never produced.
        const story = yield* Story.make(AppNoDeps, {
          route: studioAt({ model: cacheScenario.meta.id, findAll: "true", tab: "tree" }),
        })
        story.loaded("initial", run)
        const tree = () => shownExploration(story.model, shownCheck(story.model, story.queries))
        const step = tree().selectedStep
        story.send(AppMessage.PickedTreeNode({ key: fork.key })).expectExact(InspectPath)
        story
          .resolve(
            InspectPath,
            AppMessage.FailedInspectPath({ fingerprint: run.fingerprint, requestId: 1, key: fork.key, message: "x" })
          )
          .expectNone()
        story.send(AppMessage.ClickedOpenInSwimlane({ key: fork.key })).expectNone()
        assert.strictEqual(tree().selectedStep, step)
      })
    )

    it.effect("offers no swimlane while a fork's replay is pending, and opens at the fork once it lands", () =>
      Effect.gen(function* () {
        const { fork, incoming, opening, run } = yield* forkOnPath
        // Pending on a path through it: its state still reads, but the swimlane waits for the replay.
        assert.isNull(replayNoteOf(opening, fork, { pending: true, error: null }))
        assert.isFalse(canOpenNode(opening, fork, { pending: true, error: null }))

        const s = yield* openWith(run, { model: cacheScenario.meta.id, findAll: "true", tab: "tree" })
        s.childEmit(DecisionTreeView, DecisionTreeViewEvents.PickedNode({ key: fork.key }))
          .expectExact(InspectPath)
          .expect(inspector(Locator.text("FORK INSPECTOR", { exact: true })))
          .toExist()
          .expect(inspector(byId("insp-replay-note")))
          .toBeAbsent()
          .expect(inspector(Locator.className("insp-fields")))
          .toExist()
          .expect(byId("insp-open-swim"))
          .toBeDisabled()
          .resolve(
            InspectPath,
            AppMessage.SucceededInspectPath({
              fingerprint: run.fingerprint,
              requestId: 1,
              key: fork.key,
              spine: opening.spine!,
            })
          )
          .expect(byId("insp-open-swim"))
          .toBeDisabled(false)

        // An Open sent while the replay is on its way waits for it, then opens at the fork's own step, never the
        // landed path's terminal event.
        const story = yield* Story.make(AppNoDeps, {
          route: studioAt({ model: cacheScenario.meta.id, findAll: "true", tab: "tree" }),
        })
        story.loaded("initial", run)
        const tree = () => shownExploration(story.model, shownCheck(story.model, story.queries))
        const route = story.model.route
        story.send(AppMessage.PickedTreeNode({ key: fork.key })).expectExact(InspectPath)
        const step = tree().selectedStep
        story.send(AppMessage.ClickedOpenInSwimlane({ key: fork.key })).expectExact(InspectPath)
        assert.strictEqual(tree().selectedStep, step)
        assert.isTrue(story.model.slicing?.open === true)
        story
          .resolve(
            InspectPath,
            AppMessage.SucceededInspectPath({
              fingerprint: run.fingerprint,
              requestId: 1,
              key: fork.key,
              spine: opening.spine!,
            })
          )
          .expectExact(Router.patchSearch(AppRoute, route, { tab: "swimlane" }))
          .resolve(Router.PatchSearch, "navigated")
        const last = opening.spine!.trace.length - 1
        // The fork's own event, where its inspector reads its stacks: never the earlier event that led into it.
        const own = opening.spine!.spine[fork.depth]!
        assert.strictEqual(tree().selectedStep, own.traceIndex)
        assert.isAbove(tree().selectedStep, incoming.traceIndex)
        assert.strictEqual(tree().selectedStep, forkTraceIndexOf(tree(), tree().nodes[fork.key]!))
        assert.strictEqual(tree().selectedStep, stepOfNode(tree(), fork.key))
        assert.isBelow(tree().selectedStep, last)
      })
    )

    it.effect("keeps a subtree's own replay error when only its path failed to replay", () =>
      Effect.gen(function* () {
        const { run, opening } = yield* twoLeaves
        const off = Object.values(opening.nodes).find(
          (node) => !isLeafKind(node.kind) && !replayShowsNode(opening, node)
        )
        assert.isDefined(off)
        const s = yield* Story.make(AppNoDeps, {
          route: studioAt({ model: cacheScenario.meta.id, findAll: "true", tab: "tree" }),
        })
        s.loaded("initial", run)
        s.send(AppMessage.PickedTreeNode({ key: off.key })).expectExact(InspectPath)
        const requestId = s.model.slicing?.requestId ?? -1
        // The subtree lands, its path's replay failed: the reason stays, rather than the generic fallback.
        s.resolve(
          InspectPath,
          AppMessage.SucceededExpandPrefix({
            fingerprint: run.fingerprint,
            requestId,
            key: off.key,
            nodes: [],
            spine: null,
            replayError: "worker gone",
          })
        ).expectNone()
        assert.deepStrictEqual(s.model.replayFailure, {
          fingerprint: run.fingerprint,
          key: off.key,
          message: "worker gone",
        })
        assert.isNull(s.model.slicing)
      })
    )
  })

  describe("a fork opened in the swimlane", () => {
    /** Fencing Lock's opening path, and the fork on it whose own decision is the `A pauses for GC` choice. */
    const gcFork = Effect.gen(function* () {
      const { firstBuggy } = yield* BundledRuns
      const opening = initialExploration(firstBuggy)
      const spine = opening.spine!
      const isGcChoice = (event: TraceEvent | undefined) =>
        event?.kind === "choice" && event.label === "A pauses for GC"
      const depth = spine.spine.findIndex((fork) => isGcChoice(spine.trace[fork.traceIndex]))
      // A fork below the root: the event of the fork that led into it is an earlier one, the scheduler's pick.
      assert.isAbove(depth, 0)
      const own = spine.spine[depth]!
      const incoming = spine.spine[depth - 1]!
      assert.isFalse(isGcChoice(spine.trace[incoming.traceIndex]))
      const fork = opening.nodes[keyOfPath(own.prefixBefore)]
      assert.isDefined(fork)
      assert.isFalse(isLeafKind(fork.kind))
      assert.strictEqual(fork.depth, depth)
      assert.strictEqual(forkTraceIndexOf(opening, fork), own.traceIndex)
      return { run: firstBuggy, opening, fork, own, incoming, isGcChoice }
    })

    it.effect("lands on the fork's own A pauses for GC choice, opened at once or once its replay lands", () =>
      Effect.gen(function* () {
        const { run, opening, fork, own, incoming, isGcChoice } = yield* gcFork
        const spine = opening.spine!
        const landsOnGc = (step: number) => {
          assert.strictEqual(step, own.traceIndex)
          assert.isTrue(isGcChoice(spine.trace[step]))
          assert.notStrictEqual(step, incoming.traceIndex)
        }
        assert.strictEqual(stepOfNode(opening, fork.key), own.traceIndex)
        // The root opens at its own fork too, the path's first decision.
        assert.strictEqual(stepOfNode(opening, ""), spine.spine[0]!.traceIndex)

        // Opened once its replay has landed, from the inspector.
        const now = yield* Story.make(AppNoDeps, { route: studioAt({ model: firstScenario.meta.id, tab: "tree" }) })
        now.loaded("initial", run)
        const nowTree = () => shownExploration(now.model, shownCheck(now.model, now.queries))
        now
          .send(AppMessage.PickedTreeNode({ key: fork.key }))
          .expectExact(InspectPath)
          .resolve(
            InspectPath,
            AppMessage.SucceededInspectPath({ fingerprint: run.fingerprint, requestId: 1, key: fork.key, spine })
          )
          .expectNone()
        now
          .send(AppMessage.ClickedOpenInSwimlane({ key: fork.key }))
          .expectExact(Router.patchSearch(AppRoute, now.model.route, { tab: "swimlane" }))
          .resolve(Router.PatchSearch, "navigated")
        landsOnGc(nowTree().selectedStep)

        // Opened while its replay is on its way: it waits, then lands on the same choice.
        const queued = yield* Story.make(AppNoDeps, { route: studioAt({ model: firstScenario.meta.id, tab: "tree" }) })
        queued.loaded("initial", run)
        const queuedTree = () => shownExploration(queued.model, shownCheck(queued.model, queued.queries))
        const route = queued.model.route
        queued.send(AppMessage.PickedTreeNode({ key: fork.key })).expectExact(InspectPath)
        queued.send(AppMessage.ClickedOpenInSwimlane({ key: fork.key })).expectExact(InspectPath)
        queued
          .resolve(
            InspectPath,
            AppMessage.SucceededInspectPath({ fingerprint: run.fingerprint, requestId: 1, key: fork.key, spine })
          )
          .expectExact(Router.patchSearch(AppRoute, route, { tab: "swimlane" }))
          .resolve(Router.PatchSearch, "navigated")
        landsOnGc(queuedTree().selectedStep)
      })
    )
  })

  describe("a replay superseded before it lands", () => {
    /** The Find All cache run: it shows its first counterexample, and a second leaf sits on another branch. */
    const twoLeaves = Effect.gen(function* () {
      const { cacheFindAll } = yield* BundledRuns
      const [first, second] = cacheFindAll.result.counterexamples
      assert.isDefined(first)
      assert.isDefined(second)
      const opening = initialExploration(cacheFindAll)
      assert.isTrue(pathsEqual(opening.spine!.terminal.branchPath, first.branchPath))
      const checker = yield* CheckerClient
      const secondSpine = yield* checker.inspectPath(cacheFindAll.source, second.branchPath, {
        maxDepth: cacheFindAll.options.maxDepth,
      })
      assert.isTrue(pathsEqual(secondSpine.terminal.branchPath, second.branchPath))
      const shownKey = keyOfPath(first.branchPath)
      const otherKey = keyOfPath(second.branchPath)
      return { run: cacheFindAll, opening, shownKey, otherKey, secondSpine }
    })

    it.effect("never replaces the trace a Timeline Open showed, nor moves its playhead", () =>
      Effect.gen(function* () {
        const { run, opening, otherKey, secondSpine, shownKey } = yield* twoLeaves
        const s = yield* Story.make(AppNoDeps, {
          route: studioAt({ model: cacheScenario.meta.id, findAll: "true", tab: "tree" }),
        })
        s.loaded("initial", run)
        const tree = () => shownExploration(s.model, shownCheck(s.model, s.queries))
        const route = s.model.route
        const last = opening.spine!.trace.length - 1
        // A sibling branch, picked in the Timeline: its replay is on its way.
        s.send(AppMessage.PickedTimelineBranch({ key: otherKey })).expectExact(ExpandPrefix)
        const pending = s.model.slicing
        assert.strictEqual(pending?.key, otherKey)
        // The shown leaf's Open, before that reply: it opens the shown path and supersedes the sibling's replay.
        s.send(AppMessage.RequestedTimelineLeaf({ key: shownKey }))
          .expectExact(ExpandPrefix, Router.patchSearch(AppRoute, route, { tab: "swimlane" }))
          .resolve(Router.PatchSearch, "navigated")
        assert.isNull(s.model.slicing)
        assert.isNull(s.model.replayFailure)
        assert.strictEqual(tree().selectedKey, shownKey)
        assert.strictEqual(tree().selectedStep, last)
        // The sibling's reply, landing late, changes nothing: not the trace, not the playhead, not the selection.
        s.resolve(
          ExpandPrefix,
          AppMessage.SucceededExpandPrefix({
            fingerprint: run.fingerprint,
            requestId: pending!.requestId,
            key: otherKey,
            nodes: [],
            spine: secondSpine,
          })
        ).expectNone()
        assert.isTrue(pathsEqual(tree().spine!.terminal.branchPath, opening.spine!.terminal.branchPath))
        assert.strictEqual(tree().selectedStep, last)
        assert.strictEqual(tree().selectedKey, shownKey)
        assert.isNull(s.model.slicing)
      })
    )

    it.effect("never reselects a node Reset discarded, nor opens it", () =>
      Effect.gen(function* () {
        const { run, otherKey, secondSpine } = yield* twoLeaves
        const s = yield* Story.make(AppNoDeps, {
          route: studioAt({ model: cacheScenario.meta.id, findAll: "true", tab: "tree" }),
        })
        s.loaded("initial", run)
        const tree = () => shownExploration(s.model, shownCheck(s.model, s.queries))
        const route = s.model.route
        const opening = tree()
        // The other leaf, picked and double-clicked: its replay is on its way, with an Open waiting on it.
        s.send(AppMessage.PickedTreeNode({ key: otherKey })).expectExact(InspectPath)
        s.send(AppMessage.ActivatedTreeNode({ key: otherKey })).expectExact(InspectPath)
        assert.isTrue(s.model.slicing?.open === true)
        // Reset, before it lands: the opening exploration, and no replay on its way.
        s.send(AppMessage.RequestedTreeReset()).expectExact(InspectPath)
        assert.isNull(s.model.slicing)
        assert.isNull(s.model.replayFailure)
        assert.deepStrictEqual(tree(), opening)
        // The late reply neither reselects the discarded leaf nor opens the swimlane.
        s.resolve(
          InspectPath,
          AppMessage.SucceededInspectPath({
            fingerprint: run.fingerprint,
            requestId: 1,
            key: otherKey,
            spine: secondSpine,
          })
        ).expectNone()
        assert.deepStrictEqual(tree(), opening)
        assert.strictEqual(s.model.route, route)
        // Nor does a late failure mark it.
        s.send(
          AppMessage.FailedInspectPath({ fingerprint: run.fingerprint, requestId: 1, key: otherKey, message: "x" })
        ).expectNone()
        assert.isNull(s.model.replayFailure)
        assert.isNull(s.model.notice)
      })
    )

    it.effect("never lays a probe Reset discarded over the fresh tree's counts", () =>
      Effect.gen(function* () {
        const { cacheBuggy: run } = yield* BundledRuns
        const s = yield* Story.make(AppNoDeps, { route: studioAt({ model: cacheScenario.meta.id, tab: "tree" }) })
        s.loaded("initial", run)
        const tree = () => shownExploration(s.model, shownCheck(s.model, s.queries))
        const key = tree().selectedKey
        // A probe of the selected subtree, on its way.
        s.send(AppMessage.RequestedTreeProbe()).expectExact(ProbePrefix)
        const requestId = s.model.probing
        assert.isNotNull(requestId)
        const checker = yield* CheckerClient
        const result = yield* checker.probePrefix(run.source, pathOfKey(key), {
          maxBranches: 64,
          maxDepth: run.options.maxDepth,
        })
        // Reset, before it lands: no probe on its way any more.
        s.send(AppMessage.RequestedTreeReset())
        assert.isNull(s.model.probing)
        const reset = tree()
        assert.isNull(reset.probe)
        // Had it landed, its counts would have changed the fresh tree.
        assert.notDeepEqual(applyProbe(reset, key, result, false), reset)
        // Its late reply leaves the fresh tree as Reset made it.
        s.resolve(
          ProbePrefix,
          AppMessage.SucceededProbePrefix({ fingerprint: run.fingerprint, requestId: requestId!, key, result })
        ).expectNone()
        assert.deepStrictEqual(tree(), reset)
        assert.isNull(s.model.probing)
        // Nor does a late failure say anything.
        s.send(
          AppMessage.FailedProbePrefix({ fingerprint: run.fingerprint, requestId: requestId!, key, message: "x" })
        ).expectNone()
        assert.isNull(s.model.notice)
      })
    )
  })

  describe("a fork's actor stacks in the tree inspector", () => {
    it.effect(
      "are taken at the fork itself on Cache Invalidation Race, never the path's end where both actors are done",
      () =>
        Effect.gen(function* () {
          const { cacheFindAll } = yield* BundledRuns
          const opening = initialExploration(cacheFindAll)
          const spine = opening.spine!
          const root = spine.spine[0]!
          const last = spine.trace.length - 1
          // At the path's end both actors are done; at the root fork neither has finished.
          const atEnd = liveFramesAt(spine.trace, last)
          const atRoot = liveFramesAt(spine.trace, root.traceIndex)
          assert.isTrue(atEnd.length > 0 && atEnd.every((frame) => frame.status === "done"))
          assert.isAbove(atRoot.length, 0)
          assert.isTrue(atRoot.every((frame) => frame.status !== "done"))

          const story = yield* Story.make(AppNoDeps, {
            route: studioAt({ model: cacheScenario.meta.id, findAll: "true", tab: "tree" }),
          })
          story.loaded("initial", cacheFindAll)
          story.send(AppMessage.PickedTreeNode({ key: "" })).expectExact(InspectPath)
          story
            .resolve(
              InspectPath,
              AppMessage.SucceededInspectPath({ fingerprint: cacheFindAll.fingerprint, requestId: 1, key: "", spine })
            )
            .expectNone()
          assert.strictEqual(shownExploration(story.model, shownCheck(story.model, story.queries)).selectedStep, last)

          const s = yield* openWith(cacheFindAll, { model: cacheScenario.meta.id, findAll: "true", tab: "tree" })
          s.childEmit(DecisionTreeView, DecisionTreeViewEvents.PickedNode({ key: "" }))
            .expectExact(InspectPath)
            .resolve(
              InspectPath,
              AppMessage.SucceededInspectPath({ fingerprint: cacheFindAll.fingerprint, requestId: 1, key: "", spine })
            )
          // The playhead stands at the path's end, but the fork's stacks are the fork's own.
          s.expect(Locator.inside(byId("inspector"), Locator.text("FORK INSPECTOR", { exact: true })))
            .toExist()
            .expect(Locator.text("WATCHED STATE AT THIS FORK"))
            .toExist()
            .expect(Locator.className("stack-card"))
            .toHaveCount(atRoot.length)
            .expect(Locator.attr("data-status", "done"))
            .toHaveCount(0)
          for (const frame of atRoot) {
            s.expect(Locator.attr("data-actor", frame.actor)).toHaveAttribute("data-status", frame.status)
          }
          const next = scheduledActorAt(spine.trace, root.traceIndex)
          if (next !== null)
            s.expect(Locator.attr("data-scheduled", "true")).toHaveAttribute("data-actor-id", String(next))
          // A leaf's stacks are its path's last: the settled leaf shows what it always did.
          const leaf = keyOfPath(spine.terminal.branchPath)
          s.childEmit(DecisionTreeView, DecisionTreeViewEvents.PickedNode({ key: leaf }))
            .expectExact(InspectPath)
            .resolve(
              InspectPath,
              AppMessage.SucceededInspectPath({ fingerprint: cacheFindAll.fingerprint, requestId: 2, key: leaf, spine })
            )
            .expect(Locator.text("LEAF INSPECTOR", { exact: true }))
            .toExist()
            .expect(Locator.className("stack-card"))
            .toHaveCount(atEnd.length)
            .expect(Locator.attr("data-status", "done"))
            .toHaveCount(atEnd.length)
        })
    )
  })

  describe("the VM Peek dialog's handler code on a phone", () => {
    it("parts a comment after code from the code, and leaves a comment line and a plain line whole", () => {
      const tokens = [
        { kind: "api", text: "m" },
        { kind: "", text: "." },
        { kind: "api", text: "assert" },
        { kind: "", text: "     " },
        { kind: "c", text: "// fail(message)" },
      ] as const
      const split = splitTrailingComment(tokens)
      assert.deepStrictEqual(
        split.code.map((t) => t.text),
        ["m", ".", "assert"]
      )
      assert.strictEqual(split.gap, "     ")
      assert.deepStrictEqual(
        split.comment.map((t) => t.text),
        ["// fail(message)"]
      )
      const commentOnly = [{ kind: "c", text: "// a whole-line comment" }] as const
      assert.deepStrictEqual(splitTrailingComment(commentOnly), { code: commentOnly, gap: "", comment: [] })
      const plain = [
        { kind: "f", text: "drainFibers" },
        { kind: "p", text: "()" },
      ] as const
      assert.deepStrictEqual(splitTrailingComment(plain), { code: plain, gap: "", comment: [] })
    })
  })

  describe("the buggy-vs-fixed diff gutter", () => {
    it("marks code the fix changes in every model, with the statement a fix guards under a comment-only change", () => {
      for (const scenario of scenarios) {
        for (const variant of ["buggy", "fixed"] as const) {
          const shown = bundledSource(scenario.meta.id, variant)
          const other = bundledSource(scenario.meta.id, variant === "buggy" ? "fixed" : "buggy")
          const lines = shown.split("\n")
          const marked = changedLines(shown, other)
          const label = `${scenario.meta.id}/${variant}`
          assert.isAbove(marked.length, 0, label)
          // Never only comments: at least one marked line runs.
          assert.isTrue(
            marked.some((line) => isCodeLine(lines[line - 1]!)),
            label
          )
          // A marked line of code the other variant keeps (it has the line as many times or more) is only ever the
          // statement under a marked comment: nothing the fix leaves alone is marked on its own.
          const occurrences = (text: string) => (line: string) => line.trimEnd() === text
          const otherLines = other.split("\n")
          for (const line of marked) {
            const text = lines[line - 1]!.trimEnd()
            const kept = otherLines.filter(occurrences(text)).length >= lines.filter(occurrences(text)).length
            if (!kept || !isCodeLine(text)) continue
            const above = lines.slice(0, line - 1).findLastIndex((text) => text.trim() !== "")
            assert.isTrue(above >= 0 && marked.includes(above + 1) && !isCodeLine(lines[above]!), `${label}:${line}`)
          }
        }
      }
      // The cache race: the bug's note and the unguarded write it explains, against the fix's guard.
      const cacheBuggy = bundledSource(cacheScenario.meta.id, "buggy").split("\n")
      assert.deepStrictEqual(
        changedLines(cacheBuggy.join("\n"), bundledSource(cacheScenario.meta.id, "fixed")).map((line) =>
          cacheBuggy[line - 1]!.trim()
        ),
        ["// Bug: populates cache after writer invalidated it", "store.cache = loaded"]
      )
    })
  })

  describe("a one-branch run's timeline and the VM Peek counters", () => {
    it.effect("say 1 branch, and name the model's own choices beside the scheduler's", () =>
      Effect.gen(function* () {
        assert.strictEqual(branchCount(1), "1 branch")
        assert.strictEqual(branchCount(2), "2 branches")
        const run = yield* checkSource(failsAtOnce)
        assert.strictEqual(run.result.metrics.branches, 1)
        const exploration = initialExploration(run)
        const timeline = yield* HtmlScene.make(DecisionTreeView, {
          mode: "timeline",
          emptyMessage: null,
          source: failsAtOnce,
          exploration,
          actors: run.result.actors,
          failingKeys: [keyOfPath(run.result.counterexamples[0]!.branchPath)],
          heatmap: false,
          playhead: null,
          totalBranches: run.result.metrics.branches,
          stoppedAfter: null,
          probing: false,
          playing: false,
          canPlay: true,
        })
        timeline.expect(Locator.className("graph-caption")).toHaveText(/^active path \[[^\]]*\] · 1 branch$/)
        const { firstBuggy } = yield* BundledRuns
        const s = yield* openWith(firstBuggy)
        s.click(byId("vm-peek-btn"))
          .expectMount(RevealLitLine())
          // The core counts a fork only once the search takes a second option at it: the labels say "extra".
          .expect(Locator.text("Extra Model Branches", { exact: true }))
          .toExist()
          .expect(Locator.text("Extra Schedule Branches", { exact: true }))
          .toExist()
          .expect(Locator.text("Choices"))
          .toBeAbsent()
      })
    )
  })

  describe("the VM Peek dialog", () => {
    it.effect("says an async check failed on Async Bank Transfer, and lights m.exploreAsync, not m.assert", () =>
      Effect.gen(function* () {
        const run = yield* checkBundled("bank-transfer", "buggy").pipe(Effect.provide(CheckerClient.layerInline))
        const source = bundledSource("bank-transfer", "buggy")
        const trace = run.result.counterexamples[0]!.trace
        const failure = trace[trace.length - 1]
        assert.strictEqual(failure?.kind, "assert")
        const origin = failureOriginOf(failure, trace[trace.length - 2], source)
        assert.strictEqual(origin, "check")
        const lit = activeClauses(failure, origin)
        assert.isTrue(lit.has("async"))
        assert.isFalse(lit.has("assert"))
        const stopped = explainEvent(failure, { findAll: false, strategy: "bfs", origin })
        assert.match(stopped, /^An invariant check failed/)
        assert.notInclude(stopped, "m.assert failed")
        assert.include(stopped, "the search stopped here with the shortest counterexample")
        assert.notInclude(stopped, "sibling")
        assert.isAbove(run.result.metrics.branches, 1)
        const searching = explainEvent(failure, {
          findAll: true,
          strategy: "bfs",
          origin,
          branches: run.result.metrics.branches,
        })
        assert.include(searching, "while sibling branches were explored for other failures.")
      })
    )

    it.effect("says m.assert failed where an m.assert did, and only claims a search went on under Find All", () =>
      Effect.gen(function* () {
        const { cacheBuggy } = yield* BundledRuns
        const source = bundledSource(cacheScenario.meta.id, "buggy")
        const trace = cacheBuggy.spine!.trace
        const failure = trace[trace.length - 1]
        const origin = failureOriginOf(failure, trace[trace.length - 2], source)
        assert.strictEqual(origin, "assert")
        assert.deepStrictEqual([...activeClauses(failure, origin)].sort(), ["assert", "handle", "prune"])
        const text = explainEvent(failure, { findAll: false, strategy: "dfs", origin, source })
        assert.match(text, /^check\.assert failed: /)
        assert.include(text, "the search stopped here with the first counterexample")
        assert.notInclude(text, "sibling")
      })
    )
  })

  describe("a failing leaf's source line", () => {
    it.effect("is the m.assert that failed, not the first m.assert in the model", () =>
      Effect.gen(function* () {
        const run = yield* checkSource(twoAsserts).pipe(Effect.provide(CheckerClient.layerInline))
        assert.strictEqual(run.result.status, "COUNTEREXAMPLE")
        const counterexample = run.result.counterexamples[0]!
        // The text match the inspector used to rely on finds the first `m.assert(`, on line 7.
        assert.strictEqual(findSourceLine(twoAsserts, "fail", counterexample.message), 7)
        assert.strictEqual(failingLineOf(counterexample.trace, counterexample.message), 8)
        const spine = initialExploration(run).spine
        if (spine !== null) assert.strictEqual(failingLineOf(spine.trace, spine.terminal.message), 8)
        assert.strictEqual(failingLineOf([], "anything"), 0)
      })
    )
  })

  describe("the swimlane", () => {
    it("writes a flat JSON payload the way a reader would", () => {
      assert.strictEqual(formatPayload('{"token": 2}'), "token: 2")
      assert.strictEqual(formatPayload('{"myToken": 1}'), "myToken: 1")
      assert.strictEqual(formatPayload('{"value": "v1", "version": 1}'), 'value: "v1", version: 1')
      assert.strictEqual(formatPayload('{"writes": [1, 2]}'), "writes: [1,2]")
      // Anything else stays as it is.
      assert.strictEqual(formatPayload("plain text"), "plain text")
      assert.strictEqual(formatPayload("{not json}"), "{not json}")
      assert.strictEqual(formatPayload("[1, 2]"), "[1, 2]")
      assert.strictEqual(formatPayload("{}"), "{}")
    })

    it.effect("ends a passing path on the state it finished with, after its last step ran", () =>
      Effect.gen(function* () {
        const { firstFixed } = yield* BundledRuns
        assert.strictEqual(firstScenario.meta.id, "fencing-lock")
        const terminal = initialExploration(firstFixed).spine?.terminal ?? null
        assert.strictEqual(terminal?.kind, "pass")
        const final = finalStateOf(terminal)
        assert.isNotNull(final)
        assert.include(final!, "writes: ")
        assert.isNull(finalStateOf(null))
      })
    )
  })
  describe("a trace the search's budget cut off", () => {
    it.effect("is a bounded trace, never a passing one, at depth 1 and at depth 0", () =>
      Effect.gen(function* () {
        const source = bundledSource(firstScenario.meta.id, "buggy")
        for (const maxDepth of [1, 0]) {
          const run = yield* checkSource(source, { ...defaultSearchOptions, maxDepth })
          assert.strictEqual(run.result.status, "TRUNCATED", `depth ${maxDepth}`)
          const exploration = initialExploration(run)
          const outcome = traceOutcomeOf(exploration, run.result)
          assert.strictEqual(outcome, "truncated", `depth ${maxDepth}`)
          assert.strictEqual(traceLabel[outcome], "BOUNDED TRACE")
          const message = emptyTraceMessage(null, run.result, outcome)
          assert.strictEqual(message, "Search stopped at the configured budget before logging any steps.")
          assert.notInclude(message, "passed")
          // The page: the bounded label, over the budget's message when no step was logged, and never the green verdict.
          const s = yield* openWith(run, swimlane)
          s.expect(byId("swim-verified")).toBeAbsent().expect(byId("swim-bar-label")).toHaveText("BOUNDED TRACE")
          if ((exploration.spine?.trace.length ?? 0) === 0) {
            assert.strictEqual(maxDepth, 0)
            s.expect(Locator.className("empty-msg")).toHaveText(message)
          }
        }
        // A passing path stays a passing one.
        const { firstFixed } = yield* BundledRuns
        assert.strictEqual(traceOutcomeOf(initialExploration(firstFixed), firstFixed.result), "pass")
      })
    )
  })

  describe("an unchecked edit", () => {
    it.effect("offers no jump to the old run's lines, and ignores one from before the edit", () =>
      Effect.gen(function* () {
        const { cacheBuggy } = yield* BundledRuns
        const source = bundledSource(cacheScenario.meta.id, "buggy")
        const stack = (actor: string) => Locator.inside(byId("insp-stacks"), Locator.attr("data-actor", actor))
        const s = yield* openWith(cacheBuggy, { model: cacheScenario.meta.id, tab: "swimlane" })
        s.type(byId("scrubber"), "3")
          .expect(Locator.inside(stack("reader"), Locator.className("stack-line")))
          .toExist()
          .childEmit(EditorPane, EditorPaneEvents.ToggledLive({ live: false }))
          .childEmit(EditorPane, EditorPaneEvents.Edited({ source: `// shifted\n${source}` }))
          .expect(Locator.className("stack-line"))
          .toHaveCount(0)
          .expect(byId("insp-stacks"))
          .toExist()

        // In the update too: a line clicked before the edit doesn't move the editor or the phone's view.
        const story = yield* Story.make(AppNoDeps, { route: studioAt({ model: cacheScenario.meta.id }) })
        story.loaded("initial", cacheBuggy)
        story
          .send(AppMessage.ToggledEditorLive({ live: false }))
          .send(AppMessage.EditedEditorSource({ source: `// shifted\n${source}` }))
          .send(AppMessage.ClickedSourceLine({ line: 21 }))
        assert.deepStrictEqual(story.model.reveal, noReveal)
        assert.strictEqual(story.model.mobileView, "tree")
      })
    )
  })

  describe("an edited model's blurb", () => {
    /** The editor pane on the hero's buggy model, its text as `source`. */
    const editorOn = (source: string, edited: boolean) =>
      Effect.gen(function* () {
        const bundled = bundledSource(firstScenario.meta.id, "buggy")
        const diff = changedLines(bundled, bundledSource(firstScenario.meta.id, "fixed"))
        const props: EditorPaneProps = {
          scenario: firstScenario.meta.id,
          variant: "buggy",
          source,
          edited,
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
        s.expectMount(FitBlurb()).expectMount(AttachEditor({ reveal: props.reveal, source: props.source }))
        return s
      })

    it.effect("drops the starter's description and its bug once the code is edited, and says how to restore it", () =>
      Effect.gen(function* () {
        const bundled = bundledSource(firstScenario.meta.id, "buggy")
        const blurb = Locator.className("blurb")
        const note = editedBlurb(firstScenario.meta.name, "checked")
        const starter = yield* editorOn(bundled, false)
        starter.expect(blurb).toHaveText(/Buggy: Storage accepts any token/)
        const edited = yield* editorOn(`// mine\n${bundled}`, true)
        edited
          .expect(blurb)
          .toHaveText(note)
          .expect(blurb)
          .toHaveText(/^(?![\s\S]*(Buggy:|Fixed:|Storage accepts any token))/)
          .expect(blurb)
          .toHaveAttribute("title", note)
          .expect(Locator.text("Reset"))
          .toExist()
        assert.strictEqual(
          note,
          `Edited copy of ${firstScenario.meta.name}. Showing results for your code. Use Reset to restore.`
        )
        assert.notInclude(note, "\u2014")
      })
    )

    it("says what the verdict beside it covers: an edit waiting for Run Check, being checked, or checked", () => {
      const name = firstScenario.meta.name
      const unchecked = editedBlurb(name, "unchecked")
      assert.strictEqual(unchecked, `Edited copy of ${name}. Click Run Check to check your edits, or Reset to restore.`)
      assert.notInclude(unchecked, "Checking")
      assert.notInclude(unchecked, "Showing results")
      assert.strictEqual(editedBlurb(name, "running"), `Edited copy of ${name}. Checking your code below.`)
      for (const state of ["unchecked", "running", "checked"] as const) {
        assert.notInclude(editedBlurb(name, state), "\u2014")
      }
    })
  })

  describe("an unchecked edit of a verified model", () => {
    it.effect("reads PREVIOUS RUN · UNCHECKED, never VERIFIED, until Run Check checks it and finds the bug", () =>
      Effect.gen(function* () {
        const { firstFixed } = yield* BundledRuns
        const name = firstScenario.meta.name
        const fixed = bundledSource(firstScenario.meta.id, "fixed")
        // The fixed Fencing Lock's assertion, turned around: any path that accepts two writes in order now fails.
        const breaking = fixed.replace("t >= (writes[i - 1] ?? INITIAL_FENCE)", "t < (writes[i - 1] ?? INITIAL_FENCE)")
        assert.notStrictEqual(breaking, fixed)
        const run = yield* checkSource(breaking)
        assert.strictEqual(run.result.status, "COUNTEREXAMPLE")
        const blurb = Locator.className("blurb")
        const s = yield* openWith(firstFixed, { variant: "fixed", tab: "swimlane" })
        s.expect(byId("status"))
          .toHaveText(/^VERIFIED · 0 BUGS/)
          .expect(byId("swim-verified"))
          .toExist()
          .childEmit(EditorPane, EditorPaneEvents.ToggledLive({ live: false }))
          .childEmit(EditorPane, EditorPaneEvents.Edited({ source: breaking }))
          // The verdict on screen is the fixed model's: it is never shown as the edit's.
          .expect(byId("status"))
          .toHaveAttribute("data-status", "warn")
          .expect(byId("status"))
          .toHaveAttribute("data-unchecked", "")
          .expect(Locator.className("badge"))
          .toHaveText(UNCHECKED_VERDICT.badge)
          .expect(Locator.className("badge"))
          .toHaveText("PREVIOUS RUN · UNCHECKED")
          .expect(byId("status-msg"))
          .toHaveText("Your edits have not been checked yet. Click Run Check to test this code.")
          .expect(byId("status-stats"))
          .toHaveText(/^previous: \d+ branches · [\d.]+ ms$/)
          .expect(byId("status"))
          .toHaveText(/^(?![\s\S]*(VERIFIED|BUG FOUND|passed))/)
          .expect(byId("swim-verified"))
          .toBeAbsent()
          .expect(Locator.text("✓ VERIFIED"))
          .toBeAbsent()
          .expect(byId("copy-replay"))
          .toBeAbsent()
          // Run Check checks the edit at once.
          .childEmit(EditorPane, EditorPaneEvents.RequestedRun())
          .expectExact(RunCheck.make({ source: breaking, options: defaultSearchOptions }))
          .resolve(RunCheck, AppMessage.SucceededRunCheck({ source: breaking, run }))
          .expect(byId("status"))
          .toHaveAttribute("data-status", "fail")
          .expect(byId("status"))
          .toHaveText(/^BUG FOUND · \d+ DECISIONS?/)
          .expect(byId("status"))
          .toHaveText(/^(?![\s\S]*(UNCHECKED|previous:))/)
          .expect(byId("swim-verified"))
          .toBeAbsent()

        // The editor beside it (a child the studio's scene stubs, so rendered on its own with the props the studio
        // passes): the blurb asks for the check instead of claiming one runs, then says what the verdict covers.
        const editor = (props: Pick<EditorPaneProps, "running" | "stale">) =>
          Effect.gen(function* () {
            const diff = changedLines(fixed, bundledSource(firstScenario.meta.id, "buggy"))
            const all: EditorPaneProps = {
              scenario: firstScenario.meta.id,
              variant: "fixed",
              source: breaking,
              edited: true,
              diffLines: diff,
              diffNote: { count: diff.length, against: "buggy", firstLine: diff[0]! },
              errorLine: null,
              traceLine: 0,
              frames: [],
              actors: [],
              reveal: noReveal,
              live: false,
              options: defaultSearchOptions,
              apple: false,
              ...props,
            }
            const scene = yield* HtmlScene.make(EditorPane, all)
            scene.expectMount(FitBlurb()).expectMount(AttachEditor({ reveal: all.reveal, source: all.source }))
            return scene
          })
        const waiting = yield* editor({ stale: true, running: false })
        waiting
          .expect(blurb)
          .toHaveText(editedBlurb(name, "unchecked"))
          .expect(blurb)
          .toHaveText(/Click Run Check to check your edits/)
          .expect(blurb)
          .toHaveText(/^(?![\s\S]*(Checking|checking your code|Showing results))/)
          .expect(blurb)
          .toHaveAttribute("title", editedBlurb(name, "unchecked"))
          .expect(byId("edit-note"))
          .toHaveText("Edited · click Run Check")
        const checking = yield* editor({ stale: true, running: true })
        checking.expect(blurb).toHaveText(editedBlurb(name, "running"))
        const checked = yield* editor({ stale: false, running: false })
        checked.expect(blurb).toHaveText(editedBlurb(name, "checked"))
      })
    )

    it("is the header's own verdict, scoped to the previous run's size", () => {
      assert.deepStrictEqual(UNCHECKED_VERDICT, {
        tone: "warn",
        badge: "PREVIOUS RUN · UNCHECKED",
        subtitle: "UNCHECKED EDITS",
        headline: "Your edits have not been checked yet. Click Run Check to test this code.",
      })
    })
  })

  describe("an edit of a verified model being checked", () => {
    it.effect("still reads as the previous run, never VERIFIED, until the edit's own result lands", () =>
      Effect.gen(function* () {
        const { firstFixed } = yield* BundledRuns
        const fixed = bundledSource(firstScenario.meta.id, "fixed")
        const breaking = fixed.replace("t >= (writes[i - 1] ?? INITIAL_FENCE)", "t < (writes[i - 1] ?? INITIAL_FENCE)")
        const run = yield* checkSource(breaking)
        assert.deepStrictEqual(CHECKING_EDIT_VERDICT, {
          tone: "warn",
          badge: "PREVIOUS RUN · CHECKING…",
          subtitle: "CHECKING YOUR EDITS",
          headline: "Checking your edits. The result below is from the previous run.",
        })
        const s = yield* openWith(firstFixed, { variant: "fixed", tab: "swimlane" })
        s.expect(byId("status"))
          .toHaveText(/^VERIFIED · 0 BUGS/)
          .expect(byId("swim-verified"))
          .toExist()
          .childEmit(EditorPane, EditorPaneEvents.ToggledLive({ live: false }))
          .childEmit(EditorPane, EditorPaneEvents.Edited({ source: breaking }))
          .expect(Locator.className("badge"))
          .toHaveText("PREVIOUS RUN · UNCHECKED")
          // Run Check: stale and running at once. The fixed model's pass is still not the edit's verdict.
          .childEmit(EditorPane, EditorPaneEvents.RequestedRun())
          .expectExact(RunCheck.make({ source: breaking, options: defaultSearchOptions }))
          .expect(byId("result"))
          .toHaveAttribute("data-state", "running")
          .expect(byId("status"))
          .toHaveAttribute("data-unchecked", "")
          .expect(byId("status"))
          .toHaveAttribute("data-status", "warn")
          .expect(Locator.className("badge"))
          .toHaveText("PREVIOUS RUN · CHECKING…")
          .expect(byId("status-msg"))
          .toHaveText(CHECKING_EDIT_VERDICT.headline)
          .expect(byId("status-stats"))
          .toHaveText(/^previous: \d+ branches · [\d.]+ ms$/)
          .expect(byId("status"))
          .toHaveText(/^(?![\s\S]*(VERIFIED|0 BUGS|passed))/)
          .expect(byId("swim-verified"))
          .toBeAbsent()
          .expect(Locator.text("✓ VERIFIED"))
          .toBeAbsent()
          .expect(byId("copy-replay"))
          .toBeAbsent()
          // The edit's own result lands: only now does the header give a verdict.
          .resolve(RunCheck, AppMessage.SucceededRunCheck({ source: breaking, run }))
          .expect(byId("status"))
          .toHaveAttribute("data-status", "fail")
          .expect(byId("status"))
          .toHaveText(/^BUG FOUND · \d+ DECISIONS?/)
          .expect(byId("status"))
          .toHaveText(/^(?![\s\S]*(UNCHECKED|CHECKING|previous:))/)
      })
    )
  })

  describe("a choice fork", () => {
    it.effect("is labeled a choice in the swimlane, never a fault the model didn't inject", () =>
      Effect.gen(function* () {
        const { firstBuggy } = yield* BundledRuns
        const trace = initialExploration(firstBuggy).spine?.trace ?? []
        assert.isTrue(trace.some((event) => event.kind === "choice"))
        const s = yield* openWith(firstBuggy, swimlane)
        s.expect(Locator.text("CHOICE")).toExist().expect(Locator.text("FAULT")).toHaveCount(0)
      })
    )
  })

  describe("a passing path's last moment", () => {
    it.effect("labels both inspector columns with the last step, and the verdict carries the final state", () =>
      Effect.gen(function* () {
        const { firstFixed } = yield* BundledRuns
        const spine = initialExploration(firstFixed).spine!
        assert.strictEqual(spine.terminal.kind, "pass")
        const last = spine.trace.length - 1
        const event = spine.trace[last]!
        // The guest records frames at each event and none after the last: the studio shows exactly those.
        const frames = liveFramesAt(spine.trace, last)
        assert.deepStrictEqual(frames, event.frames ?? [])
        assert.isAbove(frames.length, 0)
        // As recorded, the last step's frames were taken as it ran: its actor still reads as running there.
        const running = frames.filter((frame) => frame.status === "running")
        assert.isAbove(running.length, 0)
        assert.include(finalStateOf(spine.terminal)!, "writes: [2]", finalStateOf(spine.terminal)!)
        const total = spine.trace.length
        const s = yield* openWith(firstFixed, swimlane)
        s.expect(byId("swim-verified"))
          .toExist()
          .expect(Locator.inside(byId("swim-verified"), Locator.className("swim-final")))
          .toHaveText(`Final state: ${finalStateOf(spine.terminal)!}`)
          // Both columns describe the same step: no FINAL beside a stack still running at it.
          .expect(Locator.text(`WATCHED STATE · EVENT ${total} / ${total}`))
          .toExist()
          .expect(Locator.text(`ACTOR STACKS · EVENT ${total} / ${total}`))
          .toExist()
          .expect(Locator.text("FINAL WATCHED STATE"))
          .toHaveCount(0)
          .expect(Locator.inside(byId("insp-stacks"), Locator.className("stack-card")))
          .toHaveCount(frames.length)
          .expect(Locator.inside(byId("insp-stacks"), Locator.attr("data-status", "running")))
          .toHaveCount(running.length)
          .expect(Locator.inside(byId("insp-stacks"), Locator.attr("data-status", "done")))
          .toHaveCount(frames.filter((frame) => frame.status === "done").length)
          // The last step's own snapshot already holds B's write: the final state changes nothing after it.
          .expect(Locator.inside(byId("inspector"), Locator.attr("data-change", "changed")))
          .toHaveCount(0)
          .expect(Locator.inside(byId("inspector"), Locator.attr("data-change", "added")))
          .toHaveCount(0)
          .expect(Locator.inside(byId("inspector"), Locator.attr("data-change", "removed")))
          .toHaveCount(0)
          .expect(Locator.inside(byId("inspector"), Locator.className("insp-fields")))
          .toHaveText(/storageFence\s*2/)
        // Every other step is headed with its own position, in both columns.
        s.type(byId("scrubber"), "0")
          .expect(Locator.text(`WATCHED STATE · EVENT 1 / ${total}`))
          .toExist()
          .expect(Locator.text(`ACTOR STACKS · EVENT 1 / ${total}`))
          .toExist()
          .expect(Locator.text(`ACTOR STACKS · EVENT ${total} / ${total}`))
          .toHaveCount(0)
      })
    )
  })

  describe("a failing leaf replayed after the search", () => {
    it.effect("says it was replayed separately, not that the search stopped on it", () =>
      Effect.gen(function* () {
        const { cacheBuggy, cacheFindAll } = yield* BundledRuns
        const second = cacheFindAll.result.counterexamples[1]!
        const first = cacheBuggy.result.counterexamples[0]!
        assert.notStrictEqual(keyOfPath(second.branchPath), keyOfPath(first.branchPath))
        const opening = initialExploration(cacheBuggy)
        assert.isTrue(isFirstSearchFailureOf(opening, cacheBuggy.result))
        const checker = yield* CheckerClient
        const replayed = yield* checker.inspectPath(cacheBuggy.source, second.branchPath, {
          maxDepth: cacheBuggy.options.maxDepth,
        })
        const other = applySpine(opening, replayed, keyOfPath(second.branchPath))
        assert.isFalse(isFirstSearchFailureOf(other, cacheBuggy.result))
        const failure = replayed.trace[replayed.trace.length - 1]
        assert.strictEqual(failure?.kind, "assert")
        const text = explainEvent(failure, { findAll: false, strategy: "bfs", origin: "assert", firstFailure: false })
        assert.include(text, REPLAYED_SEPARATELY)
        assert.notInclude(text, "stopped here")
        assert.notInclude(text, ", and Search.prune")
        // The first counterexample is where the search stopped; under Find All, siblings searched on.
        const stopped = explainEvent(failure, { findAll: false, strategy: "bfs", origin: "assert", firstFailure: true })
        assert.include(stopped, "and the search stopped here with the shortest counterexample.")
        assert.include(
          explainEvent(failure, { findAll: false, strategy: "dfs", origin: "assert", firstFailure: true }),
          "and the search stopped here with the first counterexample."
        )
        assert.include(
          explainEvent(failure, {
            findAll: true,
            strategy: "bfs",
            origin: "assert",
            firstFailure: false,
            branches: cacheFindAll.result.metrics.branches,
          }),
          "while sibling branches were explored for other failures."
        )
        // Plain English in the handler code: no engine-internal names.
        assert.isFalse(handlerLinesOf("bfs").some((line) => line.text.includes("explorePromisesReport")))
        assert.isTrue(
          handlerLinesOf("dfs").some((line) => line.text.includes("// explores promise microtask orders within budget"))
        )
        assert.isFalse(handlerLinesOf("bfs").some((line) => /every promise microtask order/.test(line.text)))
      })
    )
  })

  describe("a deadlock", () => {
    it.effect("is the scheduler's, never m.exploreAsync's or m.assert's", () =>
      Effect.gen(function* () {
        const run = yield* checkSource(deadlocks)
        assert.strictEqual(run.result.status, "COUNTEREXAMPLE")
        const trace = run.result.counterexamples[0]!.trace
        const failure = trace[trace.length - 1]
        assert.strictEqual(failure?.kind, "assert")
        assert.match(failure?.kind === "assert" ? failure.message : "", /deadlock/i)
        const origin = failureOriginOf(failure, trace[trace.length - 2], deadlocks)
        assert.strictEqual(origin, "deadlock")
        // With no actor ready the scheduler never forks: it fails the branch, so only the handler and prune light.
        assert.deepStrictEqual([...activeClauses(failure, origin)].sort(), ["handle", "prune"])
        assert.isFalse(activeClauses(failure, origin).has("schedule"))
        // Its step is a deadlock, not an assertion.
        assert.strictEqual(stepKindOf(failure!, origin), "DEADLOCK")
        const text = explainEvent(failure, { findAll: false, strategy: "bfs", origin, firstFailure: true })
        assert.isTrue(text.startsWith(DEADLOCK_EXPLAINED))
        assert.notInclude(text, "m.exploreAsync")
        assert.notInclude(text, "m.assert")
      })
    )

    it.effect("is the dialog's DEADLOCK step, lighting the handler and prune but not the scheduler's fork", () =>
      Effect.gen(function* () {
        const run = yield* checkSource(deadlocks)
        const trace = run.result.counterexamples[0]!.trace
        const { firstBuggy } = yield* BundledRuns
        const swim = yield* openWith(firstBuggy, swimlane)
        swim
          .childEmit(EditorPane, EditorPaneEvents.ToggledLive({ live: false }))
          .childEmit(EditorPane, EditorPaneEvents.Edited({ source: deadlocks }))
          .childEmit(EditorPane, EditorPaneEvents.RequestedRun())
          .expectExact(RunCheck.make({ source: deadlocks, options: defaultSearchOptions }))
          .resolve(RunCheck, AppMessage.SucceededRunCheck({ source: deadlocks, run }))
          .click(Locator.className("is-assert"))
          .click(byId("vm-peek-btn"))
          .expectMount(RevealLitLine())
          .expect(byId("vm-peek-step"))
          .toHaveText(`EVENT ${trace.length} / ${trace.length} · DEADLOCK`)
          .expect(Locator.attr("data-clause", "handle"))
          .toHaveAttribute("class", "peek-line is-active")
          .expect(Locator.attr("data-clause", "schedule"))
          .toHaveAttribute("class", "peek-line")
          .expect(Locator.attr("data-clause", "assert"))
          .toHaveAttribute("class", "peek-line")
      })
    )

    it.effect("is blamed on neither the scheduler nor m.assert when both share its line", () =>
      Effect.gen(function* () {
        const run = yield* checkSource(deadlocksBesideAssert)
        assert.strictEqual(run.result.status, "COUNTEREXAMPLE")
        const trace = run.result.counterexamples[0]!.trace
        const failure = trace[trace.length - 1]
        assert.strictEqual(failure?.kind, "assert")
        // Recorded on the `m.join(); m.assert(true, "ok")` line, whose text names m.assert.
        if (failure?.kind === "assert" && failure.line !== undefined && failure.line > 0) {
          assert.include(deadlocksBesideAssert.split("\n")[failure.line - 1]!, "m.assert(")
        }
        // Either the m.join() or the m.assert on that line could have raised it: the run doesn't say which.
        const origin = failureOriginOf(failure, trace[trace.length - 2], deadlocksBesideAssert)
        assert.strictEqual(origin, "ambiguous")
        assert.deepStrictEqual([...activeClauses(failure, origin)].sort(), ["handle", "prune"])
        const text = explainEvent(failure, { findAll: false, strategy: "bfs", origin, firstFailure: true })
        const line = failure?.kind === "assert" ? (failure.line ?? 0) : 0
        const message = failure?.kind === "assert" ? failure.message : ""
        assert.isTrue(text.startsWith(`This branch failed on line ${line}: ${message}`), text)
        assert.include(text, "Then Search.prune aborted this branch")
        assert.notInclude(text, DEADLOCK_EXPLAINED)
        assert.notInclude(text, "m.assert failed")
        assert.notInclude(text, "scheduler")
        // A line that names m.assert, with a message that isn't a deadlock, is still the assertion's.
        const asserted = { kind: "assert", message: "ok", line: 7 } as unknown as TraceEvent
        assert.strictEqual(failureOriginOf(asserted, undefined, deadlocksBesideAssert), "assert")
      })
    )

    it("puts a failure down to m.assert or m.exploreAsync only when the model calls it", () => {
      const event = { kind: "assert", message: "Ledger out of balance", line: 0 } as unknown as TraceEvent
      const plain = "export default function plain(m: CheckAPI) {\n  m.spawn('a', () => {})\n}\n"
      assert.strictEqual(failureOriginOf(event, undefined, plain), "invariant")
      assert.deepStrictEqual([...activeClauses(event, "invariant")].sort(), ["handle", "prune"])
      assert.match(
        explainEvent(event, { findAll: false, strategy: "bfs", origin: "invariant" }),
        /^An invariant check failed: Ledger out of balance\. /
      )
      assert.strictEqual(failureOriginOf(event, undefined, `${plain}m.assert(true, 'x')`), "assert")
      assert.strictEqual(failureOriginOf(event, undefined, `${plain}m.exploreAsync(f, c)`), "check")
    })
  })

  describe("a path m.assume() pruned", () => {
    it.effect("is a pruned trace, never a passing one, with or without logged steps", () =>
      Effect.gen(function* () {
        const run = yield* checkSource(prunes)
        const exploration = initialExploration(run)
        assert.strictEqual(exploration.spine?.terminal.kind, "pruned")
        assert.isAbove(exploration.spine?.trace.length ?? 0, 0)
        const outcome = traceOutcomeOf(exploration, run.result)
        assert.strictEqual(outcome, "pruned")
        assert.strictEqual(traceLabel[outcome], "PRUNED TRACE")
        const s = yield* openWith(run, swimlane)
        s.expect(byId("swim-bar-label"))
          .toHaveText("PRUNED TRACE")
          .expect(byId("swim-verified"))
          .toBeAbsent()
          .expect(Locator.text("✓ VERIFIED"))
          .toBeAbsent()
          .expect(Locator.text("✓ PASSED"))
          .toBeAbsent()

        const empty = yield* checkSource(prunesAtOnce)
        const opening = initialExploration(empty)
        assert.strictEqual(opening.spine?.terminal.kind, "pruned")
        assert.strictEqual(opening.spine?.trace.length, 0)
        const prunedOutcome = traceOutcomeOf(opening, empty.result)
        assert.strictEqual(prunedOutcome, "pruned")
        const message = emptyTraceMessage(null, empty.result, prunedOutcome)
        assert.strictEqual(message, "This path was pruned by m.assume() before logging any steps.")
        const page = yield* openWith(empty, swimlane)
        page
          .expect(byId("swim-bar-label"))
          .toHaveText("PRUNED TRACE")
          .expect(Locator.className("empty-msg"))
          .toHaveText(message)
          .expect(byId("swim-verified"))
          .toBeAbsent()
      })
    )
  })

  describe("a daemon at the end of a passing path", () => {
    it.effect("keeps the status the guest recorded: Outbox Relay's actors are never guessed idle or done", () =>
      Effect.gen(function* () {
        const source = bundledSource("outbox-relay", "fixed")
        const run = yield* checkSource(source)
        assert.strictEqual(run.result.status, "PASS")
        const checker = yield* CheckerClient
        const first = yield* checker.inspectPath(source, run.result.firstPassBranchPath ?? [], {
          maxDepth: run.options.maxDepth,
        })
        const statuses = ["running", "yielded", "waiting", "done"]
        for (const spine of [first, run.spine!]) {
          assert.strictEqual(spine.terminal.kind, "pass")
          const last = spine.trace.length - 1
          const event = spine.trace[last]!
          const shown = liveFramesAt(spine.trace, last)
          const recorded = event.frames ?? []
          assert.strictEqual(shown.length, recorded.length)
          // Every frame exactly as recorded, a scheduler pick's actor included.
          shown.forEach((frame, i) => {
            assert.include(statuses, frame.status)
            assert.strictEqual(frame.status, recorded[i]!.status, `${frame.actor}`)
          })
        }
        // One delivery, one consumer charges it, and the other stays parked in m.waitUntil.
        const parkedIds = liveFramesAt(first.trace, first.trace.length - 1).filter((f) => f.status === "waiting")
        assert.isAbove(parkedIds.length, 0)
      })
    )

    for (const [name, model] of [
      ["{ daemon: true }", parked],
      ["{ daemon } shorthand", parkedShorthand],
    ] as const) {
      it.effect(`never shows a daemon parked for good done, in the stack card or the editor pin: ${name}`, () =>
        Effect.gen(function* () {
          const run = yield* checkSource(model)
          assert.strictEqual(run.result.status, "PASS")
          // Every passing path: whichever actor ran first, the daemon is never done.
          const checker = yield* CheckerClient
          const leaves = run.nodes.filter((node) => node.kind === "pass")
          assert.isAbove(leaves.length, 0)
          for (const leaf of leaves) {
            const spine = yield* checker.inspectPath(model, leaf.branchPath, { maxDepth: run.options.maxDepth })
            for (let step = 0; step < spine.trace.length; step++) {
              const frames = liveFramesAt(spine.trace, step)
              const daemon = frames.find((frame) => frame.actor === "parked")
              if (daemon !== undefined)
                assert.notStrictEqual(daemon.status, "done", `path ${leaf.branchPath.join(",")}`)
              // The editor's pins are drawn from the same frames: the daemon's pin is never done either.
              const pin = pinRows(frames, ["main", "parked"])
                .flatMap((row) => row.frames)
                .find((f) => f.actor === "parked")
              if (pin !== undefined) assert.notInclude(pinTitle(pin), "· done ·")
            }
          }
          const { firstFixed } = yield* BundledRuns
          const s = yield* openWith(firstFixed, { tab: "tree" })
          s.childEmit(EditorPane, EditorPaneEvents.ToggledLive({ live: false }))
            .childEmit(EditorPane, EditorPaneEvents.Edited({ source: model }))
            .childEmit(EditorPane, EditorPaneEvents.RequestedRun())
            .expectExact(RunCheck.make({ source: model, options: defaultSearchOptions }))
            .resolve(RunCheck, AppMessage.SucceededRunCheck({ source: model, run }))
            .expect(Locator.inside(byId("insp-stacks"), Locator.attr("data-actor", "parked")))
            .toHaveAttribute("data-status", /^(running|yielded|waiting)$/)
        })
      )
    }
  })

  describe("a deadlock-worded failure", () => {
    it.effect("is the scheduler's at m.join(), m.assert's on its own line, and neither's when both share one", () =>
      Effect.gen(function* () {
        const originOf = (run: StudioRun, source: string) => {
          const trace = run.result.counterexamples[0]!.trace
          const failure = trace[trace.length - 1]
          return { failure, origin: failureOriginOf(failure, trace[trace.length - 2], source) }
        }
        // A standalone m.join() that can't finish: the scheduler's deadlock.
        const joined = originOf(yield* checkSource(deadlocks), deadlocks)
        assert.strictEqual(joined.origin, "deadlock")
        // A standalone m.assert(false, "Deadlock: ...") with a daemon parked: the assertion's.
        const asserted = originOf(yield* checkSource(mimicsDeadlock), mimicsDeadlock)
        assert.strictEqual(asserted.origin, "assert")
        // m.join(); m.assert(false, "Deadlock: ...") on one line, a daemon parked: never blamed on the scheduler.
        const run = yield* checkSource(joinThenAssert)
        assert.strictEqual(run.result.status, "COUNTEREXAMPLE")
        const both = originOf(run, joinThenAssert)
        assert.strictEqual(both.failure?.kind, "assert")
        assert.isTrue(isSchedulerDeadlock(both.failure))
        const line = both.failure?.kind === "assert" ? (both.failure.line ?? 0) : 0
        assert.include(joinThenAssert.split("\n")[line - 1] ?? "", "m.join(); m.assert(false")
        assert.strictEqual(both.origin, "ambiguous")
        assert.deepStrictEqual([...activeClauses(both.failure, both.origin)].sort(), ["handle", "prune"])
        const text = explainEvent(both.failure, {
          findAll: false,
          strategy: "bfs",
          origin: both.origin,
          firstFailure: true,
        })
        assert.match(text, new RegExp(`^This branch failed on line ${line}: Deadlock: join\\(\\) can't finish`))
        assert.include(text, "Then Search.prune aborted this branch")
        assert.notInclude(text, DEADLOCK_EXPLAINED)
        assert.notInclude(text, "m.assert failed")
      })
    )
  })

  describe("a failure on a line with an m.exploreAsync check and an m.assert", () => {
    it.effect("is blamed on neither: the dialog's FAILURE step, lighting the handler and prune alone", () =>
      Effect.gen(function* () {
        const run = yield* checkSource(checkBesideAssert)
        assert.strictEqual(run.result.status, "COUNTEREXAMPLE")
        const trace = run.result.counterexamples[0]!.trace
        const failure = trace[trace.length - 1]
        assert.strictEqual(failure?.kind, "assert")
        const line = failure?.kind === "assert" ? (failure.line ?? 0) : 0
        const message = failure?.kind === "assert" ? failure.message : ""
        assert.strictEqual(message, "async check failed")
        assert.include(checkBesideAssert.split("\n")[line - 1] ?? "", "m.exploreAsync(async () => 1")
        assert.include(checkBesideAssert.split("\n")[line - 1] ?? "", 'm.assert(true, "later")')
        const origin = failureOriginOf(failure, trace[trace.length - 2], checkBesideAssert)
        assert.strictEqual(origin, "ambiguous")
        assert.deepStrictEqual([...activeClauses(failure, origin)].sort(), ["handle", "prune"])
        assert.strictEqual(stepKindOf(failure!, origin), "FAILURE")
        const text = explainEvent(failure, { findAll: false, strategy: "bfs", origin, firstFailure: true })
        assert.isTrue(text.startsWith(`This branch failed on line ${line}: async check failed.`), text)
        assert.notInclude(text, "m.assert failed")
        assert.notInclude(text, "m.exploreAsync check returned")
        assert.strictEqual(verdictOf(run.result, null, checkBesideAssert).subtitle, "BRANCH FAILED")
        // In the page: the dialog names a FAILURE step and lights only the handler and prune.
        const { firstBuggy } = yield* BundledRuns
        const swim = yield* openWith(firstBuggy, swimlane)
        swim
          .childEmit(EditorPane, EditorPaneEvents.ToggledLive({ live: false }))
          .childEmit(EditorPane, EditorPaneEvents.Edited({ source: checkBesideAssert }))
          .childEmit(EditorPane, EditorPaneEvents.RequestedRun())
          .expectExact(RunCheck.make({ source: checkBesideAssert, options: defaultSearchOptions }))
          .resolve(RunCheck, AppMessage.SucceededRunCheck({ source: checkBesideAssert, run }))
          .expect(Locator.inside(Locator.className("is-assert"), Locator.className("pill-red")))
          .toHaveText("✗ BRANCH FAILED")
          .click(Locator.className("is-assert"))
          .click(byId("vm-peek-btn"))
          .expectMount(RevealLitLine())
          .expect(byId("vm-peek-step"))
          .toHaveText(`EVENT ${trace.length} / ${trace.length} · FAILURE`)
          .expect(Locator.attr("data-clause", "handle"))
          .toHaveAttribute("class", "peek-line is-active")
          // Both of prune's lines light, and nothing else beyond the handler's.
          .expect(Locator.attr("data-clause", "prune"))
          .toHaveCount(2)
          .expect(Locator.and(Locator.attr("data-clause", "prune"), Locator.className("is-active")))
          .toHaveCount(2)
          .expect(Locator.and(Locator.className("peek-line"), Locator.className("is-active")))
          .toHaveCount(3)
          .expect(Locator.attr("data-clause", "assert"))
          .toHaveAttribute("class", "peek-line")
          .expect(Locator.attr("data-clause", "async"))
          .toHaveAttribute("class", "peek-line")
          .expect(byId("vm-peek-explain"))
          .toHaveText(new RegExp(`^This branch failed on line ${line}: async check failed\\.`))
      })
    )
  })

  describe("a passing path in a search that reached its budget", () => {
    it.effect("reads BUDGET REACHED over a PASSING TRACE, never claiming every path was explored", () =>
      Effect.gen(function* () {
        const run = yield* checkSource(bothOptionsPass, { ...defaultSearchOptions, maxBranches: 1 })
        assert.strictEqual(run.result.status, "TRUNCATED")
        assert.strictEqual(verdictOf(run.result, null).badge, "BUDGET REACHED")
        const exploration = initialExploration(run)
        assert.strictEqual(exploration.spine?.terminal.kind, "pass")
        const outcome = traceOutcomeOf(exploration, run.result)
        assert.strictEqual(outcome, "pass")
        assert.strictEqual(traceLabel[outcome], "PASSING TRACE")
        const s = yield* openWith(run, swimlane)
        s.expect(Locator.text("BUDGET REACHED"))
          .toExist()
          .expect(byId("swim-bar-label"))
          .toHaveText("PASSING TRACE")
          .expect(Locator.text("BOUNDED TRACE"))
          .toHaveCount(0)
          .expect(Locator.text("✓ VERIFIED"))
          .toHaveCount(0)
          .expect(Locator.text("explored paths"))
          .toHaveCount(0)
        if ((exploration.spine?.trace.length ?? 0) > 0) {
          s.expect(byId("swim-verified"))
            .toExist()
            .expect(Locator.inside(byId("swim-verified"), Locator.text("✓ PATH PASSED")))
            .toExist()
            .expect(
              Locator.inside(byId("swim-verified"), Locator.text("Other branches remain unexplored within budget"))
            )
            .toExist()
        }
      })
    )
  })

  describe("a model that watches state without logging a step", () => {
    it.effect("shows the state it ended with as the final watched state", () =>
      Effect.gen(function* () {
        const run = yield* checkSource(watchesOnly)
        assert.strictEqual(run.result.status, "PASS")
        const exploration = initialExploration(run)
        assert.strictEqual(exploration.spine?.trace.length ?? 0, 0)
        assert.isNotNull(exploration.spine?.terminal.snapshot ?? null)
        const s = yield* openWith(run, swimlane)
        s.expect(Locator.text("FINAL WATCHED STATE"))
          .toExist()
          .expect(Locator.text("No watched state captured yet."))
          .toHaveCount(0)
          .expect(Locator.inside(byId("inspector"), Locator.className("insp-fields")))
          .toHaveText(/count\s*1/)
          .expect(Locator.inside(byId("inspector"), Locator.attr("data-change", "changed")))
          .toHaveCount(0)
      })
    )
  })

  describe("a run whose every path m.assume() pruned", () => {
    it.effect("reads ALL PRUNED with its pruned count, never VERIFIED", () =>
      Effect.gen(function* () {
        const run = yield* checkSource(allPruned)
        assert.strictEqual(run.result.status, "PASS")
        assert.strictEqual(run.result.metrics.completed, 0)
        const verdict = verdictOf(run.result, null)
        assert.deepStrictEqual(
          { tone: verdict.tone, badge: verdict.badge, subtitle: verdict.subtitle, headline: verdict.headline },
          {
            tone: "warn",
            badge: "ALL PRUNED",
            subtitle: "NO COMPLETED PATHS",
            headline: "No paths satisfied the assumptions.",
          }
        )
        const { assumptionsPruned, branches } = run.result.metrics
        assert.isAbove(assumptionsPruned, 0)
        assert.match(
          statsOf(run.result)!,
          new RegExp(
            `^${branches} ${branches === 1 ? "branch" : "branches"} · ${assumptionsPruned} pruned · [\\d.]+ ms$`
          )
        )
        assert.notInclude(statsOf(run.result)!, "passed")
        const s = yield* openWith(run)
        s.expect(byId("status"))
          .toHaveAttribute("data-status", "warn")
          .expect(byId("status"))
          .toHaveText(/^ALL PRUNED/)
          .expect(byId("status-msg"))
          .toHaveText("No paths satisfied the assumptions.")
          .expect(Locator.text("VERIFIED · 0 BUGS"))
          .toBeAbsent()
          .expect(Locator.text("EVERY PATH CHECKED"))
          .toBeAbsent()
      })
    )
  })

  describe("a model's own assertion that mentions a deadlock", () => {
    it.effect("is that m.assert's failure, never the scheduler's deadlock", () =>
      Effect.gen(function* () {
        const run = yield* checkSource(saysDeadlock)
        assert.strictEqual(run.result.status, "COUNTEREXAMPLE")
        const trace = run.result.counterexamples[0]!.trace
        const failure = trace[trace.length - 1]
        assert.strictEqual(failure?.kind === "assert" ? failure.message : "", "Deadlock detected")
        assert.isFalse(isSchedulerDeadlock(failure))
        const origin = failureOriginOf(failure, trace[trace.length - 2], saysDeadlock)
        assert.strictEqual(origin, "assert")
        assert.deepStrictEqual([...activeClauses(failure, origin)].sort(), ["assert", "handle", "prune"])
        const text = explainEvent(failure, {
          findAll: false,
          strategy: "bfs",
          origin,
          firstFailure: true,
          source: saysDeadlock,
        })
        assert.match(text, /^m\.assert failed: Deadlock detected\./)
        assert.notInclude(text, DEADLOCK_EXPLAINED)
        // The scheduler's own wording without a blocked actor is not a deadlock either.
        const worded = {
          kind: "assert",
          message: "Deadlock: join() can't finish; blocked in waitUntil(...) forever: x",
          frames: [],
        } as unknown as TraceEvent
        assert.isFalse(isSchedulerDeadlock(worded))
      })
    )

    it.effect("is that m.assert's failure even worded like the scheduler's, with a daemon parked", () =>
      Effect.gen(function* () {
        const run = yield* checkSource(mimicsDeadlock)
        assert.strictEqual(run.result.status, "COUNTEREXAMPLE")
        const trace = run.result.counterexamples[0]!.trace
        const failure = trace[trace.length - 1]
        assert.strictEqual(failure?.kind, "assert")
        // Every sign of the scheduler's deadlock but the line: its words, and an actor blocked in m.waitUntil.
        assert.isTrue(isSchedulerDeadlock(failure))
        const line = failure?.kind === "assert" ? (failure.line ?? 0) : 0
        assert.include(mimicsDeadlock.split("\n")[line - 1] ?? "", "m.assert(false")
        const origin = failureOriginOf(failure, trace[trace.length - 2], mimicsDeadlock)
        assert.strictEqual(origin, "assert")
        assert.deepStrictEqual([...activeClauses(failure, origin)].sort(), ["assert", "handle", "prune"])
        const text = explainEvent(failure, {
          findAll: false,
          strategy: "bfs",
          origin,
          firstFailure: true,
          source: mimicsDeadlock,
        })
        assert.match(text, /^m\.assert failed: Deadlock: join\(\) can't finish/)
        assert.notInclude(text, DEADLOCK_EXPLAINED)
        // The scheduler's own deadlock at a standalone `m.join()` is still its own.
        const real = yield* checkSource(deadlocks)
        const realTrace = real.result.counterexamples[0]!.trace
        assert.strictEqual(
          failureOriginOf(realTrace[realTrace.length - 1], realTrace[realTrace.length - 2], deadlocks),
          "deadlock"
        )
      })
    )
  })

  describe("the VM Peek dialog's account of the search", () => {
    it.effect("never says a fork's other option ran when the search stopped on the first", () =>
      Effect.gen(function* () {
        const run = yield* checkSource(firstOptionFails)
        assert.strictEqual(run.result.status, "COUNTEREXAMPLE")
        const trace = run.result.counterexamples[0]!.trace
        const fork = trace.find((event) => event.kind === "choice")
        assert.strictEqual(fork?.kind === "choice" ? fork.index : -1, 0)
        const text = explainEvent(fork, {
          findAll: false,
          strategy: "bfs",
          origin: "assert",
          branches: run.result.metrics.branches,
          status: run.result.status,
          source: firstOptionFails,
        })
        assert.match(text, /^m\.choose\("pick"\) called Search\.branch; this branch resumed k\(0\) with /)
        assert.include(
          text,
          "The other option only runs on a separate copy-on-write branch if the search has not already stopped on a " +
            "counterexample."
        )
        assert.notInclude(text, "k(1)")
        assert.notMatch(text, /other option (resumes|ran)/)
        assert.notInclude(text, "world of its own")
      })
    )

    it.effect("never says sibling branches searched on when a Find All run had none", () =>
      Effect.gen(function* () {
        const run = yield* checkSource(failsAtOnce, findAllOptions)
        assert.strictEqual(run.result.status, "COUNTEREXAMPLE")
        assert.isAtMost(run.result.metrics.branches, 1)
        assert.strictEqual(run.result.metrics.scheduleForks + run.result.metrics.choiceForks, 0)
        const trace = run.result.counterexamples[0]!.trace
        const failure = trace[trace.length - 1]
        const text = explainEvent(failure, {
          findAll: true,
          strategy: "bfs",
          origin: "assert",
          branches: run.result.metrics.branches,
          status: run.result.status,
        })
        assert.include(text, "Then Search.prune aborted this branch, and no other branch was explored.")
        assert.notInclude(text, "kept searching")
        assert.notInclude(text, "were explored")
        const s = yield* openWith(run)
        s.click(byId("vm-peek-btn"))
          .expectMount(RevealLitLine())
          .expect(byId("vm-peek-explain"))
          .toHaveText(/and no other branch was explored\.$/)
      })
    )

    it.effect("never says no sibling existed when a fork had one the branch budget left unexplored", () =>
      Effect.gen(function* () {
        const run = yield* checkSource(eitherOptionFails, { ...findAllOptions, maxBranches: 1 })
        assert.isAtLeast(run.result.counterexamples.length, 1)
        // The failing path forked on a two-option choice, but one branch of budget explores only one of them.
        const trace = run.result.counterexamples[0]!.trace
        const fork = trace.find((event) => event.kind === "choice")
        assert.strictEqual(fork?.kind === "choice" ? fork.optionsCount : 0, 2)
        assert.isAtMost(run.result.metrics.branches, 1)
        const failure = trace[trace.length - 1]
        const text = explainEvent(failure, {
          findAll: true,
          strategy: "bfs",
          origin: failureOriginOf(failure, trace[trace.length - 2], eitherOptionFails),
          branches: run.result.metrics.branches,
          status: run.result.status,
        })
        assert.include(text, "Then Search.prune aborted this branch, and no other branch was explored.")
        assert.notInclude(text, "existed")
        assert.notInclude(text, "were explored")
      })
    )
  })

  describe("the VM Peek dialog's name for a step", () => {
    it("calls a failure ASSERT only when m.assert raised it, DEADLOCK when the scheduler did, else FAILURE", () => {
      const failure = { kind: "assert", message: "x", line: 3 } as unknown as TraceEvent
      assert.strictEqual(stepKindOf(failure, "assert"), "ASSERT")
      assert.strictEqual(stepKindOf(failure, "deadlock"), "DEADLOCK")
      for (const origin of ["check", "ambiguous", "invariant"] as const) {
        assert.strictEqual(stepKindOf(failure, origin), "FAILURE")
      }
      const step = {
        kind: "schedule",
        actor: "a",
        actorId: 0,
        index: 0,
        readyActors: ["a", "b"],
      } as unknown as TraceEvent
      assert.strictEqual(stepKindOf(step, "deadlock"), "SCHEDULE")
    })
  })

  describe("the VM Peek dialog's name for a choice", () => {
    const firstChoice = (run: StudioRun) =>
      run.result.counterexamples[0]!.trace.find((event) => event.kind === "choice")
    const explainIn = (run: StudioRun, source: string) =>
      explainEvent(firstChoice(run), { findAll: false, strategy: "bfs", origin: "assert", source })

    it.effect('is m.choose for m.choose("flag", [true, false]), never m.maybe', () =>
      Effect.gen(function* () {
        const run = yield* checkSource(choosesBoolean)
        assert.strictEqual(run.result.status, "COUNTEREXAMPLE")
        const fork = firstChoice(run)
        assert.strictEqual(fork?.kind === "choice" ? fork.optionsCount : 0, 2)
        const text = explainIn(run, choosesBoolean)
        assert.isTrue(text.startsWith(`m.choose("flag") called Search.branch`), text)
        assert.notInclude(text, "m.maybe")
      })
    )

    it.effect('is m.maybe for m.maybe("A pauses for GC")', () =>
      Effect.gen(function* () {
        const run = yield* checkSource(maybePauses)
        assert.strictEqual(run.result.status, "COUNTEREXAMPLE")
        const text = explainIn(run, maybePauses)
        assert.isTrue(text.startsWith(`m.maybe("A pauses for GC") called Search.branch`), text)
        assert.notInclude(text, "m.choose")
      })
    )

    it.effect("names only the choice when its source line is unknown", () =>
      Effect.gen(function* () {
        const run = yield* checkSource(choosesBoolean)
        for (const source of ["", "// nothing here"]) {
          const text = explainIn(run, source)
          assert.isTrue(text.startsWith(`Choice "flag" called Search.branch`), text)
          assert.notInclude(text, "m.maybe")
          assert.notInclude(text, "m.choose")
        }
        // A line that calls both, or a choice with no line, names neither either.
        const both = `export default function both(m: CheckAPI) {\n  const a = m.maybe("x"); const b = m.choose("flag", [1, 2])\n}\n`
        const event = {
          kind: "choice",
          label: "flag",
          index: 0,
          value: "1",
          optionsCount: 2,
          line: 2,
        } as unknown as TraceEvent
        assert.match(
          explainEvent(event, { findAll: false, strategy: "bfs", origin: "assert", source: both }),
          /^Choice "flag" /
        )
        const unlocated = {
          kind: "choice",
          label: "flag",
          index: 0,
          value: "true",
          optionsCount: 2,
        } as unknown as TraceEvent
        assert.match(
          explainEvent(unlocated, { findAll: false, strategy: "bfs", origin: "assert", source: maybePauses }),
          /^Choice "flag" /
        )
        // Words in a comment or string never read as a call.
        const commented = `export default function c(m: CheckAPI) {\n  const f = m.choose("flag", [true, false]) // not m.maybe("flag")\n}\n`
        const located = {
          kind: "choice",
          label: "flag",
          index: 0,
          value: "true",
          optionsCount: 2,
          line: 2,
        } as unknown as TraceEvent
        assert.match(
          explainEvent(located, { findAll: false, strategy: "bfs", origin: "assert", source: commented }),
          /^m\.choose\("flag"\) /
        )
      })
    )

    it.effect("names only the choice when it is made inside a template literal's ${...} on an m.maybe line", () =>
      Effect.gen(function* () {
        const run = yield* checkSource(choosesInsideMaybe)
        assert.strictEqual(run.result.status, "COUNTEREXAMPLE")
        const fork = firstChoice(run)
        assert.strictEqual(fork?.kind === "choice" ? fork.label : "", "flag")
        assert.include(choosesInsideMaybe.split("\n")[(fork?.line ?? 0) - 1] ?? "", "m.maybe(`retry ${m.choose(")
        const text = explainIn(run, choosesInsideMaybe)
        assert.isTrue(text.startsWith(`Choice "flag" called Search.branch`), text)
        assert.notInclude(text, `m.maybe("flag")`)
        assert.notInclude(text, `m.choose("flag")`)
      })
    )

    it("reads a template literal's ${...} as code and its text as words, nested or spanning lines", () => {
      const callsAt = (code: string, line = 2) =>
        [...lineCallsOf(`export default function model(m: CheckAPI) {\n${code}\n}\n`, line, ["choose", "maybe"])].sort()
      assert.deepStrictEqual(callsAt('  m.maybe(`retry ${m.choose("flag", [true, false])}`)'), ["choose", "maybe"])
      // A template nested in an expression, its own expression code too.
      assert.deepStrictEqual(callsAt('  m.maybe(`a ${`b ${m.choose("flag", [1, 2])}`}`)'), ["choose", "maybe"])
      assert.deepStrictEqual(callsAt('  log(`a ${`b ${m.choose("flag", [1, 2])} m.maybe(x)`} m.maybe(y)`)'), ["choose"])
      // Braces, strings and comments inside an expression stay code: a "}" in a string closes nothing.
      assert.deepStrictEqual(callsAt('  log(`${ { k: "}" }.k /* } */ } m.maybe("x")`); m.choose("flag", [1, 2])'), [
        "choose",
      ])
      assert.deepStrictEqual(callsAt('  log(`${ { k: 1 }.k } ${m.maybe("x")}`)'), ["maybe"])
      // An escaped \${ is template text, not an expression.
      assert.deepStrictEqual(callsAt('  log(`\\${m.maybe("x")}`); m.choose("flag", [1, 2])'), ["choose"])
      // A template's words name no call; an expression spanning lines keeps its code on its own line.
      assert.deepStrictEqual(callsAt('  log(`m.maybe("flag") ${x}`); m.choose("flag", [1, 2])'), ["choose"])
      assert.deepStrictEqual(callsAt('  log(`a ${\n  m.choose("flag", [1, 2])\n} m.maybe(z)`)', 3), ["choose"])
      assert.deepStrictEqual(callsAt('  log(`a ${\n  m.choose("flag", [1, 2])\n} m.maybe(z)`); m.maybe("w")', 4), [
        "maybe",
      ])
    })
  })

  describe("the How forkcheck runs this dialog's opening", () => {
    it("says how edits re-check and how far the search goes", () => {
      const liveFirst = peekIntroOf(true, false)
      assert.include(liveFirst, "edits re-check live inside your browser tab.")
      assert.include(liveFirst, "until it finds a counterexample or finishes the search.")
      assert.notInclude(liveFirst, "every reachable path")
      const manualAll = peekIntroOf(false, true)
      assert.include(manualAll, "pressing Run Check re-runs edits inside your browser tab.")
      assert.notInclude(manualAll, "re-check live")
      assert.include(manualAll, "across every reachable path within budget.")
      assert.notInclude(manualAll, "until it finds a counterexample")
      for (const intro of [liveFirst, manualAll]) {
        assert.include(intro, "One handler wraps the model, pauses execution at each fork, and explores branches")
        assert.notInclude(intro, "resumes every option")
      }
    })

    it.effect("says so on the page, live checking on and then off", () =>
      Effect.gen(function* () {
        const { cacheBuggy } = yield* BundledRuns
        const s = yield* openWith(cacheBuggy, { model: cacheScenario.meta.id })
        s.click(byId("vm-peek-btn"))
          .expectMount(RevealLitLine())
          .expect(byId("vm-peek-intro"))
          .toHaveText(peekIntroOf(true, false))
          .childEmit(EditorPane, EditorPaneEvents.ToggledLive({ live: false }))
          .expect(byId("vm-peek-intro"))
          .toHaveText(peekIntroOf(false, false))
      })
    )

    it("says an async schedule was explored within the budget, not that every order ran", () => {
      const event = { kind: "async", schedule: [1, 0], value: '{"balance": 50}', index: 1 } as unknown as TraceEvent
      const text = explainEvent(event)
      assert.strictEqual(
        text,
        "check.exploreAsync explored promise microtask orders within the branch budget and forked on them: this branch " +
          'took schedule [1, 0], resolving to {"balance": 50}.'
      )
      assert.notInclude(text, "every microtask order")
      assert.notInclude(text, "every promise microtask order")
    })
  })

  describe("a fixed model's opening path", () => {
    it.effect("replays the race its fix survives: the passing path through the most faults", () =>
      Effect.gen(function* () {
        const { firstFixed } = yield* BundledRuns
        assert.strictEqual(firstFixed.result.status, "PASS")
        const chosen = mostExercisedPassOf(firstFixed.nodes)
        assert.isNotNull(chosen)
        const spine = firstFixed.spine!
        assert.deepStrictEqual(spine.terminal.branchPath, chosen)
        const faults = spine.spine.filter((fork) => fork.options[fork.chosenIndex]?.isTrue === true)
        assert.isAtLeast(faults.length, 2)
        // The same opening as the buggy model's counterexample: the scheduler runs writerA first.
        const opening = spine.trace[0]
        assert.strictEqual(opening?.kind === "schedule" ? opening.actor : null, "writerA")
        assert.strictEqual(chosen![0], 0)
        const final = finalStateOf(spine.terminal)!
        assert.include(final, "storageFence: 2")
        assert.include(final, "writes: [2]", final)
        // Both writers submit: B its token 2, then A its stale token 1, which storage refuses.
        const submits = spine.trace.flatMap((event) =>
          event.kind === "step" && event.event.endsWith("submits write") ? [`${event.event} ${event.detail ?? ""}`] : []
        )
        assert.strictEqual(submits.length, 2, submits.join(" | "))
        assert.match(submits[0]!, /^B submits write .*2/)
        assert.match(submits[1]!, /^A submits write .*1/)
        // A failing run still opens on its counterexample.
        const { firstBuggy } = yield* BundledRuns
        assert.deepStrictEqual(firstBuggy.spine!.terminal.branchPath, firstBuggy.result.counterexamples[0]!.branchPath)
      })
    )
  })

  describe("the bundled models as the editor shows them", () => {
    it.effect("wrap long comments and assertion messages and stay the same programs", () =>
      Effect.gen(function* () {
        for (const scenario of scenarios) {
          for (const variant of ["buggy", "fixed"] as const) {
            const shown = bundledSource(scenario.meta.id, variant)
            for (const line of shown.split("\n")) {
              if (line.trim().startsWith("// ")) assert.isAtMost(line.length, COMMENT_WRAP, line)
            }
            // Idempotent: the shown text is clean already.
            assert.strictEqual(cleanModelSource(shown), shown)
          }
          // The variants still differ in exactly the lines the fix changes, wrapped or not.
          const buggy = bundledSource(scenario.meta.id, "buggy")
          const fixed = bundledSource(scenario.meta.id, "fixed")
          assert.isAbove(changedLines(buggy, fixed).length, 0)
        }
        // The cache race's model is named for its title, on the same line, and checks the same as the catalog's.
        for (const variant of ["buggy", "fixed"] as const) {
          const shown = bundledSource(cacheScenario.meta.id, variant)
          assert.strictEqual(shown.split("\n")[0], "export default function cacheInvalidation(check: CheckAPI) {")
          assert.notInclude(shown, "cacheStampede")
          const renamed = yield* checkSource(shown)
          const catalog = yield* checkSource(variantOf(cacheScenario, variant).source)
          assert.strictEqual(renamed.result.status, catalog.result.status)
          assert.strictEqual(renamed.result.counterexamples[0]?.message, catalog.result.counterexamples[0]?.message)
          assert.deepStrictEqual(renamed.result.metrics.branches, catalog.result.metrics.branches)
        }
        // The cache race's fixed rejection step fits cleanly within TEMPLATE_WRAP.
        const cacheFixed = bundledSource(cacheScenario.meta.id, "fixed").split("\n")
        for (const line of cacheFixed)
          if (line.includes("check.step(")) assert.isAtMost(line.length, TEMPLATE_WRAP, line)
        // The hero's message line is split inside its template, never inside a `${...}`, and fails the same way.
        const hero = bundledSource(firstScenario.meta.id, "buggy")
        const lines = hero.split("\n")
        assert.isTrue(lines.every((line) => !line.includes("`Storage accepted") || line.length <= TEMPLATE_WRAP))
        assert.isTrue(
          lines.some((line) => /^\s+`Storage accepted stale token \$\{token\} after fence ` \+$/.test(line))
        )
        assert.isTrue(lines.some((line) => /^\s+`\$\{previousFence\}`,$/.test(line)))
        const wrapped = yield* checkSource(hero)
        const raw = variantOf(firstScenario, "buggy").source
        const original = yield* checkSource(raw)
        assert.strictEqual(wrapped.result.counterexamples[0]?.message, original.result.counterexamples[0]?.message)
        assert.strictEqual(wrapped.result.counterexamples[0]?.message, "Storage accepted stale token 1 after fence 2")
        assert.deepStrictEqual(wrapped.result.metrics.branches, original.result.metrics.branches)
        const fixed = yield* checkSource(bundledSource(firstScenario.meta.id, "fixed"))
        assert.strictEqual(fixed.result.status, "PASS")
        // The failing m.assert's line in the wrapped text is the one the trace records.
        const failure = wrapped.result.counterexamples[0]!
        assert.include(lines[failingLineOf(failure.trace, failure.message) - 1]!, "check.assert(")
      })
    )
  })

  describe("a failure's label in the swimlane and the timeline", () => {
    /**
     * The run's failure, and what its swimlane banner and timeline leaf must call it: the studio checks `source` as an
     * edit, so the swimlane reads the failure against the text it ran, and the tree draws the run's path as a timeline.
     */
    const labelled = (source: string, title: string, label: string, explain?: RegExp) =>
      Effect.gen(function* () {
        const run = yield* checkSource(source)
        assert.strictEqual(run.result.status, "COUNTEREXAMPLE")
        const trace = run.result.counterexamples[0]!.trace
        const failure = trace[trace.length - 1]
        const message = failure?.kind === "assert" ? failure.message : ""
        assert.isNotEmpty(message)
        // The label opens the announcement once: a message already opening with it is read as it is.
        const ariaLabel = message.startsWith(`${label}:`) ? message : `${label}: ${message}`
        assert.notInclude(ariaLabel, `${label}: ${label}:`)
        const { firstBuggy } = yield* BundledRuns
        const banner = Locator.className("is-assert")
        const swim = yield* openWith(firstBuggy, swimlane)
        swim
          .childEmit(EditorPane, EditorPaneEvents.ToggledLive({ live: false }))
          .childEmit(EditorPane, EditorPaneEvents.Edited({ source }))
          .childEmit(EditorPane, EditorPaneEvents.RequestedRun())
          .expectExact(RunCheck.make({ source, options: defaultSearchOptions }))
          .resolve(RunCheck, AppMessage.SucceededRunCheck({ source, run }))
          .expect(Locator.inside(banner, Locator.className("pill-red")))
          .toHaveText(`✗ ${title}`)
          .expect(banner)
          .toHaveAttribute("aria-label", ariaLabel)
        if (explain !== undefined) {
          // "How it works" explains the selected failure the same way.
          swim
            .click(banner)
            .click(byId("vm-peek-btn"))
            .expectMount(RevealLitLine())
            .expect(byId("vm-peek-explain"))
            .toHaveText(explain)
        }
        for (const other of ["ASSERTION FAILED", "DEADLOCK", "BRANCH FAILED"].filter((text) => text !== title)) {
          swim.expect(Locator.text(`✗ ${other}`)).toBeAbsent()
        }
        const exploration = initialExploration(run)
        assert.isNotNull(exploration.spine)
        const timeline = yield* HtmlScene.make(DecisionTreeView, {
          mode: "timeline",
          emptyMessage: null,
          source,
          exploration,
          actors: run.result.actors,
          failingKeys: [keyOfPath(run.result.counterexamples[0]!.branchPath)],
          heatmap: false,
          playhead: null,
          totalBranches: run.result.metrics.branches,
          stoppedAfter: null,
          probing: false,
          playing: false,
          canPlay: true,
        })
        timeline
          .expect(Locator.className("leaf-title"))
          .toHaveText(title)
          .expect(Locator.className("leaf-msg"))
          .toHaveAttribute("aria-label", ariaLabel)
        return run
      })

    it.effect("is DEADLOCK for the scheduler's deadlock at a standalone m.join()", () =>
      Effect.gen(function* () {
        yield* labelled(deadlocks, "DEADLOCK", "Deadlock")
        yield* labelled(spacedDeadlocks, "DEADLOCK", "Deadlock")
      })
    )

    it.effect("is DEADLOCK when a /* ... */ comment beside m.join() names m.assert, on one line or several", () =>
      Effect.gen(function* () {
        for (const source of [blockCommentedDeadlocks, multilineCommentedDeadlocks]) {
          const run = yield* labelled(source, "DEADLOCK", "Deadlock", /deadlock/)
          const trace = run.result.counterexamples[0]!.trace
          const failure = trace[trace.length - 1]
          assert.isTrue(isSchedulerDeadlock(failure))
          const message = failure?.kind === "assert" ? failure.message : ""
          // The scheduler's message already opens with "Deadlock:", announced once.
          assert.isTrue(message.startsWith("Deadlock: join()"), message)
          const origin = failureOriginOf(failure, trace[trace.length - 2], source)
          assert.strictEqual(origin, "deadlock")
          assert.isTrue(
            explainEvent(failure, { findAll: false, strategy: "bfs", origin, firstFailure: true }).startsWith(
              DEADLOCK_EXPLAINED
            )
          )
          assert.strictEqual(verdictOf(run.result, null, source).subtitle, "DEADLOCK")
        }
      })
    )

    it.effect("is ASSERTION FAILED for a standalone m.assert, however it is spaced or worded", () =>
      Effect.gen(function* () {
        yield* labelled(mimicsDeadlock, "ASSERTION FAILED", "Assertion failed")
        yield* labelled(spacedMimics, "ASSERTION FAILED", "Assertion failed")
        // A bundled model's assertion reads as it always has.
        const { firstBuggy } = yield* BundledRuns
        const trace = firstBuggy.result.counterexamples[0]!.trace
        const failure = trace[trace.length - 1]
        const s = yield* openWith(firstBuggy, swimlane)
        s.expect(Locator.inside(Locator.className("is-assert"), Locator.className("pill-red")))
          .toHaveText("✗ ASSERTION FAILED")
          .expect(Locator.className("is-assert"))
          .toHaveAttribute("aria-label", `Assertion failed: ${failure?.kind === "assert" ? failure.message : ""}`)
      })
    )

    it.effect("is BRANCH FAILED when m.join(); m.assert(...) share the failing line", () =>
      Effect.gen(function* () {
        yield* labelled(joinThenAssert, "BRANCH FAILED", "Branch failed")
      })
    )

    it.effect("is BRANCH FAILED when an m.exploreAsync check and an m.assert share the failing line", () =>
      Effect.gen(function* () {
        yield* labelled(
          checkBesideAssert,
          "BRANCH FAILED",
          "Branch failed",
          /^This branch failed on line 2: async check failed\./
        )
      })
    )
  })

  describe("a failure's call on its line", () => {
    it.effect("is found however the call is spaced: m.assert (...) is the assertion's, m.join () the scheduler's", () =>
      Effect.gen(function* () {
        const originOf = (run: StudioRun, source: string) => {
          const trace = run.result.counterexamples[0]!.trace
          return failureOriginOf(trace[trace.length - 1], trace[trace.length - 2], source)
        }
        const mimics = yield* checkSource(spacedMimics)
        const failure = mimics.result.counterexamples[0]!.trace.at(-1)
        // Every sign of the scheduler's deadlock but the spaced m.assert on its line.
        assert.isTrue(isSchedulerDeadlock(failure))
        const line = failure?.kind === "assert" ? (failure.line ?? 0) : 0
        assert.include(spacedMimics.split("\n")[line - 1] ?? "", "m.assert (false")
        assert.strictEqual(originOf(mimics, spacedMimics), "assert")
        assert.strictEqual(originOf(yield* checkSource(spacedDeadlocks), spacedDeadlocks), "deadlock")
      })
    )

    it("reads calls in a line's code, never its comment or a string's words", () => {
      const deadlock = (line: number) =>
        ({
          kind: "assert",
          message: `${DEADLOCK_PREFIX} d`,
          line,
          frames: [{ actor: "d", status: "waiting" }],
        }) as unknown as TraceEvent
      const originAt = (code: string, head = "export default function model(m: CheckAPI) {") =>
        failureOriginOf(deadlock(2), undefined, `${head}\n${code}\n}\n`)
      for (const code of [
        "  m.assert (false, 'x')",
        "  m . assert(false, 'x')",
        "  m?.assert(false, 'x')",
        "  m[\"assert\"](false, 'x')",
      ]) {
        assert.strictEqual(originAt(code), "assert", code)
      }
      for (const code of ["  m.join ()", "  m .join( )", "  m?.join()", "  m['join']()"]) {
        assert.strictEqual(originAt(code), "deadlock", code)
      }
      assert.strictEqual(originAt("  m.join (); m.assert (false, 'x')"), "ambiguous")
      // A trailing comment, or a message's words, names no call.
      assert.strictEqual(originAt("  m.join() // then m.assert(ok, 'x')"), "deadlock")
      assert.strictEqual(originAt("  m.assert(false, 'm.join() never returned') // m.join()"), "assert")
      assert.strictEqual(originAt("  m.join(); log('m.assert(x)')"), "deadlock")
      // A block comment names no call, on its line or spanning several; a comment marker in a string opens none.
      assert.strictEqual(originAt("  m.join() /* m.assert(false) */"), "deadlock")
      assert.strictEqual(originAt("  m.join() /* m.assert(false)"), "deadlock")
      assert.strictEqual(originAt("  /* m.assert(false) */ m.join()"), "deadlock")
      assert.strictEqual(
        failureOriginOf(
          deadlock(3),
          undefined,
          "export default function model(m: CheckAPI) {\n  /*\n  m.join() m.assert(false)\n  */\n}\n"
        ),
        "deadlock"
      )
      assert.strictEqual(
        failureOriginOf(
          deadlock(3),
          undefined,
          "export default function model(m: CheckAPI) {\n  m.join() /* begins\n  m.assert(false) */ m.join()\n}\n"
        ),
        "deadlock"
      )
      assert.strictEqual(originAt("  m.join(); log('/* not a comment'); m.assert(false, 'x')"), "ambiguous")
      assert.strictEqual(originAt("  m.join(); log(\"*/\"); m.assert(false, 'x')"), "ambiguous")
      assert.strictEqual(originAt("  m.join(); log(`// in a template`); m.assert(false, 'x')"), "ambiguous")
      assert.strictEqual(
        failureOriginOf(
          deadlock(3),
          undefined,
          "export default function model(m: CheckAPI) {\n  log(`spans /*\n  lines`); m.join(); m.assert(false, 'x')\n}\n"
        ),
        "ambiguous"
      )
      // The model's own name for its CheckAPI parameter.
      assert.strictEqual(
        originAt("  api.assert (false, 'x')", "export default function model(api: CheckAPI) {"),
        "assert"
      )
      assert.strictEqual(originAt("  api.join ()", "export default function model(api: CheckAPI) {"), "deadlock")
      // A call on some other object is not the model's.
      assert.strictEqual(originAt("  m.join(); console.assert(false, 'x')"), "deadlock")
      // A call inside a template literal's ${...} is code; a template's words are not.
      assert.strictEqual(originAt("  m.join(); log(`${m.assert(false, 'x')}`)"), "ambiguous")
      assert.strictEqual(originAt("  m.join(); log(`m.assert(false, 'x') ${y}`)"), "deadlock")
    })

    it("blames a line's one failing call, and none of them when the line holds more than one", () => {
      const failed = (line: number, message = "x", waiting = false) =>
        ({
          kind: "assert",
          message: waiting ? `${DEADLOCK_PREFIX} d` : message,
          line,
          frames: waiting ? [{ actor: "d", status: "waiting" }] : [],
        }) as unknown as TraceEvent
      const originAt = (code: string, waiting = false) =>
        failureOriginOf(
          failed(2, "x", waiting),
          undefined,
          `export default function model(m: CheckAPI) {\n${code}\n}\n`
        )
      const check = 'm.exploreAsync(async () => 1, () => "async check failed")'
      // One call that could fail: that call's.
      assert.strictEqual(originAt("  m.assert(false, 'x')"), "assert")
      assert.strictEqual(originAt(`  ${check}`), "check")
      assert.strictEqual(originAt("  m.join()", true), "deadlock")
      assert.strictEqual(originAt("  m.step('nothing that fails')", true), "deadlock")
      assert.strictEqual(originAt("  m.assert(false, 'x')", true), "assert")
      // An m.assert and an m.exploreAsync check on one line: neither, deadlock-worded or not, either way round.
      assert.strictEqual(originAt(`  ${check}; m.assert(true, "later")`), "ambiguous")
      assert.strictEqual(originAt(`  m.assert(true, "first"); ${check}`), "ambiguous")
      assert.strictEqual(originAt(`  ${check}; m.assert(true, "later")`, true), "ambiguous")
      assert.strictEqual(originAt(`  m.join(); ${check}; m.assert(true, "later")`, true), "ambiguous")
      // The scheduler's deadlock beside an m.assert at m.join(), or beside an m.exploreAsync check: neither.
      assert.strictEqual(originAt("  m.join(); m.assert(true, 'ok')", true), "ambiguous")
      assert.strictEqual(originAt(`  m.join(); ${check}`, true), "ambiguous")
      assert.strictEqual(originAt(`  ${check}`, true), "ambiguous")
      // m.join() beside an m.assert, with no deadlock: the assertion's.
      assert.strictEqual(originAt("  m.join(); m.assert(false, 'x')"), "assert")
    })
  })

  describe("the studio's premise", () => {
    it("never claims every interleaving: a bounded search explores some of them", () => {
      assert.strictEqual(PREMISE, "Explores schedules of mutable TypeScript to catch race conditions.")
      assert.strictEqual(MOBILE_TAGLINE, "Explores schedules of mutable TypeScript actors.")
      for (const line of [PREMISE, MOBILE_TAGLINE]) assert.notMatch(line, /\bevery\b/)
      // One brand on arrival: the taglines name the language, not a second product beside "forkcheck".
      for (const line of [PREMISE, MOBILE_TAGLINE]) {
        assert.notInclude(line, "ForkScript")
        assert.include(line, "TypeScript")
      }
    })

    it.effect("never claims every interleaving or every failing path while checking or under Find All", () =>
      Effect.gen(function* () {
        const checking = verdictOf(null, null)
        assert.strictEqual(checking.subtitle, "CHECKING THE MODEL")
        assert.strictEqual(checking.headline, "Checking the model…")
        assert.strictEqual(emptyTraceMessage(null, null, "pass"), "Checking the model…")
        const { cacheBuggy, firstBuggy } = yield* BundledRuns
        // The bundled races fail on the model's own assertion.
        assert.strictEqual(verdictOf(firstBuggy.result, null, firstBuggy.source).subtitle, "ASSERTION FAILED")
        assert.strictEqual(verdictOf(cacheBuggy.result, null, cacheBuggy.source).subtitle, "ASSERTION FAILED")
        const s = yield* openWith(firstBuggy)
        s.expect(byId("find-all")).toHaveAttribute("title", "Search within budget for additional failing paths")
      })
    )
  })
})
