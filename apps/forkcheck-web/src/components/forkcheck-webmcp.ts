import { Mount, UiSchema } from "@effect/ui"
import { formatSnapshotValue, scenarios } from "@forkscript-website/forkcheck-core"
import type { CheckResult, Scenario, SnapshotDiff, TraceEvent } from "@forkscript-website/forkcheck-core"
import { registerWebMcpToolsScoped, textResult } from "@forkscript-website/forkscript-runtime/webmcp"
import type {
  WebMcpToolDefinition,
  WebMcpToolInput,
  WebMcpToolResult,
} from "@forkscript-website/forkscript-runtime/webmcp"
import { Effect, Match, Option, Queue, Schema, Stream, SubscriptionRef } from "effect"
import type { Duration } from "effect"

import {
  EXPLAIN_EDITOR,
  EXPLAIN_INSPECTOR,
  EXPLAIN_SWIMLANE,
  EXPLAIN_TREE,
  EXPLAIN_VERDICT,
  walkthroughOf,
  XRAY_REGIONS,
} from "#domain/ExplainContent"
import type { ExplainTopicContent } from "#domain/ExplainContent"
import { bundledSource, scenarioOf, Tab, TreeMode, Variant } from "#domain/StudioState"
import type { TraceOutcome } from "#domain/StudioState"

import { snapshotFields } from "./LeafInspector.ts"

export const ShellExplainTopic = Schema.Literals(["verdict", "swimlane", "inspector"])

export type ShellTopic = typeof ShellExplainTopic.Type

export const ExplainTopic = Schema.Literals([
  "xray",
  "editor",
  "verdict",
  "tree",
  "swimlane",
  "inspector",
  "walkthrough",
])

type Topic = typeof ExplainTopic.Type

const CheckStatus = Schema.Literals(["checking", "PASS", "COUNTEREXAMPLE", "TRUNCATED", "ERROR"])

const WatchedField = Schema.Struct({
  key: Schema.String,
  value: Schema.String,
  previous: Schema.NullOr(Schema.String),
  change: Schema.String,
})

export const ForkcheckWebMcpState = Schema.Struct({
  scenario: Schema.Struct({ id: Schema.String, title: Schema.String, blurb: Schema.String }),
  variant: Variant,
  variantSummary: Schema.String,
  tab: Tab,
  treeMode: TreeMode,
  findAll: Schema.Boolean,
  live: Schema.Boolean,
  source: Schema.String,
  edited: Schema.Boolean,
  explain: Schema.Struct({ xray: Schema.Boolean, popover: Schema.NullOr(ShellExplainTopic) }),
  check: Schema.Struct({
    status: CheckStatus,
    running: Schema.Boolean,
    stale: Schema.Boolean,
    error: Schema.NullOr(Schema.Struct({ message: Schema.String, line: Schema.NullOr(Schema.Int) })),
    branchesExplored: Schema.Int,
    completedPaths: Schema.Int,
    assumptionsPruned: Schema.Int,
    maxDepthReached: Schema.Int,
    counterexamplesFound: Schema.Int,
    truncationReasons: Schema.Array(Schema.String),
  }),
  counterexample: Schema.NullOr(
    Schema.Struct({ failingAssertion: Schema.String, decisions: Schema.Array(Schema.Int) })
  ),
  trace: Schema.Struct({
    events: Schema.Int,
    selectedStep: Schema.Int,
    outcome: Schema.Literals(["fail", "pass", "truncated", "pruned"]),
    selectedEvent: Schema.NullOr(Schema.String),
    selectedLine: Schema.NullOr(Schema.Int),
    watchedState: Schema.Array(WatchedField),
  }),
})

export type WebMcpState = typeof ForkcheckWebMcpState.Type

export interface WebMcpStudioView {
  readonly scenarioId: string
  readonly variant: Variant
  readonly tab: Tab
  readonly treeMode: TreeMode
  readonly findAll: boolean
  readonly live: boolean
  readonly source: string
  readonly xray: boolean
  readonly popover: ShellTopic | null
  readonly running: boolean
  readonly stale: boolean
  readonly result: CheckResult | null
  readonly failure: { readonly message: string; readonly line: number | null } | null
  readonly activeFailure: { readonly message: string; readonly decisions: readonly number[] } | null
  readonly trace: readonly TraceEvent[]
  readonly selectedStep: number
  readonly outcome: TraceOutcome
  readonly terminal: SnapshotDiff | null
}

