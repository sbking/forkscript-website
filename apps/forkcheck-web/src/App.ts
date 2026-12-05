import { Command, Component, Head, Mount, Router, Subscription, UiSchema, UiStruct } from "@effect/ui"
import { Tabs } from "@effect/ui-kit"
import { Html, HtmlHead, HtmlKeyboard, HtmlSubscription } from "@effect/ui/html"
import { ExpansionNode, ProbeResult, SpineData } from "@forkscript-website/forkcheck-core"
import { Rhythm } from "@forkscript-website/forkscript-runtime"
import { Cause, Effect, Option, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"

/**
 * The forkcheck studio: edit a concurrency model, check its interleavings and faults on the ForkScript VM, and read
 * the result as a verdict, a swimlane, a decision tree, and a state inspector.
 *
 * The route's search holds the scenario, variant, tab and tree mode, so a link or a reload shows the same studio. The
 * bundled model's check is the `InitialCheck` query, which the server renders; an edited model is checked by
 * `RunCheck`, which a newer run interrupts. Expanding, inspecting and probing the tree are Commands too, and their
 * results grow the run's `Exploration` in the Model.
 *
 * The editor and the decision tree are components of their own: the editor owns its caret, and the tree owns its
 * camera and viewport, so typing, caret moves, panning and zooming re-render only them. The tree is kept alive
 * across tab switches, so its camera survives them.
 *
 * One selected trace event drives every view in lockstep: the swimlane's selected row, the editor's line mark and
 * live stack pins, the tree's playhead, the inspector's watched state and actor stacks, and the "How it works"
 * dialog's lit handler clauses. The playback bar steps it, scrubs it, or plays it on a `Stream.tick` Subscription that runs only
 * while `playing` is set, and stops at the trace's last event; ←/→ step it on either result tab, and inside the VM
 * Peek dialog. Anything that replaces the trace, or a step the user takes by hand, pauses playback.
 *
 * On a narrow screen the panes stack in the order a first visit reads them: the scenario, the verdict, then one of
 * the trace, the code or the tree, which `mobileView` picks. A wide screen shows the editor beside the result.
 *
 * Every tree slice (a replayed path, an expansion, a probe) carries the shown run's fingerprint and a request id the
 * studio issues in order. Its result applies only while that run is still shown and it is still the latest request of
 * its kind, so a slow answer can't land on a newer model, and only the latest request clears its busy flag.
 */
import { DecisionTreeView } from "#components/DecisionTreeView"
import { DiffNote, EditorPane, noReveal, RevealRequest } from "#components/EditorPane"
import { ExplainOverlay, ExplainPopover } from "#components/Explain"
import { ForkcheckWebMcp, type WebMcpState, WebMcpIntent, webMcpStateOf } from "#components/forkcheck-webmcp"
import { LeafInspector, replayShowsNode } from "#components/LeafInspector"
import {
  DEFAULT_SPLIT_PX,
  DEFAULT_SPLIT_RATIO,
  maxSplit,
  ResizeSplitter,
  SPLIT_MIN_PX,
  snapSplit,
  splitPx,
  type SplitterGesture,
  TrackSplitter,
} from "#components/ResizeSplitter"
import { AttachRhythmOverlay, RhythmBadge } from "#components/RhythmOverlay"
import { SwimlaneView } from "#components/SwimlaneView"
import { type BrowserPreferences, TopBar, TopBarTip, type WarmOutcome } from "#components/TopBar"
import { CHECKING_MESSAGE, VerdictHeader } from "#components/VerdictHeader"
import { VmPeekModal } from "#components/VmPeekModal"
import { EXPLAIN_VERDICT } from "#domain/ExplainContent"
import {
  activeFailureOf,
  activePathOf,
  activeTraceOf,
  activeTraceWithSourceOf,
  applyProbe,
  applySpine,
  bundledSource,
  changedLines,
  type CheckFailed,
  childrenOf,
  counterpartOf,
  defaultScenario,
  defaultSearchOptions,
  emptyExploration,
  Exploration,
  explorationFor,
  fingerprintOf,
  initialExploration,
  isCollapsedNode,
  isFirstSearchFailureOf,
  isLeafKind,
  isOpeningTree,
  keyOfPath,
  laneActorsOf,
  liveFramesAt,
  mergeNodes,
  MobileView,
  nextPlaybackSpeed,
  pathOfKey,
  PlaybackSpeed,
  playbackIntervalMs,
  RhythmGridMode,
  RunRecord,
  scenarioOf,
  scheduledActorAt,
  SearchOptions,
  sourceLineOfEvent,
  Strategy,
  StudioRun,
  Tab,
  ThemeMode,
  type TraceOutcome,
  traceOutcomeOf,
  TreeMode,
  Variant,
} from "#domain/StudioState"
import { playheadKeyOf } from "#domain/TreeLayout"
import { InitialCheck } from "#queries/InitialCheck"

import { AppRoute } from "./routes.ts"
import { CheckerClient } from "./services/CheckerClient.ts"
import { Clipboard } from "./services/Clipboard.ts"
import { Preferences } from "./services/Preferences.ts"

/** How many nodes one expansion fetches below a prefix. */
const EXPAND_NODES = 18
/** How many branches one probe searches below a prefix. */
const PROBE_BRANCHES = 400
/** How long typing must pause before a live check runs. */
const LIVE_CHECK_DELAY = "260 millis"
const COPY_NOTICE = "1100 millis"
/** A variant switch whose first changed line is at most this one shows the code from its first line. */
const REVEAL_FROM_TOP = 16
/** How long the clipboard's refusal stays in the notice line. */
const COPY_FAILED_DELAY = "2400 millis"

/** What every tree slice's reply carries: the run it was for, the request it answers, and the node it is about. */
const SliceReply = { fingerprint: Schema.String, requestId: Schema.Int, key: Schema.String }

/** Inline explain popovers owned by the studio shell (outside EditorPane and DecisionTreeView). */
export const AppExplainTopic = Schema.Literals(["verdict", "swimlane", "inspector"])
export type AppExplainTopic = typeof AppExplainTopic.Type

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  SelectedResultTab: { value: Schema.String },
  ClickedThemeToggle: {},
  ClickedToggleExplain: {},
  ClosedExplainOverlay: {},
  RequestedOpenExplain: { topic: AppExplainTopic },
  RequestedCloseExplain: { topic: AppExplainTopic },
  RequestedOpenTopBarTip: { tip: TopBarTip },
  RequestedCloseTopBarTip: { tip: TopBarTip },
  CompletedRestorePreferences: {
    theme: Schema.NullOr(ThemeMode),
    grid: Schema.NullOr(RhythmGridMode),
    apple: Schema.Boolean,
  },
  CompletedWarmVm: { kind: Schema.Literals(["worker", "inline"]) },
  FailedWarmVm: { message: Schema.String },
  // The editor's events.
  PickedEditorScenario: { model: Schema.String },
  PickedEditorVariant: { variant: Variant },
  RequestedEditorReset: {},
  EditedEditorSource: { source: Schema.String },
  RequestedEditorReveal: { line: Schema.Int },
  RequestedEditorRun: {},
  ToggledEditorLive: { live: Schema.Boolean },
  // The result pane's actions.
  ToggledFindAll: { findAll: Schema.Boolean },
  ClickedCompareVariant: {},
  PickedMobileView: { view: MobileView },
  PickedEditorStrategy: { strategy: Strategy },
  EnteredEditorMaxBranches: { value: Schema.String },
  EnteredEditorMaxDepth: { value: Schema.String },
  // Checks.
  PausedTyping: {},
  SucceededRunCheck: { source: Schema.String, run: StudioRun },
  FailedRunCheck: {
    source: Schema.String,
    fingerprint: Schema.String,
    message: Schema.String,
    line: Schema.NullOr(Schema.Int),
  },
  // The swimlane.
  PickedStep: { index: Schema.Int },
  ClickedPreviousStep: {},
  ClickedNextStep: {},
  PressedPreviousStepKey: {},
  PressedNextStepKey: {},
  // Playback.
  ClickedTogglePlay: {},
  ClickedSpeed: {},
  ScrubbedStep: { index: Schema.Int },
  TickedPlayback: {},
  // The VM Peek dialog.
  ClickedOpenVmPeek: {},
  RequestedCloseVmPeek: {},
  // The decision tree's events.
  PickedTreeNode: { key: Schema.String },
  ActivatedTreeNode: { key: Schema.String },
  PickedTreeMode: { mode: TreeMode },
  RequestedTreeProbe: {},
  RequestedTreeReset: {},
  PickedTimelineFork: { key: Schema.String },
  PickedTimelineBranch: { key: Schema.String },
  RequestedTimelineLeaf: { key: Schema.String },
  // The inspector.
  ClickedOpenInSwimlane: { key: Schema.String },
  ClickedSourceLine: { line: Schema.Int },
  ClickedToggleExpansion: { key: Schema.String },
  ClickedInspectorProbe: {},
  ClickedJumpToViolation: {},
  ClickedInspectorBranch: { key: Schema.String },
  // Tree slices, each answering the request `requestId` for the run `fingerprint`.
  SucceededInspectPath: { ...SliceReply, spine: SpineData },
  FailedInspectPath: { ...SliceReply, message: Schema.String },
  // `replayError`: the subtree came back but the path into it didn't, and why.
  SucceededExpandPrefix: {
    ...SliceReply,
    nodes: Schema.Array(ExpansionNode),
    spine: Schema.NullOr(SpineData),
    replayError: Schema.optionalKey(Schema.String),
  },
  FailedExpandPrefix: { ...SliceReply, message: Schema.String },
  SucceededProbePrefix: { ...SliceReply, result: ProbeResult },
  FailedProbePrefix: { ...SliceReply, message: Schema.String },
  // The verdict's replay, the splitter and the rhythm overlay.
  ClickedCopyReplay: { decisions: Schema.String },
  SucceededCopyReplay: {},
  FailedCopyReplay: { message: Schema.String },
  ExpiredCopyNotice: {},
  MeasuredWorkbench: { width: Schema.Finite },
  DraggedSplitter: { x: Schema.Finite, width: Schema.Finite },
  NudgedSplitter: { columns: Schema.Int },
  AuditedRhythm: { summary: Schema.NullOr(Rhythm.RhythmAuditSummary) },
})
export type AppMessage = typeof AppMessage.Type

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/** Checks the editor's model. A newer check interrupts this one, and the check worker stops computing it. */
export class RunCheck extends Command.Service<RunCheck>()("forkcheck/RunCheck", {
  args: { source: Schema.String, options: SearchOptions },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const checker = yield* CheckerClient
      return ({ options, source }) =>
        checker.checkSource(source, options).pipe(
          Effect.match({
            onSuccess: (run) => AppMessage.SucceededRunCheck({ source, run }),
            onFailure: (failure) =>
              AppMessage.FailedRunCheck({
                source,
                fingerprint: fingerprintOf(source, options),
                message: failure.message,
                line: failure.line,
              }),
          })
        )
    })
  )
}