const snapshotOf = (event: TraceEvent | undefined): SnapshotDiff | undefined =>
  event !== undefined && (event.kind === "step" || event.kind === "assert") ? event.snapshot : undefined

const watchedStateOf = (
  trace: readonly TraceEvent[],
  selectedStep: number,
  terminal: SnapshotDiff | null
): WebMcpState["trace"]["watchedState"] => {
  const index = Math.max(0, Math.min(selectedStep, trace.length - 1))
  const recent: SnapshotDiff[] = []

  for (let i = index; i >= 0 && recent.length < 2; i -= 1) {
    const snapshot = snapshotOf(trace[i])

    if (snapshot !== undefined) {
      recent.push(snapshot)
    }
  }

  const current = recent[0] ?? (index === trace.length - 1 || trace.length === 0 ? terminal : null)
  const fields = snapshotFields(current, recent[1] ?? null) ?? []

  return fields.map((field) => ({
    key: field.key,
    value: formatSnapshotValue(field.after),
    previous: field.change === "changed" || field.change === "removed" ? formatSnapshotValue(field.before) : null,
    change: field.change,
  }))
}

const describeEvent = (event: TraceEvent): string =>
  Match.value(event).pipe(
    Match.when({ kind: "step" }, (step) =>
      step.detail === undefined ? `${step.actor}: ${step.event}` : `${step.actor}: ${step.event} (${step.detail})`
    ),
    Match.when(
      { kind: "choice" },
      (choice) => `choice "${choice.label}" took ${choice.value} (option ${choice.index + 1} of ${choice.optionsCount})`
    ),
    Match.when(
      { kind: "schedule" },
      (pick) => `the scheduler ran ${pick.actor} (ready: ${pick.readyActors.join(", ")})`
    ),
    Match.when({ kind: "async" }, (resolved) => `an async result resolved to ${resolved.value}`),
    Match.when({ kind: "assert" }, (failed) => `assertion failed: ${failed.message}`),
    Match.exhaustive
  )

const statusOf = (view: WebMcpStudioView): typeof CheckStatus.Type => {
  if (view.failure !== null) {
    return "ERROR"
  }

  return view.result === null ? "checking" : view.result.status
}

export const webMcpStateOf = (view: WebMcpStudioView): WebMcpState => {
  const scenario = scenarioOf(view.scenarioId)
  const metrics = view.result?.metrics
  const index = Math.max(0, Math.min(view.selectedStep, view.trace.length - 1))
  const selected = view.trace[index]

  return {
    scenario: { id: scenario.meta.id, title: scenario.meta.name, blurb: scenario.meta.blurb },
    variant: view.variant,
    variantSummary: scenario[view.variant].summary,
    tab: view.tab,
    treeMode: view.treeMode,
    findAll: view.findAll,
    live: view.live,
    source: view.source,
    edited: view.source !== bundledSource(scenario.meta.id, view.variant),
    explain: { xray: view.xray, popover: view.popover },
    check: {
      status: statusOf(view),
      running: view.running,
      stale: view.stale,
      error: view.failure,
      branchesExplored: metrics?.branches ?? 0,
      completedPaths: metrics?.completed ?? 0,
      assumptionsPruned: metrics?.assumptionsPruned ?? 0,
      maxDepthReached: metrics?.maxDepthReached ?? 0,
      counterexamplesFound: view.result?.counterexamples.length ?? 0,
      truncationReasons: view.result?.reasons ?? [],
    },
    counterexample:
      view.activeFailure === null
        ? null
        : { failingAssertion: view.activeFailure.message, decisions: view.activeFailure.decisions },
    trace: {
      events: view.trace.length,
      selectedStep: view.trace.length === 0 ? 0 : index,
      outcome: view.outcome,
      selectedEvent: selected === undefined ? null : describeEvent(selected),
      selectedLine: selected?.line ?? null,
      watchedState: watchedStateOf(view.trace, view.selectedStep, view.terminal),
    },
  }
}