/**
 * What every tree slice runs with: the shown run's fingerprint and the source that run checked (both from the
 * `StudioRun`, so they always belong together), the studio's request id, the node, and that run's depth budget.
 */
const SliceArgs = {
  fingerprint: Schema.String,
  requestId: Schema.Int,
  key: Schema.String,
  source: Schema.String,
  maxDepth: Schema.Int,
}

/** Replays one path of the tree with every fork's options, for the inspector, swimlane and timeline. */
export class InspectPath extends Command.Service<InspectPath>()("forkcheck/InspectPath", {
  args: { ...SliceArgs, branchPath: Schema.Array(Schema.Int) },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const checker = yield* CheckerClient
      return ({ branchPath, fingerprint, key, maxDepth, requestId, source }) =>
        checker.inspectPath(source, branchPath, { maxDepth }).pipe(
          Effect.match({
            onSuccess: (spine) => AppMessage.SucceededInspectPath({ fingerprint, requestId, key, spine }),
            onFailure: ({ message }) => AppMessage.FailedInspectPath({ fingerprint, requestId, key, message }),
          })
        )
    })
  )
}

/**
 * Fetches the subtree below a node and replays the path into it (its first failure, when it has one). The subtree
 * stands on its own: when only the replay fails, the subtree still lands, with the replay's own error beside it.
 */
export class ExpandPrefix extends Command.Service<ExpandPrefix>()("forkcheck/ExpandPrefix", {
  args: { ...SliceArgs, prefix: Schema.Array(Schema.Int), replay: Schema.Array(Schema.Int) },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const checker = yield* CheckerClient
      return ({ fingerprint, key, maxDepth, prefix, replay, requestId, source }) =>
        Effect.all(
          [
            checker.expandPrefix(source, prefix, { maxDepth, maxNodes: EXPAND_NODES }),
            checker.inspectPath(source, replay, { maxDepth }).pipe(
              Effect.match({
                onSuccess: (spine): { readonly spine: SpineData | null; readonly replayError?: string } => ({ spine }),
                onFailure: ({ message }) => ({ spine: null, replayError: message }),
              })
            ),
          ],
          { concurrency: 2 }
        ).pipe(
          Effect.match({
            onSuccess: ([nodes, replayed]) =>
              AppMessage.SucceededExpandPrefix({ fingerprint, requestId, key, nodes, ...replayed }),
            onFailure: ({ message }) => AppMessage.FailedExpandPrefix({ fingerprint, requestId, key, message }),
          })
        )
    })
  )
}

/** Searches the subtree below a node, up to 400 branches, and counts its outcomes. */
export class ProbePrefix extends Command.Service<ProbePrefix>()("forkcheck/ProbePrefix", {
  args: { ...SliceArgs, prefix: Schema.Array(Schema.Int) },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const checker = yield* CheckerClient
      return ({ fingerprint, key, maxDepth, prefix, requestId, source }) =>
        checker.probePrefix(source, prefix, { maxDepth, maxBranches: PROBE_BRANCHES }).pipe(
          Effect.match({
            onSuccess: (result) => AppMessage.SucceededProbePrefix({ fingerprint, requestId, key, result }),
            onFailure: ({ message }) => AppMessage.FailedProbePrefix({ fingerprint, requestId, key, message }),
          })
        )
    })
  )
}

/**
 * Puts a counterexample's replay decisions on the clipboard, and says whether the clipboard took them: the button
 * reads "Copied" only once the write succeeded.
 */
export class CopyReplay extends Command.Service<CopyReplay>()("forkcheck/CopyReplay", {
  args: { decisions: Schema.String },
  success: AppMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const clipboard = yield* Clipboard
      return ({ decisions }) =>
        clipboard.writeText(decisions).pipe(
          Effect.match({
            onSuccess: () => AppMessage.SucceededCopyReplay(),
            onFailure: ({ message }) => AppMessage.FailedCopyReplay({ message }),
          })
        )
    })
  )
}

/** Remembers the theme and grid mode for the next visit. Silent. */
export class SavePreferences extends Command.Service<SavePreferences>()("forkcheck/SavePreferences", {
  args: { theme: ThemeMode, grid: RhythmGridMode },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const preferences = yield* Preferences
      return ({ grid, theme }) => preferences.save({ theme, grid })
    })
  )
}

// ---------------------------------------------------------------------------
// The Model and what the view derives from it
// ---------------------------------------------------------------------------

export const AppProps = Schema.Struct({ route: AppRoute })
export type AppProps = typeof AppProps.Type

export const AppModel = Schema.Struct({
  route: AppRoute,
  /** The editor's text: the bundled model until the user edits it. */
  source: Schema.String,
  live: Schema.Boolean,
  options: SearchOptions,
  /** The latest `RunCheck` result. The bundled model's check is the `InitialCheck` query's, not a copy here. */
  run: Schema.NullOr(RunRecord),
  exploration: Exploration,
  /** The last tree slice request id issued: each new `InspectPath`, `ExpandPrefix` or `ProbePrefix` takes the next. */
  requestSeq: Schema.Int,
  /**
   * The latest `InspectPath` or `ExpandPrefix` on its way, and the node whose path it fetches, so a second click
   * doesn't fetch it again and only its own reply applies. `open`: a double click asked to open that leaf in the
   * swimlane before its path landed, so it opens once it does (and not at all if the replay fails).
   */
  slicing: Schema.NullOr(
    Schema.Struct({ key: Schema.String, requestId: Schema.Int, open: Schema.optionalKey(Schema.Boolean) })
  ),
  /**
   * The latest path replay that failed, for the run with `fingerprint`: the inspector says so for its node rather than
   * show another path's decisions and state. The next `InspectPath` or `ExpandPrefix` clears it.
   */
  replayFailure: Schema.NullOr(
    Schema.Struct({ fingerprint: Schema.String, key: Schema.String, message: Schema.String })
  ),
  /** The request id of the latest `ProbePrefix` on its way: only its reply applies, or clears it. */
  probing: Schema.NullOr(Schema.Int),
  /** The latest request to scroll the editor to a line; the editor acts on each new `seq` once. */
  reveal: RevealRequest,
  theme: ThemeMode,
  grid: RhythmGridMode,
  apple: Schema.Boolean,
  vm: Schema.Literals(["loading", "ready", "failed"]),
  split: Schema.Struct({ ratio: Schema.Finite, width: Schema.NullOr(Schema.Finite) }),
  copied: Schema.Boolean,
  notice: Schema.NullOr(Schema.String),
  rhythm: Schema.NullOr(Rhythm.RhythmAuditSummary),
  tip: Schema.NullOr(TopBarTip),
  /** Whether playback is stepping through the trace, and how fast. */
  playing: Schema.Boolean,
  speed: PlaybackSpeed,
  vmPeekOpen: Schema.Boolean,
  /** Whether the global `? Explain` X-ray guide overlay is active. */
  explainOpen: Schema.Boolean,
  /** Which shell-owned inline `?` popover is open, if any. */
  explainPopover: Schema.NullOr(AppExplainTopic),
  /** What a narrow screen shows under the verdict. */
  mobileView: MobileView,
})
export type AppModel = typeof AppModel.Type

/** The studio's query results, as `h.queries` and `$.queries` show them. */
export interface StudioQueries {
  readonly initial: AsyncResult.AsyncResult<StudioRun, CheckFailed>
}

const defaultSearch = {
  model: defaultScenario.meta.id as string,
  variant: "buggy",
  tab: "tree",
  treeMode: "tree",
  findAll: false,
} as const satisfies { model: string; variant: Variant; tab: Tab; treeMode: TreeMode; findAll: boolean }

export const searchOf = (route: AppRoute) => (route._tag === "Studio" ? route.search : defaultSearch)

/** The check the studio shows: its run or failure, the source it ran, and whether a newer one is on its way. */
export interface Shown {
  readonly fingerprint: string
  readonly source: string
  readonly run: StudioRun | null
  readonly failure: { readonly message: string; readonly line: number | null } | null
  readonly pending: boolean
}

const fromRecord = (record: RunRecord, pending: boolean): Shown => ({
  fingerprint: record.fingerprint,
  source: record.source,
  run: record.run,
  failure: record.failure,
  pending,
})

/**
 * Picks the check to show. A `RunCheck` result for the editor's exact text and budget wins. An unedited model shows
 * the `InitialCheck` query's result; an edited one keeps showing its last run, marked pending, until the next one
 * lands.
 */
export const shownCheck = (model: AppModel, queries: StudioQueries): Shown | null => {
  const search = searchOf(model.route)
  const bundled = bundledSource(search.model, search.variant)
  const fingerprint = fingerprintOf(model.source, model.options)
  if (model.run !== null && model.run.fingerprint === fingerprint) return fromRecord(model.run, false)
  if (model.source === bundled) {
    const initial = queries.initial
    if (AsyncResult.isSuccess(initial)) {
      return {
        fingerprint: initial.value.fingerprint,
        source: bundled,
        run: initial.value,
        failure: null,
        pending: initial.waiting || initial.value.fingerprint !== fingerprint,
      }
    }
    if (AsyncResult.isFailure(initial)) {
      const failure = Option.getOrNull(Cause.findErrorOption(initial.cause))
      return {
        fingerprint,
        source: bundled,
        run: null,
        failure: { message: failure?.message ?? "The check failed", line: failure?.line ?? null },
        pending: initial.waiting,
      }
    }
  }
  return model.run === null ? null : fromRecord(model.run, true)
}