export const WebMcpIntent = UiSchema.TaggedEnum({
  SelectScenario: { model: Schema.String },
  SetVariant: { variant: Variant },
  SetTab: { tab: Tab },
  SetTreeMode: { mode: TreeMode },
  SetFindAll: { findAll: Schema.Boolean },
  EditSource: { source: Schema.String },
  RunCheck: {},
  ResetSource: {},
  ToggleXray: {},
  OpenExplain: { topic: ShellExplainTopic },
  CloseExplain: { topic: ShellExplainTopic },
})

export type Intent = typeof WebMcpIntent.Type

interface Settled {
  readonly state: WebMcpState
  readonly settled: boolean
}

interface WebMcpBridge {
  readonly read: Effect.Effect<WebMcpState>
  readonly dispatch: (intent: Intent) => Effect.Effect<void>
  readonly settle: (done: (state: WebMcpState) => boolean, within: Duration.Input) => Effect.Effect<Settled>
  readonly document: Document
}

const UI_SETTLE = "4 seconds"

const CHECK_SETTLE = "45 seconds"

const checkSettled = (state: WebMcpState): boolean => !state.check.running && !state.check.stale

const scenarioSummary = (scenario: Scenario) => ({
  id: scenario.meta.id,
  title: scenario.meta.name,
  blurb: scenario.meta.blurb,
  buggy: scenario.buggy.summary,
  fixed: scenario.fixed.summary,
})

const teachingOf = (state: WebMcpState) => {
  const walkthrough = walkthroughOf(state.scenario.id)

  return {
    setup: walkthrough.setup,
    bug: walkthrough.bug,
    whyUnitTestsMissIt: walkthrough.whyMissed,
    fix: walkthrough.fix,
  }
}

const stateResult = (state: WebMcpState, settled: boolean): WebMcpToolResult => textResult({ settled, state })

const failure = (message: string): WebMcpToolResult => textResult(message, true)

const decodeInput =
  <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) =>
  (input: WebMcpToolInput) =>
    Schema.decodeUnknownEffect(schema)(input)

const runTool = (program: Effect.Effect<WebMcpToolResult, Schema.SchemaError>): Promise<WebMcpToolResult> =>
  Effect.runPromise(program.pipe(Effect.catchTag("SchemaError", (invalid) => Effect.succeed(failure(invalid.message)))))

const EmptyInput = Schema.Struct({})

const ScenarioInput = Schema.Struct({ id: Schema.String })

const VariantInput = Schema.Struct({ variant: Variant })

const ViewInput = Schema.Struct({ tab: Tab, treeMode: Schema.optionalKey(TreeMode) })

const FindAllInput = Schema.Struct({ findAll: Schema.optionalKey(Schema.Boolean) })

const EditInput = Schema.Struct({ source: Schema.String.check(Schema.isMinLength(1)) })

const ExplainInput = Schema.Struct({
  topic: Schema.optionalKey(ExplainTopic),
  open: Schema.optionalKey(Schema.Boolean),
})

const topicContent: Readonly<Record<Exclude<Topic, "xray" | "walkthrough">, ExplainTopicContent>> = {
  editor: EXPLAIN_EDITOR,
  verdict: EXPLAIN_VERDICT,
  tree: EXPLAIN_TREE,
  swimlane: EXPLAIN_SWIMLANE,
  inspector: EXPLAIN_INSPECTOR,
}

const contentText = (content: ExplainTopicContent) => ({
  title: content.title,
  lead: content.lead,
  points: content.rows.map((row) => `${row.badge}: ${row.text}`),
  note: content.note ?? null,
})

const explainContentOf = (topic: Topic, state: WebMcpState) =>
  Match.value(topic).pipe(
    Match.when("xray", () => ({
      title: "X-ray guide",
      regions: XRAY_REGIONS.map((region) => ({
        area: region.area,
        title: region.title,
        summary: region.summary,
        tip: region.tip,
      })),
    })),
    Match.when("walkthrough", () => ({ title: `${state.scenario.title} walkthrough`, ...teachingOf(state) })),
    Match.orElse((pane) => contentText(topicContent[pane]))
  )