/** The exploration of the shown run: the user's, if it belongs to that run, else the run's opening view. */
export const shownExploration = (model: AppModel, shown: Shown | null): Exploration =>
  shown?.run == null ? emptyExploration : explorationFor(model.exploration, shown.run)

/**
 * A slice of `run`'s tree as request `requestId`: its fingerprint, the source it checked and the depth budget it
 * checked with go together, whatever the editor's options say now.
 */
const sliceArgs = (run: StudioRun, key: string, requestId: number) => ({
  fingerprint: run.fingerprint,
  requestId,
  key,
  source: run.source,
  maxDepth: run.options.maxDepth,
})

const parseBudget = (value: string, minimum: number, fallback: number): number => {
  const parsed = Math.trunc(Number(value))
  return Number.isFinite(parsed) && value.trim() !== "" ? Math.max(minimum, parsed) : fallback
}

const isTab = Schema.is(Tab)

/** What the notice line says when the clipboard refuses the replay decisions. */
export const COPY_FAILED_NOTICE = "Couldn't copy to clipboard"

/**
 * Where the editor's text stands against the verdict on screen. `stale`: the verdict is for other text, so an edit
 * nothing has checked yet; the trace's line marks and stack pins belong to that other text and are withheld.
 * `running`: a check is on its way: a `RunCheck`, the bundled model's query, or a live check waiting for typing to
 * pause. With live checking off, an unchecked edit is stale but not running: it waits for Run Check. A check on its
 * way doesn't make the shown result the edit's: it stays stale, and reads as the previous run, until the edit's own
 * result lands.
 */
export const checkStateOf = (
  model: AppModel,
  shown: Shown | null,
  runCheckRunning: boolean
): { readonly stale: boolean; readonly running: boolean } => {
  const bundled = model.source === bundledSourceOf(model)
  const stale = shown === null ? !bundled : shown.source !== model.source
  const running = runCheckRunning || (bundled ? shown === null || shown.pending : model.live && stale)
  return { stale, running }
}

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

const AppDef = Html.component({
  name: "App",
  props: AppProps,
  model: AppModel,
  message: AppMessage,
  queries: {
    initial: {
      query: InitialCheck,
      // Only the bundled model has an initial check; an edited one is checked by `RunCheck`, and a page that isn't
      // the studio has none.
      args: ({ model }) => {
        if (model.route._tag === "NotFound") return undefined
        const search = searchOf(model.route)
        return model.source === bundledSource(search.model, search.variant)
          ? { model: search.model, variant: search.variant, options: model.options }
          : undefined
      },
    },
  },
  // What depends on a Command `update` started, or on the DOM, starts over after Back: no reveal replays an old
  // scroll, no slice or copy notice waits on a Command that isn't running, no tooltip or dialog is open, and
  // playback is paused.
  restore: (model) =>
    UiStruct.evolve(model, {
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
      explainOpen: false,
      explainPopover: null,
    }),
})

/** `$` in an update function of the studio. */
const anyUpdate = AppDef.update(($) => $.model)
type Up = Parameters<typeof anyUpdate>[0]

const patchSearch = (
  route: AppRoute,
  patch: {
    readonly model?: string
    readonly variant?: Variant
    readonly tab?: Tab
    readonly treeMode?: TreeMode
    readonly findAll?: boolean
  }
) => (route._tag === "Studio" ? [Router.patchSearch(AppRoute, route, patch).pipe(Command.asNoop)] : [])

const bundledSourceOf = (model: AppModel): string => {
  const search = searchOf(model.route)
  return bundledSource(search.model, search.variant)
}

const runCheck = ($: Up) =>
  $.evolve({ notice: null, playing: false }).run(RunCheck.make({ source: $.model.source, options: $.model.options }))

/**
 * Changes the search budget, and the route with it when the URL changed it. The bundled model's query follows its
 * args; an edited model runs again. Either way a new run is coming, so playback stops.
 */
const changeOptions = ($: Up, options: SearchOptions, route: AppRoute = $.model.route) => {
  const next = $.evolve({ options, route, notice: null, playing: false })
  return $.model.source === bundledSourceOf($.model)
    ? next
    : next.run(RunCheck.make({ source: $.model.source, options }))
}

/** The shown run with its exploration materialized, or `null` while there's no run. */
const explored = (model: AppModel, queries: StudioQueries) => {
  const shown = shownCheck(model, queries)
  if (shown === null || shown.run === null) return null
  return { shown, run: shown.run, exploration: explorationFor(model.exploration, shown.run) }
}

/** Applies `change` to the shown run's exploration; without a run, nothing changes. */
const withExploration = (
  $: Up,
  change: (exploration: Exploration, shown: Shown, run: StudioRun) => Exploration
): AppModel => {
  const current = explored($.model, $.queries)
  return current === null
    ? $.model
    : UiStruct.evolve($.model, { exploration: change(current.exploration, current.shown, current.run) })
}

/**
 * Pauses playback when the shown trace has fewer than two events: nothing is left to play, and a later trace mustn't
 * start playing.
 */
const settlePlayback = (model: AppModel, queries: StudioQueries): AppModel => {
  if (!model.playing) return model
  const playhead = playheadOf(model, queries)
  return playhead === null || playhead.length < 2 ? UiStruct.evolve(model, { playing: false }) : model
}

/** Moves the swimlane selection to `step`, clamped to the trace. */
const selectStep = ($: Up, step: (current: number) => number) =>
  withExploration($, (exploration, _, run) => {
    const length = activeTraceOf(exploration, run.result).length
    return UiStruct.evolve(exploration, {
      selectedStep: (current) => Math.max(0, Math.min(length - 1, step(current))),
    })
  })

/** A step the user took by hand pauses playback. */
const stepByHand = ($: Up, step: (current: number) => number) =>
  UiStruct.evolve(selectStep($, step), { playing: false })

/** The shown trace's length and the selected event in it, or `null` while there's no trace. */
const playheadOf = (model: AppModel, queries: StudioQueries) => {
  const current = explored(model, queries)
  if (current === null) return null
  const length = activeTraceOf(current.exploration, current.run.result).length
  return length === 0 ? null : { length, step: Math.max(0, Math.min(length - 1, current.exploration.selectedStep)) }
}

/**
 * Selects a node and replays the path to it: its first failure, when the search found one below it. The replay
 * replaces the trace, so playback pauses.
 */
const selectNode = ($: Up, key: string) => {
  const current = explored($.model, $.queries)
  if (current === null) return $.model
  const { exploration, run } = current
  const requestId = $.model.requestSeq + 1
  const branchPath = exploration.prefixStats[key]?.failPath ?? exploration.nodes[key]?.branchPath ?? pathOfKey(key)
  return $.evolve({
    exploration: UiStruct.evolve(exploration, { selectedKey: key }),
    requestSeq: requestId,
    slicing: { key, requestId },
    replayFailure: null,
    notice: null,
    playing: false,
  }).run(InspectPath.make({ ...sliceArgs(run, key, requestId), branchPath }))
}

/** Shows a node's subtree: reveals it when it was fetched and collapsed, else fetches it. Playback pauses. */
const expandNode = ($: Up, key: string) => {
  const current = explored($.model, $.queries)
  if (current === null) return $.model
  const { exploration, run } = current
  const node = exploration.nodes[key]
  const requestId = $.model.requestSeq + 1
  const revealed = $.evolve({
    exploration: UiStruct.evolve(exploration, {
      selectedKey: key,
      collapsed: (collapsed) => collapsed.filter((entry) => entry !== key),
    }),
    requestSeq: requestId,
    slicing: { key, requestId },
    replayFailure: null,
    notice: null,
    playing: false,
  })
  const prefix = node?.branchPath ?? pathOfKey(key)
  const replay = exploration.prefixStats[key]?.failPath ?? prefix
  const slice = sliceArgs(run, key, requestId)
  return node !== undefined && node.expanded && childrenOf(exploration.nodes, key).length > 0
    ? revealed.run(InspectPath.make({ ...slice, branchPath: replay }))
    : revealed.run(ExpandPrefix.make({ ...slice, prefix, replay }))
}

/** Collapses an open subtree, or opens a collapsed one. */
const toggleNode = ($: Up, key: string) => {
  const current = explored($.model, $.queries)
  const node = current?.exploration.nodes[key]
  if (current === null || node === undefined || key === "" || isLeafKind(node.kind)) return $.model
  return isCollapsedNode(current.exploration, node)
    ? expandNode($, key)
    : $.evolve({
        exploration: UiStruct.evolve(current.exploration, { collapsed: (collapsed) => [...collapsed, key] }),
      })
}

/**
 * The swimlane step where the replayed path reaches node `key`: for a fork, its own trace event (the scheduler pick or
 * choice made there), the same event its inspector reads its stacks at (`forkTraceIndexOf`), the root's included. A
 * leaf, and a node the path doesn't pass, open at the path's last event.
 */
export const stepOfNode = (exploration: Exploration, key: string): number => {
  const spine = exploration.spine
  if (spine === null) return exploration.selectedStep
  const last = Math.max(0, spine.trace.length - 1)
  const path = pathOfKey(key)
  const onPath = path.every((decision, depth) => spine.terminal.branchPath[depth] === decision)
  const node = exploration.nodes[key]
  const leaf = node !== undefined ? isLeafKind(node.kind) : path.length >= spine.spine.length
  if (!onPath || leaf) return last
  const fork = spine.spine[path.length]
  return fork === undefined || keyOfPath(fork.prefixBefore) !== key
    ? last
    : Math.max(0, Math.min(last, fork.traceIndex))
}