const childPopovers = {
  editor: { button: "explain-editor-btn", popup: "explain-editor", close: "explain-editor-close" },
  tree: { button: "explain-tree-btn", popup: "explain-tree", close: "explain-tree-close" },
  walkthrough: { button: "walkthrough-btn", popup: "walkthrough", close: "walkthrough-close" },
} as const

type ChildTopic = keyof typeof childPopovers

const isChildTopic = Schema.is(Schema.Literals(["editor", "tree", "walkthrough"]))

const isShellTopic = Schema.is(ShellExplainTopic)

const popupOpen = (document: Document, popup: string): boolean =>
  document.querySelector(`[data-explain-topic="${popup}"]`) !== null

const awaitDocument = (document: Document, done: () => boolean): Effect.Effect<boolean> =>
  Effect.callback<boolean>((resume) => {
    const observer = new MutationObserver(() => {
      if (done()) {
        observer.disconnect()
        resume(Effect.succeed(true))
      }
    })

    if (done()) {
      resume(Effect.succeed(true))
    } else {
      observer.observe(document.body, { childList: true, subtree: true, attributes: true })
    }

    return Effect.sync(() => {
      observer.disconnect()
    })
  }).pipe(Effect.timeoutOption(UI_SETTLE), Effect.map(Option.getOrElse(() => false)))

const clickById = (document: Document, id: string): Effect.Effect<boolean> =>
  Effect.sync(() => {
    const element = document.querySelector<HTMLElement>(`#${id}`)

    if (element === null) {
      return false
    }

    element.click()

    return true
  })

const setChildPopover = Effect.fn("ForkcheckWebMcp.setChildPopover")(function* setChildPopover(
  bridge: WebMcpBridge,
  topic: ChildTopic,
  open: boolean
) {
  const ids = childPopovers[topic]
  const before = yield* bridge.read

  if (open && before.explain.xray) {
    yield* bridge.dispatch(WebMcpIntent.ToggleXray())
  }

  if (open && before.explain.popover !== null) {
    yield* bridge.dispatch(WebMcpIntent.CloseExplain({ topic: before.explain.popover }))
  }

  if (open && topic === "tree" && before.tab !== "tree") {
    yield* bridge.dispatch(WebMcpIntent.SetTab({ tab: "tree" }))
    yield* bridge.settle((state) => state.tab === "tree", UI_SETTLE)
  }

  yield* awaitDocument(bridge.document, () => bridge.document.querySelector(`#${ids.button}`) !== null)

  if (popupOpen(bridge.document, ids.popup) !== open) {
    yield* clickById(bridge.document, open ? ids.button : ids.close)
  }

  return yield* awaitDocument(bridge.document, () => popupOpen(bridge.document, ids.popup) === open)
})

const setShellPopover = Effect.fn("ForkcheckWebMcp.setShellPopover")(function* setShellPopover(
  bridge: WebMcpBridge,
  topic: ShellTopic,
  open: boolean
) {
  const before = yield* bridge.read

  if (open && topic === "swimlane" && before.tab !== "swimlane") {
    yield* bridge.dispatch(WebMcpIntent.SetTab({ tab: "swimlane" }))
    yield* bridge.settle((state) => state.tab === "swimlane", UI_SETTLE)
  }

  yield* bridge.dispatch(open ? WebMcpIntent.OpenExplain({ topic }) : WebMcpIntent.CloseExplain({ topic }))

  const { settled } = yield* bridge.settle((state) => (state.explain.popover === topic) === open, UI_SETTLE)

  return settled
})

const setXray = Effect.fn("ForkcheckWebMcp.setXray")(function* setXray(
  bridge: WebMcpBridge,
  open: boolean | undefined
) {
  const before = yield* bridge.read
  const target = open ?? !before.explain.xray

  if (before.explain.xray !== target) {
    yield* bridge.dispatch(WebMcpIntent.ToggleXray())
  }

  const { settled } = yield* bridge.settle((state) => state.explain.xray === target, UI_SETTLE)

  return { open: target, settled }
})