/**
 * Whether the shown path is node `key`'s: its own for a leaf, one through it for a fork. A node the tree hasn't
 * fetched is matched by its path alone.
 */
const replayShows = (exploration: Exploration, key: string): boolean => {
  const node = exploration.nodes[key]
  if (node !== undefined) return replayShowsNode(exploration, node)
  const shownPath = exploration.spine?.terminal.branchPath
  return shownPath !== undefined && pathOfKey(key).every((decision, depth) => shownPath[depth] === decision)
}

/**
 * Opens a node in the swimlane, at the step where the replayed path reaches it: only once the shown path is the
 * node's, else the swimlane would show another branch's trace as this one's. `model` is the model to open from: the
 * current one, or the one a landed replay just made. While the node's own replay is on its way, it opens once that
 * lands, at the node's step on the landed path, so the landing never moves the playhead off it; after the replay
 * failed, it doesn't open at all, even when the shown path runs through it.
 */
const openInSwimlane = ($: Up, key: string, model: AppModel = $.model) => {
  const shown = shownCheck(model, $.queries)
  if (shown === null || shown.run === null) return model
  const exploration = explorationFor(model.exploration, shown.run)
  const slicing = model.slicing
  if (slicing !== null && slicing.key === key) return UiStruct.evolve(model, { slicing: { ...slicing, open: true } })
  const failure = model.replayFailure
  if (failure !== null && failure.key === key && failure.fingerprint === exploration.fingerprint) return model
  if (!replayShows(exploration, key)) return model
  // Opening the shown path supersedes another node's replay still on its way: its late reply would otherwise replace
  // the trace just opened and move the playhead off it. The opened node is the selection again.
  const superseded = slicing !== null
  return $.set(
    UiStruct.evolve(model, {
      exploration: UiStruct.evolve(exploration, {
        selectedStep: stepOfNode(exploration, key),
        selectedKey: (selected) => (superseded ? key : selected),
      }),
      slicing: null,
      replayFailure: (current) => (superseded ? null : current),
      playing: false,
    })
  ).run(...patchSearch(model.route, { tab: "swimlane" }))
}

/** Opens the leaf a double click asked for before its replay `requestId` landed, once it has: `next` holds it. */
const openWhenLanded = ($: Up, requestId: number, next: AppModel) => {
  const slicing = $.model.slicing
  return slicing !== null && slicing.requestId === requestId && slicing.open === true
    ? openInSwimlane($, slicing.key, next)
    : next
}

/** Probes the selected node's subtree, or the whole tree when nothing fetched is selected. */
const probeNode = ($: Up) => {
  const current = explored($.model, $.queries)
  if (current === null) return $.model
  const { exploration, run } = current
  const key = exploration.nodes[exploration.selectedKey] === undefined ? "" : exploration.selectedKey
  const requestId = $.model.requestSeq + 1
  return $.evolve({ exploration, requestSeq: requestId, probing: requestId, notice: null }).run(
    ProbePrefix.make({ ...sliceArgs(run, key, requestId), prefix: pathOfKey(key) })
  )
}

/** Whether a slice reply answers the latest `InspectPath` or `ExpandPrefix`. */
const isLatestSlice = (model: AppModel, requestId: number): boolean => model.slicing?.requestId === requestId

/**
 * Applies a slice result when it answers the latest slice request and its run is still shown. An older request's
 * reply, or one for a run that is no longer shown, changes nothing: not the tree, not the trace, not the busy flag.
 */
const forRun = (
  $: Up,
  fingerprint: string,
  requestId: number,
  change: (exploration: Exploration, run: StudioRun) => Exploration
) => {
  if (!isLatestSlice($.model, requestId)) return $.model
  const next = UiStruct.evolve(
    withExploration($, (exploration, shown, run) =>
      shown.fingerprint === fingerprint && exploration.fingerprint === fingerprint
        ? change(exploration, run)
        : exploration
    ),
    { slicing: null }
  )
  return settlePlayback(next, $.queries)
}

/**
 * A slice that failed says so in the tab bar's notice line, until the next one starts: the latest request's failure
 * for the shown run only.
 */
const sliceFailed = ($: Up, fingerprint: string, requestId: number, notice: string, message: string) => {
  if (!isLatestSlice($.model, requestId)) return $.model
  const shown = shownCheck($.model, $.queries)
  const key = $.model.slicing?.key ?? ""
  return $.evolve({
    slicing: null,
    replayFailure: (current) => (shown?.fingerprint === fingerprint ? { fingerprint, key, message } : current),
    notice: (current) => (shown?.fingerprint === fingerprint ? notice : current),
  })
}

const savePreferences = (theme: ThemeMode, grid: RhythmGridMode) => SavePreferences.make({ theme, grid })

const revealAt =
  (line: number, focus: boolean) =>
  (current: RevealRequest): RevealRequest => ({
    line,
    focus,
    seq: current.seq + 1,
  })

const nudgeSplit = ($: Up, columns: number) => {
  const width = $.model.split.width
  const current = splitPx(width, $.model.split.ratio)
  if (width === null || current === null) return $.model
  const next = snapSplit(width, current + columns * Rhythm.RHYTHM_COLUMN_UNIT)
  return $.evolve({ split: { ratio: next / width, width } })
}

const splitterMessage = (gesture: SplitterGesture): AppMessage =>
  gesture._tag === "Measured"
    ? AppMessage.MeasuredWorkbench({ width: gesture.width })
    : AppMessage.DraggedSplitter({ x: gesture.x, width: gesture.width })

const preferencesMessage = (preferences: BrowserPreferences): AppMessage =>
  AppMessage.CompletedRestorePreferences(preferences)

const warmMessage = (outcome: WarmOutcome): AppMessage =>
  outcome._tag === "Ready"
    ? AppMessage.CompletedWarmVm({ kind: outcome.kind })
    : AppMessage.FailedWarmVm({ message: outcome.message })

// ---------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------

/** What the view derives from the Model and the queries, once per render. */
const studioOf = (model: AppModel, queries: StudioQueries) => {
  const search = searchOf(model.route)
  const shown = shownCheck(model, queries)
  const exploration = shownExploration(model, shown)
  const result = shown?.run?.result ?? null
  const { source: traceSource, trace } = activeTraceWithSourceOf(exploration, result)
  const selectedStep = Math.max(0, Math.min(exploration.selectedStep, trace.length - 1))
  const actors = result !== null && result.actors.length > 0 ? result.actors : (exploration.spine?.actors ?? [])
  const outcome = traceOutcomeOf(exploration, result)
  return {
    /**
     * Whether the shown run searched for every counterexample. While a Find All check is on its way, the previous
     * run stays on screen with its own counts, not the budget's.
     */
    findAll: shown?.run?.options.findAll ?? false,
    search,
    shown,
    exploration,
    result,
    failure: shown?.failure?.message ?? null,
    trace,
    traceSource,
    selectedStep,
    actors,
    /** How the trace on screen ended: on a failure, a passing path, or the search's budget. */
    outcome,
    /**
     * Whether the failing path on screen is the run's first counterexample, the one the search stopped on, rather than
     * a failing leaf the user replayed from the tree afterwards.
     */
    isFirstSearchFailure: isFirstSearchFailureOf(exploration, result),
    /** The lanes in the swimlane's order, which the pins and stacks color by. */
    laneActors: laneActorsOf(trace, actors),
    /**
     * Every spawned actor's frame at the selected event, exactly as the guest recorded it there. On the last event of
     * a passing path the inspector labels them as the actors at that step: the guest records none after it.
     */
    frames: liveFramesAt(trace, selectedStep),
    /** The actor a scheduler pick at the selected event resumes, marked beside the status the guest recorded. */
    scheduledActorId: scheduledActorAt(trace, selectedStep),
    /** The tree node the selected event has reached. */
    playhead: trace.length === 0 ? null : playheadKeyOf(trace, activePathOf(exploration, result), selectedStep),
  }
}
type Studio = ReturnType<typeof studioOf>
type CheckState = ReturnType<typeof checkStateOf>

/** What the WebMCP tools read: the studio as the viewer sees it, from the same derivations the view renders. */
const webMcpStateFor = (model: AppModel, studio: Studio, check: CheckState): WebMcpState =>
  webMcpStateOf({
    scenarioId: studio.search.model,
    variant: studio.search.variant,
    tab: studio.search.tab,
    treeMode: studio.search.treeMode,
    findAll: model.options.findAll,
    live: model.live,
    source: model.source,
    xray: model.explainOpen,
    popover: model.explainPopover,
    running: check.running,
    stale: check.stale,
    result: studio.result,
    failure: studio.shown?.failure ?? null,
    activeFailure: activeFailureOf(studio.exploration, studio.result),
    trace: studio.trace,
    selectedStep: studio.selectedStep,
    outcome: studio.outcome,
    terminal: studio.exploration.spine?.terminal.snapshot ?? null,
  })

/** The WebMCP tools' state for `model` and `queries` with no `RunCheck` running, as a test acknowledges the mount. */
export const webMcpStateAt = (model: AppModel, queries: StudioQueries): WebMcpState => {
  const studio = studioOf(model, queries)
  return webMcpStateFor(model, studio, checkStateOf(model, studio.shown, false))
}

/** A WebMCP tool's request, as the message the matching control in the studio sends. */
const webMcpMessage = WebMcpIntent.match({
  SelectScenario: ({ model }) => AppMessage.PickedEditorScenario({ model }),
  SetVariant: ({ variant }) => AppMessage.PickedEditorVariant({ variant }),
  SetTab: ({ tab }) => AppMessage.SelectedResultTab({ value: tab }),
  SetTreeMode: ({ mode }) => AppMessage.PickedTreeMode({ mode }),
  SetFindAll: ({ findAll }) => AppMessage.ToggledFindAll({ findAll }),
  EditSource: ({ source }) => AppMessage.EditedEditorSource({ source }),
  RunCheck: () => AppMessage.RequestedEditorRun(),
  ResetSource: () => AppMessage.RequestedEditorReset(),
  ToggleXray: () => AppMessage.ClickedToggleExplain(),
  OpenExplain: ({ topic }) => AppMessage.RequestedOpenExplain({ topic }),
  CloseExplain: ({ topic }) => AppMessage.RequestedCloseExplain({ topic }),
})