const setTopic = Effect.fn("ForkcheckWebMcp.setTopic")(function* setTopic(
  bridge: WebMcpBridge,
  topic: Topic,
  open: boolean | undefined
) {
  if (isChildTopic(topic)) {
    return { open: open ?? true, settled: yield* setChildPopover(bridge, topic, open ?? true) }
  }

  if (isShellTopic(topic)) {
    return { open: open ?? true, settled: yield* setShellPopover(bridge, topic, open ?? true) }
  }

  return yield* setXray(bridge, open)
})

const explainTool = Effect.fn("ForkcheckWebMcp.explain")(function* explain(
  bridge: WebMcpBridge,
  input: WebMcpToolInput
) {
  const { open, topic = "xray" } = yield* decodeInput(ExplainInput)(input)

  const outcome = yield* setTopic(bridge, topic, open)

  const state = yield* bridge.read

  return textResult({
    topic,
    open: outcome.open,
    settled: outcome.settled,
    content: explainContentOf(topic, state),
    explain: state.explain,
  })
})

const getStateTool = Effect.fn("ForkcheckWebMcp.getState")(function* getState(
  bridge: WebMcpBridge,
  input: WebMcpToolInput
) {
  yield* decodeInput(EmptyInput)(input)

  const state = yield* bridge.read

  return textResult({
    state,
    walkthrough: teachingOf(state),
    scenarios: scenarios.map(scenarioSummary),
  })
})

const selectScenarioTool = Effect.fn("ForkcheckWebMcp.selectScenario")(function* selectScenario(
  bridge: WebMcpBridge,
  input: WebMcpToolInput
) {
  const { id } = yield* decodeInput(ScenarioInput)(input)

  if (!scenarios.some((scenario) => scenario.meta.id === id)) {
    return failure(
      `Unknown scenario "${id}". Available ids: ${scenarios.map((scenario) => scenario.meta.id).join(", ")}.`
    )
  }

  yield* bridge.dispatch(WebMcpIntent.SelectScenario({ model: id }))
  yield* bridge.settle((state) => state.scenario.id === id && state.variant === "buggy", UI_SETTLE)

  const { settled, state } = yield* bridge.settle(
    (current) => current.scenario.id === id && checkSettled(current),
    CHECK_SETTLE
  )

  return stateResult(state, settled)
})

const setVariantTool = Effect.fn("ForkcheckWebMcp.setVariant")(function* setVariant(
  bridge: WebMcpBridge,
  input: WebMcpToolInput
) {
  const { variant } = yield* decodeInput(VariantInput)(input)

  yield* bridge.dispatch(WebMcpIntent.SetVariant({ variant }))

  const { settled, state } = yield* bridge.settle(
    (current) => current.variant === variant && checkSettled(current),
    CHECK_SETTLE
  )

  return stateResult(state, settled)
})

const setViewTool = Effect.fn("ForkcheckWebMcp.setView")(function* setView(
  bridge: WebMcpBridge,
  input: WebMcpToolInput
) {
  const { tab, treeMode } = yield* decodeInput(ViewInput)(input)

  yield* bridge.dispatch(WebMcpIntent.SetTab({ tab }))
  yield* bridge.settle((state) => state.tab === tab, UI_SETTLE)

  if (treeMode !== undefined) {
    yield* bridge.dispatch(WebMcpIntent.SetTreeMode({ mode: treeMode }))
  }

  const { settled, state } = yield* bridge.settle(
    (current) => current.tab === tab && (treeMode === undefined || current.treeMode === treeMode),
    UI_SETTLE
  )

  return stateResult(state, settled)
})

const findAllTool = Effect.fn("ForkcheckWebMcp.findAll")(function* toggleFindAll(
  bridge: WebMcpBridge,
  input: WebMcpToolInput
) {
  const decoded = yield* decodeInput(FindAllInput)(input)
  const before = yield* bridge.read
  const findAll = decoded.findAll ?? !before.findAll

  yield* bridge.dispatch(WebMcpIntent.SetFindAll({ findAll }))

  const { settled, state } = yield* bridge.settle(
    (current) => current.findAll === findAll && checkSettled(current),
    CHECK_SETTLE
  )

  return stateResult(state, settled)
})