const NotFoundPage = AppDef.fragment((h) =>
  h.main
    .class("not-found")
    .children(
      h.h1("Nothing here"),
      h.p.children(
        "This page isn't part of the studio. ",
        h.a.attr("href", AppRoute.Studio.href()).children("Open the studio")
      )
    )
)

const Editor = AppDef.fragment((h, model: AppModel, studio: Studio, check: CheckState) => {
  const { frames, laneActors, search, shown, trace, selectedStep } = studio
  const bundled = bundledSource(search.model, search.variant)
  const diff = changedLines(model.source, bundledSource(search.model, counterpartOf(search.variant)))
  const firstDiff = diff[0]
  return EditorPane(h, {
    props: {
      scenario: search.model,
      variant: search.variant,
      source: model.source,
      edited: model.source !== bundled,
      diffLines: diff,
      diffNote:
        firstDiff === undefined
          ? null
          : ({ count: diff.length, against: counterpartOf(search.variant), firstLine: firstDiff } satisfies DiffNote),
      // An unchecked edit shifts lines under the old verdict: its marks and pins wait for the edit's own check.
      errorLine: check.stale ? null : (shown?.failure?.line ?? null),
      traceLine: check.stale ? 0 : sourceLineOfEvent(model.source, trace[selectedStep]),
      frames: check.stale ? [] : frames,
      actors: laneActors,
      reveal: model.reveal,
      live: model.live,
      running: check.running,
      stale: check.stale,
      options: model.options,
      apple: model.apple,
    },
    onEmit: {
      PickedScenario: ({ model }) => AppMessage.PickedEditorScenario({ model }),
      PickedVariant: ({ variant }) => AppMessage.PickedEditorVariant({ variant }),
      RequestedReset: () => AppMessage.RequestedEditorReset(),
      Edited: ({ source }) => AppMessage.EditedEditorSource({ source }),
      RequestedReveal: ({ line }) => AppMessage.RequestedEditorReveal({ line }),
      RequestedRun: () => AppMessage.RequestedEditorRun(),
      ToggledLive: ({ live }) => AppMessage.ToggledEditorLive({ live }),
      PickedStrategy: ({ strategy }) => AppMessage.PickedEditorStrategy({ strategy }),
      EnteredMaxBranches: ({ value }) => AppMessage.EnteredEditorMaxBranches({ value }),
      EnteredMaxDepth: ({ value }) => AppMessage.EnteredEditorMaxDepth({ value }),
    },
  })
})

/** ←/→ on an element that owns the arrow keys: step the trace once. */
const stepKeys = HtmlKeyboard.shortcuts([
  { key: "ArrowLeft", message: AppMessage.PressedPreviousStepKey() },
  { key: "ArrowRight", message: AppMessage.PressedNextStepKey() },
])

const speedLabel: Record<PlaybackSpeed, string> = { "0.5": "0.5×", "1": "1×", "2": "2×" }

/**
 * The 48px playback bar, over the swimlane while there is a trace (the tree plays from its own bar): Play Trace, the step buttons, a scrubber, the
 * step counter and a speed button that cycles 1× → 2× → 0.5×. Every control moves the one selected event that all
 * the views follow.
 */
const PlaybackBar = AppDef.fragment((h, model: AppModel, studio: Studio) => {
  const { selectedStep, trace } = studio
  const last = trace.length - 1
  return h.div
    .key("playbar")
    .class("playbar")
    .attrs({
      id: "playbar",
      role: "group",
      "aria-label": "Trace playback",
      "data-playing": model.playing ? "true" : "false",
      "data-rhythm-surface": "chrome",
      "data-rhythm-label": "playbar",
    })
    .children(
      h.button
        .class("play-btn")
        .attrs({
          id: "play",
          type: "button",
          "aria-pressed": model.playing ? "true" : "false",
          "aria-label": model.playing ? "Pause playback" : "Play the trace step by step",
        })
        .disabled(last <= 0)
        .on("click", AppMessage.ClickedTogglePlay())
        .children(
          h.span
            .class("play-glyph")
            .attr("aria-hidden", "true")
            .children(model.playing ? "⏸" : "▶"),
          model.playing ? "Pause" : "Play Trace"
        ),
      h.div
        .class("stepper")
        .id("stepper")
        .children(
          h.button
            .attrs({ id: "prev", type: "button", "aria-label": "Previous event (←)" })
            .disabled(selectedStep <= 0)
            .on("click", AppMessage.ClickedPreviousStep())
            .children("←"),
          h.button
            .attrs({ id: "next", type: "button", "aria-label": "Next event (→)" })
            .disabled(selectedStep >= last)
            .on("click", AppMessage.ClickedNextStep())
            .children("→")
        ),
      // The scrubber steps once per arrow press, as the page does: its own ←/→ are cancelled, so the range doesn't
      // move as well, and the page's shortcut skips the cancelled key.
      h.input
        .class("scrubber")
        .attrs({
          id: "scrubber",
          type: "range",
          min: "0",
          max: String(Math.max(0, last)),
          step: "1",
          "aria-label": "Trace event",
          "aria-valuetext": `Event ${selectedStep + 1} of ${trace.length}`,
        })
        .disabled(last <= 0)
        .value(String(selectedStep))
        .on("input", ({ value }) => AppMessage.ScrubbedStep({ index: Math.trunc(Number(value)) || 0 }))
        .on("keydown", stepKeys, { preventDefault: true }),
      h.span
        .class("step-count")
        .children(
          h.span.class("muted", "step-word").children("Event "),
          h.span.id("step-pos").children(`${selectedStep + 1} / ${trace.length}`)
        ),
      h.button
        .class("speed-btn")
        .attrs({
          id: "speed-btn",
          type: "button",
          "data-speed": model.speed,
          "aria-label": `Playback speed ${speedLabel[model.speed]}, ${playbackIntervalMs[model.speed]}ms per step`,
          title: "Change the playback speed",
        })
        .on("click", AppMessage.ClickedSpeed())
        .children(speedLabel[model.speed])
    )
})

/**
 * The inspector. While the editor holds an unchecked edit, the run's line numbers belong to other text: the inspector
 * offers no jump to a line until the edit is checked.
 */
const Inspector = AppDef.fragment((h, model: AppModel, studio: Studio, check: CheckState) => {
  const { exploration, search, shown, trace, selectedStep, actors } = studio
  const stacks = {
    frames: studio.frames,
    scheduledActorId: studio.scheduledActorId,
    actors: studio.laneActors,
    onGotoLine: (line: number) => AppMessage.ClickedSourceLine({ line }),
    stale: check.stale,
  }
  const selectedKey = exploration.selectedKey
  const failure = model.replayFailure
  return search.tab === "tree"
    ? LeafInspector(h, {
        tab: "tree",
        source: shown?.source ?? model.source,
        exploration,
        node: exploration.nodes[selectedKey] ?? exploration.nodes[""],
        // Until the selected leaf's own replay lands, the shown path is another one's: the inspector waits, or says the
        // replay failed, rather than show that path's decisions and state as this leaf's.
        replay: {
          pending: model.slicing?.key === selectedKey,
          error:
            failure !== null && failure.fingerprint === exploration.fingerprint && failure.key === selectedKey
              ? failure.message
              : null,
        },
        actors,
        probing: model.probing !== null,
        onOpenInSwimlane: (key) => AppMessage.ClickedOpenInSwimlane({ key }),
        onGotoLine: (line) => AppMessage.ClickedSourceLine({ line }),
        onToggleExpansion: (key) => AppMessage.ClickedToggleExpansion({ key }),
        onProbe: AppMessage.ClickedInspectorProbe(),
        onJumpToViolation: AppMessage.ClickedJumpToViolation(),
        onPickBranch: (key) => AppMessage.ClickedInspectorBranch({ key }),
        stale: check.stale,
        stacks,
        explainOpen: model.explainPopover === "inspector",
        onOpenExplain: AppMessage.RequestedOpenExplain({ topic: "inspector" }),
        onCloseExplain: AppMessage.RequestedCloseExplain({ topic: "inspector" }),
      })
    : LeafInspector(h, {
        tab: "swimlane",
        trace,
        selectedStep,
        stacks,
        terminalSnapshot: exploration.spine?.terminal.snapshot ?? null,
        explainOpen: model.explainPopover === "inspector",
        onOpenExplain: AppMessage.RequestedOpenExplain({ topic: "inspector" }),
        onCloseExplain: AppMessage.RequestedCloseExplain({ topic: "inspector" }),
      })
})

const tabs = [{ value: "tree" }, { value: "swimlane" }] as const

/** The leaves the tree draws red: the first counterexample's, or every one a Find All search kept. */
const failingKeysOf = (result: StudioRun["result"] | null, findAll: boolean): ReadonlyArray<string> =>
  (result?.counterexamples ?? [])
    .slice(0, findAll ? undefined : 1)
    .map((counterexample) => keyOfPath(counterexample.branchPath))

const mobileViews: ReadonlyArray<{ readonly value: MobileView; readonly label: string }> = [
  { value: "tree", label: "Tree" },
  { value: "trace", label: "Trace" },
  { value: "code", label: "Code" },
]

/** The narrow screen's view: the code, else the result tab the URL names. */
const mobileViewOf = (model: AppModel, tab: Tab): MobileView =>
  model.mobileView === "code" ? "code" : tab === "tree" ? "tree" : "trace"

/**
 * The narrow screen's Tree | Trace | Code switch, in the result tabs' bar where the wide screen has its tabs. Hidden
 * on a wide screen, which shows the code beside the result.
 */