const editCodeTool = Effect.fn("ForkcheckWebMcp.editCode")(function* editCode(
  bridge: WebMcpBridge,
  input: WebMcpToolInput
) {
  const { source } = yield* decodeInput(EditInput)(input)

  yield* bridge.dispatch(WebMcpIntent.EditSource({ source }))
  yield* bridge.settle((state) => state.source === source, UI_SETTLE)
  yield* bridge.dispatch(WebMcpIntent.RunCheck())

  const { settled, state } = yield* bridge.settle(
    (current) => current.source === source && checkSettled(current),
    CHECK_SETTLE
  )

  return stateResult(state, settled)
})

const resetCodeTool = Effect.fn("ForkcheckWebMcp.resetCode")(function* resetCode(
  bridge: WebMcpBridge,
  input: WebMcpToolInput
) {
  yield* decodeInput(EmptyInput)(input)
  yield* bridge.dispatch(WebMcpIntent.ResetSource())

  const { settled, state } = yield* bridge.settle((current) => !current.edited && checkSettled(current), CHECK_SETTLE)

  return stateResult(state, settled)
})

const toolsOf = (bridge: WebMcpBridge): readonly WebMcpToolDefinition[] => [
  {
    name: "forkcheck_get_state",
    title: "Read the forkcheck studio",
    description:
      "Read what the viewer sees in forkcheck, a model checker that runs a TypeScript concurrency model through every scheduler interleaving and fault choice. Returns the active scenario (id, title, blurb), the variant (buggy or fixed), the result tab (tree or swimlane) and tree mode, the Find All flag, the editor's current model source, and the verdict: status (PASS, COUNTEREXAMPLE, TRUNCATED, ERROR or checking), branches explored, completed paths, the failing assertion and decisions of the counterexample on screen, and the watched state at the selected trace step. Also returns the scenario's walkthrough (setup, bug, why unit tests miss it, fix) and every available scenario id. Call this first, and again after any change, to ground what you tell the viewer.",
    annotations: { readOnlyHint: true, idempotentHint: true },
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: (input) => runTool(getStateTool(bridge, input)),
  },
  {
    name: "forkcheck_select_scenario",
    title: "Open a scenario",
    description:
      "Switch the studio to another bundled concurrency scenario by id, opening its buggy variant in the editor and re-checking it. The tool waits for the verdict and returns the new state. Use forkcheck_get_state to list valid ids.",
    annotations: { idempotentHint: true },
    inputSchema: {
      type: "object",
      properties: {
        id: {
          type: "string",
          description: "The scenario id, for example the `scenarios[].id` values from forkcheck_get_state.",
          enum: scenarios.map((scenario) => scenario.meta.id),
        },
      },
      required: ["id"],
      additionalProperties: false,
    },
    execute: (input) => runTool(selectScenarioTool(bridge, input)),
  },
  {
    name: "forkcheck_set_variant",
    title: "Show the buggy or fixed model",
    description:
      'Load the active scenario\'s "buggy" model (which has a race the checker finds) or its "fixed" model (which should verify) into the editor, replacing any edits, and re-check it. Waits for the verdict and returns the new state. Comparing the two is the quickest way to show the viewer what the fix changes.',
    annotations: { idempotentHint: true },
    inputSchema: {
      type: "object",
      properties: { variant: { type: "string", enum: ["buggy", "fixed"] } },
      required: ["variant"],
      additionalProperties: false,
    },
    execute: (input) => runTool(setVariantTool(bridge, input)),
  },
  {
    name: "forkcheck_set_view",
    title: "Switch the result view",
    description:
      'Show the "tree" tab (the decision tree of every explored branch: scheduler forks, fault choices, passing and failing leaves) or the "swimlane" tab (one trace, one lane per actor, step by step). For the tree, optionally pick treeMode "tree" (the whole graph) or "timeline" (forks along the path on screen).',
    annotations: { idempotentHint: true },
    inputSchema: {
      type: "object",
      properties: {
        tab: { type: "string", enum: ["tree", "swimlane"] },
        treeMode: { type: "string", enum: ["tree", "timeline"] },
      },
      required: ["tab"],
      additionalProperties: false,
    },
    execute: (input) => runTool(setViewTool(bridge, input)),
  },
  {
    name: "forkcheck_toggle_find_all",
    title: "Find every counterexample",
    description:
      "Turn Find All Bugs on (search every reachable path and count every failing one) or off (stop at the shortest counterexample, the fast default). Omit findAll to flip it. Re-checks the model, waits for the verdict, and returns the new state.",
    annotations: { idempotentHint: true },
    inputSchema: {
      type: "object",
      properties: { findAll: { type: "boolean" } },
      additionalProperties: false,
    },
    execute: (input) => runTool(findAllTool(bridge, input)),
  },
  {
    name: "forkcheck_edit_code",
    title: "Edit the model code",
    description:
      "Replace the whole model source in the viewer's editor and check it at once on the ForkScript VM, as if the viewer had typed it. Use it to demonstrate a fix, inject a bug, or add m.watch/m.assert calls while you explain. The source is a TypeScript module whose default export takes `m` (the CheckAPI: m.spawn, m.yield, m.maybe, m.choose, m.watch, m.step, m.assert). Read the current source with forkcheck_get_state first and change only what you are teaching. Waits for the verdict (or a compile error with its line) and returns the new state.",
    annotations: { destructiveHint: true },
    inputSchema: {
      type: "object",
      properties: {
        source: { type: "string", minLength: 1, description: "The complete new model source." },
      },
      required: ["source"],
      additionalProperties: false,
    },
    execute: (input) => runTool(editCodeTool(bridge, input)),
  },
  {
    name: "forkcheck_reset_code",
    title: "Restore the bundled model",
    description:
      "Discard edits and put the active scenario's bundled source for the current variant back in the editor, then wait for its verdict and return the new state.",
    annotations: { idempotentHint: true, destructiveHint: true },
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: (input) => runTool(resetCodeTool(bridge, input)),
  },
  {
    name: "forkcheck_toggle_explain",
    title: "Show an explainer",
    description:
      'Open or close a guide in the viewer\'s UI while you teach, and return its text. topic "xray" (the default) toggles the full-screen X-ray guide over the four workbench regions; omit open to flip it. The other topics open one inline ? explainer: "editor" (the model code and ForkScript API), "verdict" (the verdict, Find All and Compare Fix), "tree" (the decision tree symbols), "swimlane" (the trace lanes), "inspector" (watched state and actor stacks) or "walkthrough" (the scenario\'s setup, bug, why unit tests miss it, and fix). Opening "tree" or "swimlane" switches to that tab first. Pass open: false to close it.',
    annotations: { idempotentHint: true },
    inputSchema: {
      type: "object",
      properties: {
        topic: {
          type: "string",
          enum: ["xray", "editor", "verdict", "tree", "swimlane", "inspector", "walkthrough"],
        },
        open: { type: "boolean" },
      },
      additionalProperties: false,
    },
    execute: (input) => runTool(explainTool(bridge, input)),
  },
]