const MobileSwitch = AppDef.fragment((h, model: AppModel, studio: Studio) => {
  const current = mobileViewOf(model, studio.search.tab)
  return h.div
    .class("mobile-switch")
    .attrs({ id: "mobile-switch", role: "group", "aria-label": "Show" })
    .children(
      mobileViews.map((view) =>
        h.button
          .key(view.value)
          .attrs({
            type: "button",
            "data-view": view.value,
            "aria-pressed": current === view.value ? "true" : "false",
          })
          .on("click", AppMessage.PickedMobileView({ view: view.value }))
          .children(view.label)
      )
    )
})

/** Find All Bugs: keeps searching past the first failing path, counts them all, and lights the tree's heatmap. */
const FindAllSwitch = AppDef.fragment((h, model: AppModel) => {
  const on = model.options.findAll
  return h.button
    .class("find-all-btn")
    .attrs({
      id: "find-all",
      type: "button",
      role: "switch",
      "aria-checked": on ? "true" : "false",
      title: on
        ? "Showing failures found within the search budget"
        : "Search within budget for additional failing paths",
    })
    .on("click", AppMessage.ToggledFindAll({ findAll: !on }))
    .children(h.span.class("find-all-dot").attr("aria-hidden", "true"), "Find All Bugs")
})

/** What the swimlane says in place of a trace with no events. */
export const emptyTraceMessage = (
  failure: string | null,
  result: StudioRun["result"] | null,
  outcome: TraceOutcome
): string => {
  if (failure !== null) return failure
  if (result === null) return CHECKING_MESSAGE
  if (outcome === "truncated") return "Search stopped at the configured budget before logging any steps."
  if (outcome === "pruned") return "This path was pruned by m.assume() before logging any steps."
  if (result.status === "TRUNCATED") {
    return "This path passed with no logged steps; other branches remain unexplored within the budget."
  }
  return `All ${result.metrics.completed} branches passed with no logged steps.`
}

const ResultPane = AppDef.fragment((h, model: AppModel, studio: Studio, check: CheckState) => {
  const { exploration, failure, result, search, trace, selectedStep, actors } = studio
  const running = check.running
  const waiting = result === null ? CHECKING_MESSAGE : null
  return Tabs(h, {
    props: { value: search.tab, tabs },
    onEmit: { Selected: ({ value }) => AppMessage.SelectedResultTab({ value }) },
    view: (resultTabs) =>
      resultTabs
        .root(
          h.section
            .class("pane", "pane-result")
            .attrs({ id: "result", "aria-label": "Verification result", "data-state": running ? "running" : "done" })
        )
        .children(
          VerdictHeader(h, {
            result,
            failure,
            source: studio.shown?.source ?? model.source,
            findAll: studio.findAll,
            activeFailure: activeFailureOf(exploration, result),
            // The shown result is the previous run's until the edit's own lands, a check on its way or not.
            unchecked: check.stale,
            checking: check.stale && running,
            copied: model.copied,
            onCopyReplay: (decisions) => AppMessage.ClickedCopyReplay({ decisions }),
            variant: search.variant,
            onCompare: AppMessage.ClickedCompareVariant(),
          }),
          h.div
            .key("tabs")
            .class("tabs")
            .attrs({ "data-rhythm-surface": "chrome", "data-rhythm-label": "tabs" })
            .children(
              resultTabs
                .list(h.div.class("tablist").attr("aria-label", "Result views"))
                .children(
                  resultTabs
                    .tab({ element: h.button.attr("data-tab", "tree"), value: "tree" })
                    .children("Decision Tree"),
                  resultTabs
                    .tab({ element: h.button.attr("data-tab", "swimlane"), value: "swimlane" })
                    .children("Swimlane")
                ),
              MobileSwitch(h, model, studio),
              h.span
                .class("grow", "tab-notice")
                .attr("role", "status")
                .children(model.notice ?? ""),
              FindAllSwitch(h, model),
              ExplainPopover(h, {
                key: "explain-verdict",
                id: "explain-verdict",
                open: model.explainPopover === "verdict",
                ariaLabel: "Explain the verdict, Find All Bugs, and Compare Fix",
                content: EXPLAIN_VERDICT,
                side: "bottom",
                align: "end",
                onOpen: AppMessage.RequestedOpenExplain({ topic: "verdict" }),
                onClose: AppMessage.RequestedCloseExplain({ topic: "verdict" }),
              })
            ),
          // Over the swimlane only: the tree plays from its own bar, so it never stacks a third bar over the graph.
          trace.length > 0 && search.tab === "swimlane" && PlaybackBar(h, model, studio),
          h.div
            .key("result-body")
            .class("result-body")
            .attrs({ id: "body", "data-tab": search.tab })
            .children(
              resultTabs
                .panel({
                  element: h.div
                    .key("panel-swimlane")
                    .class("view", "view-swimlane")
                    .attrs({ "data-rhythm-surface": "scroll", "data-rhythm-label": "swimlane" }),
                  value: "swimlane",
                })
                ?.children(
                  SwimlaneView(h, {
                    trace,
                    source: studio.shown?.source ?? model.source,
                    selectedStep,
                    outcome: studio.outcome,
                    terminal: exploration.spine?.terminal ?? null,
                    verifiedPaths: result?.status === "PASS" ? result.metrics.completed : null,
                    budgetReached: result?.status === "TRUNCATED",
                    assumptionsPruned: (result?.metrics.assumptionsPruned ?? 0) > 0,
                    checked: result !== null && failure === null,
                    unchecked: check.stale,
                    emptyMessage: emptyTraceMessage(failure, result, studio.outcome),
                    onSelectStep: (index) => AppMessage.PickedStep({ index }),
                    explainOpen: model.explainPopover === "swimlane",
                    onOpenExplain: AppMessage.RequestedOpenExplain({ topic: "swimlane" }),
                    onCloseExplain: AppMessage.RequestedCloseExplain({ topic: "swimlane" }),
                  })
                ),
              resultTabs
                .panel({ element: h.div.key("panel-tree").class("view", "view-graph"), value: "tree" })
                ?.children(
                  // Kept alive: switching tabs away and back keeps the tree's camera, and its mounts pause meanwhile.
                  h.keepAlive((s) =>
                    DecisionTreeView(s, {
                      props: {
                        mode: search.treeMode,
                        emptyMessage: failure ?? waiting,
                        source: studio.shown?.source ?? model.source,
                        exploration,
                        actors,
                        failingKeys: failingKeysOf(result, studio.findAll),
                        heatmap: studio.findAll,
                        playhead: studio.playhead,
                        totalBranches: result?.metrics.branches ?? 0,
                        stoppedAfter:
                          result !== null && result.status !== "PASS" && !studio.findAll
                            ? result.metrics.branches
                            : null,
                        probing: model.probing !== null,
                        playing: model.playing,
                        canPlay: trace.length > 1,
                        opening:
                          studio.shown === null ||
                          studio.shown.run === null ||
                          isOpeningTree(exploration, studio.shown.run),
                      },
                      onEmit: {
                        PickedNode: ({ key }) => AppMessage.PickedTreeNode({ key }),
                        ActivatedNode: ({ key }) => AppMessage.ActivatedTreeNode({ key }),
                        PickedMode: ({ mode }) => AppMessage.PickedTreeMode({ mode }),
                        RequestedProbe: () => AppMessage.RequestedTreeProbe(),
                        RequestedTogglePlay: () => AppMessage.ClickedTogglePlay(),
                        RequestedReset: () => AppMessage.RequestedTreeReset(),
                        PickedFork: ({ key }) => AppMessage.PickedTimelineFork({ key }),
                        PickedBranch: ({ key }) => AppMessage.PickedTimelineBranch({ key }),
                        RequestedOpenLeaf: ({ key }) => AppMessage.RequestedTimelineLeaf({ key }),
                      },
                    })
                  )
                ),
              Inspector(h, model, studio, check)
            )
        ),
  })
})

const Workbench = AppDef.fragment((h, model: AppModel, studio: Studio) => {
  const split = splitPx(model.split.width, model.split.ratio)
  const check = checkStateOf(model, studio.shown, h.isRunning(RunCheck))
  return h.main
    .class("workbench")
    .id("workbench")
    .style(split === null ? {} : { "--split": `${split}px` })
    .onMount(TrackSplitter().pipe(Mount.map(splitterMessage)))
    .children(
      Editor(h, model, studio, check),
      ResizeSplitter(h, {
        value: split ?? DEFAULT_SPLIT_PX,
        min: SPLIT_MIN_PX,
        max: model.split.width === null ? DEFAULT_SPLIT_PX : maxSplit(model.split.width),
        onNudge: (columns) => AppMessage.NudgedSplitter({ columns }),
      }),
      ResultPane(h, model, studio, check)
    )
})

const appView = AppDef.view((h, model) => {
  const studio = studioOf(model, h.queries)
  const webMcp = webMcpStateFor(model, studio, checkStateOf(model, studio.shown, h.isRunning(RunCheck)))
  return h.div
    .class("app-shell")
    .attrs({
      id: "app-shell",
      "data-variant": studio.search.variant,
      "data-mobile-view": mobileViewOf(model, studio.search.tab),
      "data-rhythm-grid": model.grid === "off" ? undefined : model.grid,
    })
    .onMount(
      AttachRhythmOverlay({ mode: model.grid }).pipe(Mount.map((summary) => AppMessage.AuditedRhythm({ summary })))
    )
    .children(
      TopBar(h, {
        vm: model.vm,
        theme: model.theme,
        tip: model.tip,
        vmPeekOpen: model.vmPeekOpen,
        explainOpen: model.explainOpen,
        onToggleTheme: AppMessage.ClickedThemeToggle(),
        onToggleExplain: AppMessage.ClickedToggleExplain(),
        onOpenVmPeek: AppMessage.ClickedOpenVmPeek(),
        onRestored: preferencesMessage,
        onWarmed: warmMessage,
        onRequestOpenTip: (tip) => AppMessage.RequestedOpenTopBarTip({ tip }),
        onRequestCloseTip: (tip) => AppMessage.RequestedCloseTopBarTip({ tip }),
      }),
      VmPeekModal(h, {
        open: model.vmPeekOpen,
        live: model.live,
        result: studio.result,
        strategy: studio.shown?.run?.options.strategy ?? model.options.strategy,
        findAll: studio.shown?.run?.options.findAll ?? model.options.findAll,
        isFirstSearchFailure: studio.isFirstSearchFailure,
        replayedPath: studio.traceSource === "inspect",
        source: studio.shown?.source ?? model.source,
        event: studio.trace[studio.selectedStep],
        previous: studio.trace[studio.selectedStep - 1],
        step: studio.selectedStep,
        steps: studio.trace.length,
        playing: model.playing,
        onRequestClose: AppMessage.RequestedCloseVmPeek(),
        onPrevious: AppMessage.PressedPreviousStepKey(),
        onNext: AppMessage.PressedNextStepKey(),
        onTogglePlay: AppMessage.ClickedTogglePlay(),
      }),
      model.route._tag === "NotFound" ? NotFoundPage(h) : Workbench(h, model, studio),
      model.route._tag !== "NotFound" &&
        ExplainOverlay(h, {
          open: model.explainOpen,
          splitPx: splitPx(model.split.width, model.split.ratio),
          onClose: AppMessage.ClosedExplainOverlay(),
        }),
      RhythmBadge(h, { mode: model.grid, summary: model.rhythm }),
      // The browser agent's tools: they read the studio as shown and act through the studio's own messages.
      h.span
        .key("webmcp")
        .attrs({ hidden: "", "data-rhythm-ignore": "true" })
        .onMount(ForkcheckWebMcp({ state: webMcp }).pipe(Mount.map(webMcpMessage)))
    )
})

// ---------------------------------------------------------------------------
// Update
// ---------------------------------------------------------------------------