export const ForkcheckWebMcp = Mount.makeStream(
  "ForkcheckWebMcp",
  { args: { state: ForkcheckWebMcpState } },
  (node: HTMLElement, { state }, changes) =>
    Stream.callback<Intent>(
      Effect.fnUntraced(function* webMcpTools(queue) {
        const latest = yield* SubscriptionRef.make(state)

        const bridge: WebMcpBridge = {
          read: SubscriptionRef.get(latest),
          dispatch: (intent) => Effect.asVoid(Queue.offer(queue, intent)),
          settle: (done, within) =>
            SubscriptionRef.changes(latest).pipe(
              Stream.filter(done),
              Stream.runHead,
              Effect.timeoutOption(within),
              Effect.map(Option.flatten),
              Effect.flatMap((found): Effect.Effect<Settled> =>
                Option.match(found, {
                  onNone: () =>
                    Effect.map(SubscriptionRef.get(latest), (current) => ({ state: current, settled: false })),
                  onSome: (current) => Effect.succeed({ state: current, settled: true }),
                })
              )
            ),
          document: node.ownerDocument,
        }

        yield* registerWebMcpToolsScoped(toolsOf(bridge))
        yield* Stream.runForEach(changes, ({ state: next }) => SubscriptionRef.set(latest, next))
      })
    )
)