export const AppNoDeps = AppDef.make({
  init: ($) => {
    const search = searchOf($.props.route)
    return {
      route: $.props.route,
      source: bundledSource(search.model, search.variant),
      live: true,
      options: UiStruct.evolve(defaultSearchOptions, { findAll: search.findAll }),
      run: null,
      exploration: emptyExploration,
      requestSeq: 0,
      slicing: null,
      replayFailure: null,
      probing: null,
      reveal: noReveal,
      theme: "dark",
      grid: "off",
      apple: true,
      vm: "loading",
      split: { ratio: DEFAULT_SPLIT_RATIO, width: null },
      copied: false,
      notice: null,
      rhythm: null,
      tip: null,
      playing: false,
      speed: "1",
      vmPeekOpen: false,
      explainOpen: false,
      explainPopover: null,
      mobileView: "tree",
    }
  },
  update: {
    ChangedRoute: ($, { route }) => {
      const before = searchOf($.model.route)
      const after = searchOf(route)
      const options = UiStruct.evolve($.model.options, { findAll: after.findAll })
      if (before.model === after.model && before.variant === after.variant) {
        // Back or Forward across a Find All toggle checks with the URL's budget.
        return after.findAll === $.model.options.findAll ? $.evolve({ route }) : changeOptions($, options, route)
      }
      const source = bundledSource(after.model, after.variant)
      // A variant switch scrolls to the first line that differs from the other variant, unless that line shows with
      // the model's first: then the code starts at the top, its signature above the change. A new model starts there.
      const changed =
        before.model === after.model
          ? (changedLines(source, bundledSource(after.model, counterpartOf(after.variant)))[0] ?? 1)
          : 1
      const firstDiff = changed <= REVEAL_FROM_TOP ? 1 : changed
      return $.evolve({
        route,
        source,
        options,
        run: null,
        exploration: emptyExploration,
        slicing: null,
        probing: null,
        notice: null,
        playing: false,
        reveal: revealAt(firstDiff, false),
      })
    },
    SelectedResultTab: ($, { value }) =>
      isTab(value) ? $.run(...patchSearch($.model.route, { tab: value })) : $.model,
    ClickedThemeToggle: ($) => {
      const theme = $.model.theme === "dark" ? "light" : "dark"
      return $.evolve({ theme }).run(savePreferences(theme, $.model.grid))
    },
    ClickedToggleExplain: ($) =>
      $.evolve({
        explainOpen: !$.model.explainOpen,
        explainPopover: null,
        vmPeekOpen: false,
        tip: null,
      }),
    ClosedExplainOverlay: ($) => ($.model.explainOpen ? $.evolve({ explainOpen: false }) : $.model),
    RequestedOpenExplain: ($, { topic }) => $.evolve({ explainPopover: topic, explainOpen: false }),
    RequestedCloseExplain: ($, { topic }) =>
      $.model.explainPopover === topic ? $.evolve({ explainPopover: null }) : $.model,
    RequestedOpenTopBarTip: ($, { tip }) => $.evolve({ tip }),
    RequestedCloseTopBarTip: ($, { tip }) => ($.model.tip === tip ? $.evolve({ tip: null }) : $.model),
    CompletedRestorePreferences: ($, { apple, grid, theme }) =>
      $.evolve({ apple, theme: (current) => theme ?? current, grid: (current) => grid ?? current }),
    CompletedWarmVm: ($) => $.evolve({ vm: "ready" }),
    FailedWarmVm: ($, { message }) => $.evolve({ vm: "failed", notice: `The check worker is unavailable: ${message}` }),
    // A new scenario opens on its buggy variant: the fixed variant of the last one says nothing about this one.
    PickedEditorScenario: ($, { model }) => $.run(...patchSearch($.model.route, { model, variant: "buggy" })),
    PickedEditorVariant: ($, { variant }) => $.run(...patchSearch($.model.route, { variant })),
    RequestedEditorReset: ($) => $.evolve({ source: bundledSourceOf($.model), notice: null, playing: false }),
    EditedEditorSource: ($, { source }) => {
      // The first edit of a bundled model keeps its check on screen, marked pending, until the edit's own run lands.
      const shown = $.model.run === null ? shownCheck($.model, $.queries) : null
      return $.evolve({
        source,
        playing: false,
        run: (run) =>
          shown === null
            ? run
            : { fingerprint: shown.fingerprint, source: shown.source, run: shown.run, failure: shown.failure },
      })
    },
    // A line to show is a line in the code: a phone switches to the Code view to show it.
    RequestedEditorReveal: ($, { line }) => $.evolve({ reveal: revealAt(line, true), mobileView: "code" }),
    RequestedEditorRun: runCheck,
    PausedTyping: runCheck,
    ToggledEditorLive: ($, { live }) => $.evolve({ live }),
    ToggledFindAll: ($, { findAll }) => {
      const options = UiStruct.evolve($.model.options, { findAll })
      const next = $.evolve({ options, notice: null, playing: false })
      const patch = patchSearch($.model.route, { findAll })
      return $.model.source === bundledSourceOf($.model)
        ? next.run(...patch)
        : next.run(RunCheck.make({ source: $.model.source, options }), ...patch)
    },
    ClickedCompareVariant: ($) =>
      $.run(...patchSearch($.model.route, { variant: counterpartOf(searchOf($.model.route).variant) })),
    PickedMobileView: ($, { view }) => {
      const next = $.evolve({ mobileView: view })
      return view === "code"
        ? next
        : next.run(...patchSearch($.model.route, { tab: view === "tree" ? "tree" : "swimlane" }))
    },
    PickedEditorStrategy: ($, { strategy }) => changeOptions($, UiStruct.evolve($.model.options, { strategy })),
    EnteredEditorMaxBranches: ($, { value }) =>
      changeOptions($, UiStruct.evolve($.model.options, { maxBranches: (current) => parseBudget(value, 1, current) })),
    EnteredEditorMaxDepth: ($, { value }) =>
      changeOptions($, UiStruct.evolve($.model.options, { maxDepth: (current) => parseBudget(value, 0, current) })),
    SucceededRunCheck: ($, { run, source }) =>
      $.set(
        settlePlayback(
          UiStruct.evolve($.model, { run: { fingerprint: run.fingerprint, source, run, failure: null } }),
          $.queries
        )
      ),
    FailedRunCheck: ($, { fingerprint, line, message, source }) =>
      $.set(
        settlePlayback(
          UiStruct.evolve($.model, { run: { fingerprint, source, run: null, failure: { message, line } } }),
          $.queries
        )
      ),
    PickedStep: ($, { index }) => stepByHand($, () => index),
    ClickedPreviousStep: ($) => stepByHand($, (step) => step - 1),
    ClickedNextStep: ($) => stepByHand($, (step) => step + 1),
    PressedPreviousStepKey: ($) => stepByHand($, (step) => step - 1),
    PressedNextStepKey: ($) => stepByHand($, (step) => step + 1),
    ClickedTogglePlay: ($) => {
      if ($.model.playing) return $.evolve({ playing: false })
      const playhead = playheadOf($.model, $.queries)
      if (playhead === null || playhead.length < 2) return $.model
      // Play from the top when the trace was already played through.
      const replay = playhead.step >= playhead.length - 1
      return UiStruct.evolve(replay ? selectStep($, () => 0) : $.model, { playing: true })
    },
    ClickedSpeed: ($) => $.evolve({ speed: nextPlaybackSpeed($.model.speed) }),
    ScrubbedStep: ($, { index }) => selectStep($, () => index),
    TickedPlayback: ($) => {
      const playhead = playheadOf($.model, $.queries)
      if (!$.model.playing) return $.model
      if (playhead === null) return $.evolve({ playing: false })
      const next = Math.min(playhead.length - 1, playhead.step + 1)
      // The last event stops playback, and so does a trace that ran out from under it.
      return UiStruct.evolve(
        selectStep($, () => next),
        { playing: next < playhead.length - 1 }
      )
    },
    ClickedOpenVmPeek: ($) => $.evolve({ vmPeekOpen: true, explainOpen: false, explainPopover: null, tip: null }),
    RequestedCloseVmPeek: ($) => $.evolve({ vmPeekOpen: false }),
    PickedTreeNode: ($, { key }) => {
      const current = explored($.model, $.queries)
      const node = current?.exploration.nodes[key]
      if (current === null || node === undefined) return $.model
      // The second click of a double click: this node's path is already on its way, so don't fetch it twice.
      if ($.model.slicing?.key === key) return $.model
      return isCollapsedNode(current.exploration, node) ? expandNode($, key) : selectNode($, key)
    },
    ActivatedTreeNode: ($, { key }) => {
      const current = explored($.model, $.queries)
      const node = current?.exploration.nodes[key]
      if (current === null || node === undefined) return $.model
      if (!isLeafKind(node.kind)) return toggleNode($, key)
      if (replayShows(current.exploration, key)) return openInSwimlane($, key)
      // Its path is still on its way (the double click's first click asked for it): open it once it lands. Never
      // the shown path, which is another leaf's.
      const slicing = $.model.slicing
      return slicing !== null && slicing.key === key ? $.evolve({ slicing: { ...slicing, open: true } }) : $.model
    },
    PickedTreeMode: ($, { mode }) => $.run(...patchSearch($.model.route, { treeMode: mode })),
    RequestedTreeProbe: probeNode,
    // Reset discards the explored tree, and with it any replay or probe still on its way: a late replay would
    // reselect the discarded node, or open it in the swimlane, and a late probe would lay its counts on the fresh tree.
    RequestedTreeReset: ($) =>
      UiStruct.evolve(
        withExploration($, (_, __, run) => initialExploration(run)),
        {
          slicing: null,
          probing: null,
          replayFailure: null,
          playing: false,
        }
      ),
    PickedTimelineFork: ($, { key }) => selectNode($, key),
    PickedTimelineBranch: ($, { key }) => expandNode($, key),
    // The timeline's leaf card names its own leaf: it opens there, at the path's end, whichever fork is selected.
    RequestedTimelineLeaf: ($, { key }) => openInSwimlane($, key),
    ClickedOpenInSwimlane: ($, { key }) => openInSwimlane($, key),
    // A line from the shown run is a line of the text it checked: under an unchecked edit, it isn't this text's.
    ClickedSourceLine: ($, { line }) =>
      checkStateOf($.model, shownCheck($.model, $.queries), false).stale
        ? $.model
        : $.evolve({ reveal: revealAt(line, true), mobileView: "code" }),
    ClickedToggleExpansion: ($, { key }) => toggleNode($, key),
    ClickedInspectorProbe: probeNode,
    ClickedJumpToViolation: ($) => {
      const probe = shownExploration($.model, shownCheck($.model, $.queries)).probe
      const failing = probe?.result.counterexamples[0]?.branchPath
      return failing === undefined ? $.model : expandNode($, keyOfPath(failing))
    },
    ClickedInspectorBranch: ($, { key }) => {
      const node = explored($.model, $.queries)?.exploration.nodes[key]
      if (node === undefined) return $.model
      return !isLeafKind(node.kind) && !node.expanded ? expandNode($, key) : selectNode($, key)
    },
    SucceededInspectPath: ($, { fingerprint, key, requestId, spine }) =>
      openWhenLanded(
        $,
        requestId,
        forRun($, fingerprint, requestId, (exploration) => applySpine(exploration, spine, key))
      ),
    FailedInspectPath: ($, { fingerprint, message, requestId }) =>
      sliceFailed($, fingerprint, requestId, `Couldn't replay that path: ${message}`, message),
    SucceededExpandPrefix: ($, { fingerprint, key, nodes, replayError, requestId, spine }) => {
      const landed = forRun($, fingerprint, requestId, (exploration) => {
        const grown = UiStruct.evolve(exploration, {
          nodes: (current) => mergeNodes(current, nodes),
          collapsed: (collapsed) => collapsed.filter((entry) => entry !== key),
        })
        return spine === null ? UiStruct.evolve(grown, { selectedKey: key }) : applySpine(grown, spine, key)
      })
      // The subtree landed without its path: the inspector says why, as it does for a replay of its own that failed.
      const failure =
        spine === null &&
        replayError !== undefined &&
        isLatestSlice($.model, requestId) &&
        shownCheck($.model, $.queries)?.fingerprint === fingerprint
          ? { fingerprint, key, message: replayError }
          : null
      return openWhenLanded(
        $,
        requestId,
        failure === null ? landed : UiStruct.evolve(landed, { replayFailure: failure })
      )
    },
    FailedExpandPrefix: ($, { fingerprint, message, requestId }) =>
      sliceFailed($, fingerprint, requestId, `Couldn't expand that subtree: ${message}`, message),
    // A probe's counts join the tree's, except over a Find All run's own: its heatmap stays as the search found it.
    SucceededProbePrefix: ($, { fingerprint, key, requestId, result }) =>
      $.model.probing !== requestId
        ? $.model
        : UiStruct.evolve(
            withExploration($, (exploration, shown, run) =>
              shown.fingerprint === fingerprint && exploration.fingerprint === fingerprint
                ? applyProbe(exploration, key, result, run.options.findAll)
                : exploration
            ),
            { probing: null }
          ),
    FailedProbePrefix: ($, { fingerprint, message, requestId }) => {
      if ($.model.probing !== requestId) return $.model
      const shown = shownCheck($.model, $.queries)
      return $.evolve({
        probing: null,
        notice: (notice) => (shown?.fingerprint === fingerprint ? `The probe failed: ${message}` : notice),
      })
    },
    // "Copied" only once the clipboard took the decisions; a refusal says so in the notice line instead.
    ClickedCopyReplay: ($, { decisions }) => $.evolve({ copied: false }).run(CopyReplay.make({ decisions })),
    SucceededCopyReplay: ($) =>
      $.evolve({ copied: true, notice: (notice) => (notice === COPY_FAILED_NOTICE ? null : notice) }),
    FailedCopyReplay: ($) => $.evolve({ copied: false, notice: COPY_FAILED_NOTICE }),
    ExpiredCopyNotice: ($) =>
      $.evolve({ copied: false, notice: (notice) => (notice === COPY_FAILED_NOTICE ? null : notice) }),
    MeasuredWorkbench: ($, { width }) => $.evolve({ split: UiStruct.evolve({ width }) }),
    DraggedSplitter: ($, { width, x }) =>
      $.evolve({ split: { ratio: snapSplit(width, x) / Math.max(1, width), width } }),
    NudgedSplitter: ($, { columns }) => nudgeSplit($, columns),
    AuditedRhythm: ($, { summary }) => $.evolve({ rhythm: summary }),
  },
  subscriptions: ({ model, queries }) => {
    const search = searchOf(model.route)
    const edited = model.source !== bundledSource(search.model, search.variant)
    const fingerprint = fingerprintOf(model.source, model.options)
    const shown = shownCheck(model, queries)
    const trace = activeTraceOf(shownExploration(model, shown), shown?.run?.result ?? null)
    const speedMs = playbackIntervalMs[model.speed]
    return [
      Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
      // A live check runs once typing pauses. The key is the text's fingerprint, so each edit restarts the wait.
      model.live &&
        edited &&
        model.run?.fingerprint !== fingerprint &&
        Subscription.make("live-check", fingerprint, () =>
          Stream.fromEffect(Effect.as(Effect.sleep(LIVE_CHECK_DELAY), AppMessage.PausedTyping()))
        ),
      // ←/→ step the trace from anywhere on the page, on either result tab, except where a control takes the arrows
      // itself: the tabs, the toggle groups and the splitter cancel the key, the scrubber cancels it and steps once on
      // its own, and a text field is typing. A cancelled key and a key while typing are skipped. Behind a modal the
      // page's shortcuts stand down, except while the modal is the studio's own VM Peek dialog, whose lit clauses
      // follow the steps.
      // Combine document keydown shortcuts into one subscription so they share one listener cleanly.
      (trace.length > 0 || model.explainOpen) &&
        HtmlSubscription.shortcuts([
          ...(trace.length > 0
            ? [
                { key: "ArrowLeft", message: AppMessage.PressedPreviousStepKey(), whileModal: model.vmPeekOpen },
                { key: "ArrowRight", message: AppMessage.PressedNextStepKey(), whileModal: model.vmPeekOpen },
              ]
            : []),
          ...(model.explainOpen
            ? [{ key: "Escape", message: AppMessage.ClosedExplainOverlay(), whileModal: true }]
            : []),
        ]),
      // Playback steps once per interval while it plays. `Stream.tick` fires at once, so the first tick is dropped:
      // pressing Play shows the current event for a whole interval before moving on. The key is the interval: a new
      // speed restarts the ticks at it.
      model.playing &&
        trace.length > 1 &&
        Subscription.make("playback", speedMs, (intervalMs) =>
          Stream.tick(`${intervalMs} millis`).pipe(
            Stream.drop(1),
            Stream.map(() => AppMessage.TickedPlayback())
          )
        ),
      model.copied &&
        Subscription.make("copy-notice", 0, () =>
          Stream.fromEffect(Effect.as(Effect.sleep(COPY_NOTICE), AppMessage.ExpiredCopyNotice()))
        ),
      model.notice === COPY_FAILED_NOTICE &&
        Subscription.make("copy-failed-notice", 0, () =>
          Stream.fromEffect(Effect.as(Effect.sleep(COPY_FAILED_DELAY), AppMessage.ExpiredCopyNotice()))
        ),
    ]
  },
  head: ({ model }) => [
    Head.title(
      model.route._tag === "NotFound"
        ? "Not found · forkcheck"
        : `${scenarioOf(searchOf(model.route).model).meta.name} · forkcheck`
    ),
    HtmlHead.lang("en"),
    HtmlHead.htmlData("data-theme", model.theme),
  ],
  view: appView,
})

/**
 * The studio with its queries and Commands. The entry modules provide the platform: the Router, the `CheckerClient`,
 * the `Clipboard` and the `Preferences`.
 */
export const App = AppNoDeps.pipe(
  Component.provide([
    InitialCheck.layer,
    RunCheck.layer,
    InspectPath.layer,
    ExpandPrefix.layer,
    ProbePrefix.layer,
    CopyReplay.layer,
    SavePreferences.layer,
  ])
)
