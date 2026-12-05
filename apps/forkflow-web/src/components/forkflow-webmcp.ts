import { Mount } from "@effect/ui"
import { registerWebMcpToolsScoped, textResult } from "@forkscript-website/forkscript-runtime/webmcp"
import type {
  WebMcpRealm,
  WebMcpToolDefinition,
  WebMcpToolInput,
  WebMcpToolResult,
} from "@forkscript-website/forkscript-runtime/webmcp"
import { Effect, Match, Option, Queue, Schema, Stream, SubscriptionRef } from "effect"
import type { Duration } from "effect"

import { explainEntry, ExplainTopic } from "#components/Explain"
import { askLine, sourceLines, sourceOf } from "#components/WorkflowSource"
import {
  askAt,
  askInfo,
  categoryOf,
  choiceAt,
  choiceInfo,
  extremesOf,
  invariantInfo,
  primaryOf,
  secondaryOf,
  Workflows,
} from "#domain/Catalog"
import { LedgerRow, NodeId, Scalar, WorkflowId, WorkflowIds } from "#domain/Flow"
import type { AskFrame, AuditReport, FlowMode, FlowNode, FlowSummary } from "#domain/Flow"
import type { SealCard } from "#domain/SealToken"
import { childOf, Lane, nodeOf, pathTo } from "#domain/Timeline"
import type { Session, Split } from "#domain/Timeline"

import { AppMessage } from "../AppMessage.ts"

export const AgentMode = Schema.Literals(["run", "compare", "audit"])

type Mode = typeof AgentMode.Type

const Decision = Schema.Struct({
  value: Schema.String,
  label: Schema.String,
  rationale: Schema.String,
  impact: Schema.String,
  tone: Schema.String,
  explored: Schema.Boolean,
})

const Crumb = Schema.Struct({
  nodeId: Schema.Int,
  label: Schema.String,
  choice: Schema.NullOr(Schema.String),
  current: Schema.Boolean,
})

const Figure = Schema.Struct({ label: Schema.String, value: Schema.String })

const AgentLane = Schema.Struct({
  lane: Lane,
  nodeId: Schema.Int,
  status: Schema.Literals(["paused", "finished"]),
  step: Schema.NullOr(Schema.Int),
  line: Schema.NullOr(Schema.Int),
  code: Schema.NullOr(Schema.String),
  askId: Schema.NullOr(Schema.String),
  question: Schema.NullOr(Schema.String),
  context: Schema.NullOr(Schema.String),
  decisions: Schema.Array(Decision),
  locals: Schema.Record(Schema.String, Scalar),
  ledger: Schema.Array(LedgerRow),
  figures: Schema.Array(Figure),
  statusLine: Schema.String,
  intakeRuns: Schema.Int,
  outcome: Schema.NullOr(Schema.String),
  headline: Schema.NullOr(Schema.String),
  trail: Schema.Array(Crumb),
})

export type LaneView = typeof AgentLane.Type

const AuditRule = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  statement: Schema.String,
  checked: Schema.Int,
  violations: Schema.Int,
  verdict: Schema.Literals(["proved", "violated"]),
})

const AuditRow = Schema.Struct({
  index: Schema.Int,
  decisions: Schema.Array(Schema.String),
  choices: Schema.Array(Schema.String),
  outcome: Schema.String,
  headline: Schema.String,
  primary: Schema.String,
  category: Schema.String,
  violations: Schema.Array(Schema.String),
})

const AuditView = Schema.Struct({
  verdict: Schema.Literals(["all-rules-proved", "violations-found"]),
  rules: Schema.Array(AuditRule),
  reachablePaths: Schema.Int,
  decisionsExplored: Schema.Int,
  resumes: Schema.Int,
  intakeRuns: Schema.Int,
  durationMs: Schema.Finite,
  filter: Schema.String,
  best: Schema.NullOr(Schema.Int),
  worst: Schema.NullOr(Schema.Int),
  paths: Schema.Array(AuditRow),
  pathsListed: Schema.Int,
})

const FrozenLink = Schema.Struct({
  nodeId: Schema.Int,
  origin: Schema.String,
  step: Schema.Int,
  line: Schema.Int,
  bytes: Schema.Int,
  hashLink: Schema.String,
  previewLink: Schema.String,
})

export const ForkflowWebMcpState = Schema.Struct({
  page: Schema.Literals(["workflow", "not-found"]),
  workflow: Schema.Struct({
    id: WorkflowId,
    title: Schema.String,
    lede: Schema.String,
    functionName: Schema.String,
  }),
  mode: AgentMode,
  sessionId: Schema.NullOr(Schema.String),
  live: Schema.Boolean,
  restored: Schema.Boolean,
  busy: Schema.Boolean,
  pending: Schema.Struct({
    opening: Schema.Boolean,
    stepping: Schema.Boolean,
    walking: Schema.Boolean,
    auditing: Schema.Boolean,
    sealing: Schema.Boolean,
    waking: Schema.Boolean,
  }),
  notice: Schema.NullOr(Schema.String),
  cue: Schema.NullOr(Schema.String),
  run: Schema.NullOr(AgentLane),
  compare: Schema.NullOr(
    Schema.Struct({
      forkNodeId: Schema.Int,
      scenarioOnPhone: Schema.Literals(["a", "b"]),
      a: Schema.NullOr(AgentLane),
      b: Schema.NullOr(AgentLane),
    })
  ),
  audit: Schema.NullOr(AuditView),
  freeze: Schema.Struct({
    dialogOpen: Schema.Boolean,
    request: Schema.Int,
    notice: Schema.NullOr(Schema.String),
    link: Schema.NullOr(FrozenLink),
    fullSource: Schema.Boolean,
  }),
  explain: Schema.Struct({ guideOn: Schema.Boolean, topic: Schema.NullOr(ExplainTopic) }),
})

export type WebMcpState = typeof ForkflowWebMcpState.Type

export interface ForkflowWebMcpView {
  readonly found: boolean
  readonly workflowId: WorkflowId
  readonly mode: FlowMode
  readonly session: Session | undefined
  readonly live: boolean
  readonly runId: NodeId
  readonly trailEnd: NodeId
  readonly split: Split | null
  readonly scenario: "a" | "b"
  readonly audit: AuditReport | null
  readonly auditFilter: string
  readonly opening: boolean
  readonly stepping: boolean
  readonly walking: boolean
  readonly auditing: boolean
  readonly sealing: boolean
  readonly waking: boolean
  readonly requestSeq: number
  readonly sealOpen: boolean
  readonly seal: SealCard | null
  readonly dialogNotice: string | null
  readonly notice: string | null
  readonly cue: string | null
  readonly fullSource: boolean
  readonly explainAll: boolean
  readonly explainTopic: ExplainTopic | null
}

export const agentModeOf = (mode: FlowMode): Mode => (mode === "split" ? "compare" : mode)

const flowModeOf = (mode: Mode): FlowMode => (mode === "compare" ? "split" : mode)

const AUDIT_ROWS = 60

const crumbOf = (session: Session, node: FlowNode, current: NodeId) => {
  const start = session.woken ? "Restored pause" : "Start · Intake ✓"

  const label =
    node.askId === null || node.choice === null
      ? start
      : `${askInfo(node.askId).crumb}: ${choiceInfo(node.askId, node.choice).label}`

  return { nodeId: node.id, label, choice: node.choice, current: node.id === current }
}

const figuresOf = (workflowId: WorkflowId, metrics: AskFrame["metrics"], settled: boolean) => {
  const info = Workflows[workflowId]

  return [
    { label: settled ? info.settledPrimaryLabel : info.primaryLabel, value: primaryOf(workflowId, metrics) },
    { label: info.secondaryLabel, value: secondaryOf(workflowId, metrics) },
  ]
}

const pausedLane = (session: Session, node: FlowNode, frame: AskFrame) => {
  const ask = askAt(frame)
  const line = askLine(session.workflowId, frame.askId)

  return {
    status: "paused" as const,
    step: frame.step,
    line,
    code: line > 0 ? (sourceLines(session.workflowId)[line - 1]?.trim() ?? null) : null,
    askId: frame.askId,
    question: ask.question,
    context: ask.context,
    decisions: frame.options.map((value) => {
      const info = choiceAt(frame, value)

      return {
        value,
        label: info.label,
        rationale: info.rationale,
        impact: info.impact,
        tone: info.tone,
        explored: childOf(session, node.id, value) !== undefined,
      }
    }),
    locals: frame.locals,
    ledger: frame.ledger,
    figures: figuresOf(session.workflowId, frame.metrics, false),
    statusLine: frame.metrics.status,
    intakeRuns: frame.intakeRuns,
    outcome: null,
    headline: null,
  }
}

const finishedLane = (session: Session, summary: FlowSummary) => ({
  status: "finished" as const,
  step: null,
  line: null,
  code: null,
  askId: null,
  question: null,
  context: null,
  decisions: [],
  locals: summary.facts,
  ledger: summary.ledger,
  figures: figuresOf(session.workflowId, summary.metrics, true),
  statusLine: summary.metrics.status,
  intakeRuns: summary.intakeRuns,
  outcome: summary.outcome,
  headline: summary.headline,
})

const laneViewOf = (session: Session, lane: Lane, id: NodeId, trailEnd: NodeId): LaneView | null => {
  const node = nodeOf(session, id)

  if (node === undefined) {
    return null
  }

  const body = Match.value(node.view).pipe(
    Match.tagsExhaustive({
      Paused: ({ frame }) => pausedLane(session, node, frame),
      Finished: ({ summary }) => finishedLane(session, summary),
    })
  )

  return {
    lane,
    nodeId: node.id,
    ...body,
    trail: pathTo(session, trailEnd).map((step) => crumbOf(session, step, id)),
  }
}

const auditViewOf = (workflowId: WorkflowId, report: AuditReport, filter: string) => {
  const extremes = extremesOf(workflowId, report)

  const rules = report.invariants.map((invariant) => {
    const info = invariantInfo(invariant.id)

    return {
      id: invariant.id,
      label: info.label,
      statement: info.statement,
      checked: invariant.checked,
      violations: invariant.violations,
      verdict: invariant.violations === 0 ? ("proved" as const) : ("violated" as const),
    }
  })

  return {
    verdict: rules.every((rule) => rule.verdict === "proved")
      ? ("all-rules-proved" as const)
      : ("violations-found" as const),
    rules,
    reachablePaths: report.stats.reachablePaths,
    decisionsExplored: report.stats.decisionsExplored,
    resumes: report.stats.resumes,
    intakeRuns: report.intakeRuns,
    durationMs: report.durationMs,
    filter,
    best: extremes === undefined ? null : report.paths.indexOf(extremes.best),
    worst: extremes === undefined ? null : report.paths.indexOf(extremes.worst),
    paths: report.paths.slice(0, AUDIT_ROWS).map((path, index) => ({
      index,
      decisions: path.choices.map(
        (step) => `${askInfo(step.askId).crumb}: ${choiceInfo(step.askId, step.choice).label}`
      ),
      choices: path.choices.map((step) => step.choice),
      outcome: path.outcome,
      headline: path.headline,
      primary: primaryOf(workflowId, path.metrics),
      category: categoryOf(workflowId, path, report),
      violations: path.violations,
    })),
    pathsListed: Math.min(report.paths.length, AUDIT_ROWS),
  }
}

const compareViewOf = (session: Session, split: Split, scenario: "a" | "b") => ({
  forkNodeId: split.forkId,
  scenarioOnPhone: scenario,
  a: laneViewOf(session, "a", split.a, split.a),
  b: laneViewOf(session, "b", split.b, split.b),
})

const frozenOf = (seal: SealCard | null, workflowId: WorkflowId) =>
  seal === null || seal.workflowId !== workflowId
    ? null
    : {
        nodeId: seal.nodeId,
        origin: seal.origin,
        step: seal.step,
        line: seal.line,
        bytes: seal.bytes,
        hashLink: seal.hashLink,
        previewLink: seal.previewLink,
      }

export const forkflowWebMcpStateOf = (view: ForkflowWebMcpView): WebMcpState => {
  const info = Workflows[view.workflowId]
  const { session } = view

  const pending = {
    opening: view.opening,
    stepping: view.stepping,
    walking: view.walking,
    auditing: view.auditing,
    sealing: view.sealing,
    waking: view.waking,
  }

  return {
    page: view.found ? "workflow" : "not-found",
    workflow: { id: info.id, title: info.title, lede: info.lede, functionName: info.functionName },
    mode: agentModeOf(view.mode),
    sessionId: view.live && session !== undefined ? session.sessionId : null,
    live: view.live,
    restored: session?.woken ?? false,
    busy: Object.values(pending).some(Boolean),
    pending,
    notice: view.notice,
    cue: view.cue,
    run: session === undefined ? null : laneViewOf(session, "run", view.runId, view.trailEnd),
    compare: session === undefined || view.split === null ? null : compareViewOf(session, view.split, view.scenario),
    audit: view.audit === null ? null : auditViewOf(view.workflowId, view.audit, view.auditFilter),
    freeze: {
      dialogOpen: view.sealOpen,
      request: view.requestSeq,
      notice: view.dialogNotice,
      link: frozenOf(view.seal, view.workflowId),
      fullSource: view.fullSource,
    },
    explain: { guideOn: view.explainAll, topic: view.explainTopic },
  }
}

interface Settled {
  readonly state: WebMcpState
  readonly settled: boolean
}

interface ForkflowDesk {
  readonly read: Effect.Effect<WebMcpState>
  readonly send: (message: AppMessage) => Effect.Effect<void>
  readonly settle: (done: (state: WebMcpState) => boolean, within: Duration.Input) => Effect.Effect<Settled>
}

const UI_SETTLE = "5 seconds"

const VM_SETTLE = "30 seconds"

const failure = (message: string): WebMcpToolResult => textResult(message, true)

const stateResult = (settled: Settled, extra: Readonly<Record<string, string | null>> = {}): WebMcpToolResult =>
  textResult({ settled: settled.settled, ...extra, state: settled.state })

const decodeInput =
  <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) =>
  (input: WebMcpToolInput) =>
    Schema.decodeUnknownEffect(schema)(input)

const runTool = (program: Effect.Effect<WebMcpToolResult, Schema.SchemaError>): Promise<WebMcpToolResult> =>
  Effect.runPromise(program.pipe(Effect.catchTag("SchemaError", (invalid) => Effect.succeed(failure(invalid.message)))))

const laneOf = (state: WebMcpState, lane: Lane): LaneView | null =>
  Match.value(lane).pipe(
    Match.when("run", () => state.run),
    Match.when("a", () => state.compare?.a ?? null),
    Match.when("b", () => state.compare?.b ?? null),
    Match.exhaustive
  )

const trailChoices = (view: LaneView | null): readonly (string | null)[] =>
  view === null ? [] : view.trail.slice(1).map((crumb) => crumb.choice)

const sameChoices = (left: readonly (string | null)[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((choice, index) => choice === right[index])

const freshSession = (before: WebMcpState, workflowId: WorkflowId) => (state: WebMcpState) =>
  state.workflow.id === workflowId && state.sessionId !== null && state.sessionId !== before.sessionId && !state.busy

const conceptTopic = (mode: Mode): ExplainTopic =>
  Match.value(mode).pipe(
    Match.when("run", () => "decision-prompt" as const),
    Match.when("compare", () => "compare-branches" as const),
    Match.when("audit", () => "policy-verification" as const),
    Match.exhaustive
  )

const topicModes = (topic: ExplainTopic): readonly Mode[] =>
  Match.value(topic).pipe(
    Match.withReturnType<readonly Mode[]>(),
    Match.when("freeze-url", () => ["run", "compare", "audit"]),
    Match.when("intake", () => ["run", "compare"]),
    Match.whenOr("decision-prompt", "audit-ledger", "workflow-source", "frame-locals", () => ["run"]),
    Match.whenOr("compare-branches", "dual-inspector", () => ["compare"]),
    Match.whenOr("policy-verification", "audit-metrics", "reachable-paths", () => ["audit"]),
    Match.exhaustive
  )

const entryText = (topic: ExplainTopic, workflowId: WorkflowId) => {
  const entry = explainEntry(topic, workflowId)

  return {
    topic,
    badge: entry.badge,
    title: entry.title,
    short: entry.short,
    whatYouSee: entry.what,
    howForkScriptDoesIt: entry.forkscript,
    tryThis: entry.tryThis,
  }
}

const StateInput = Schema.Struct({ includeSource: Schema.optionalKey(Schema.Boolean) })

const WorkflowInput = Schema.Struct({ workflowId: WorkflowId, fresh: Schema.optionalKey(Schema.Boolean) })

const ModeInput = Schema.Struct({
  mode: AgentMode,
  auditPath: Schema.optionalKey(Schema.Int),
  bestVsWorst: Schema.optionalKey(Schema.Boolean),
})

const DecisionInput = Schema.Struct({
  action: Schema.optionalKey(Schema.Literals(["choose", "rewind", "restart", "diverge"])),
  choice: Schema.optionalKey(Schema.String),
  lane: Schema.optionalKey(Lane),
  nodeId: Schema.optionalKey(NodeId),
})

const FreezeInput = Schema.Struct({
  action: Schema.optionalKey(Schema.Literals(["freeze", "restore", "close", "source"])),
  lane: Schema.optionalKey(Lane),
  link: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))),
  fullSource: Schema.optionalKey(Schema.Boolean),
})

const ExplainInput = Schema.Struct({
  topic: Schema.optionalKey(ExplainTopic),
  open: Schema.optionalKey(Schema.Boolean),
})

const defaultLane = (state: WebMcpState): Lane =>
  state.mode === "compare" ? (state.compare?.scenarioOnPhone ?? "a") : "run"

const getStateTool = Effect.fn("ForkflowWebMcp.getState")(function* getState(
  desk: ForkflowDesk,
  input: WebMcpToolInput
) {
  const { includeSource = false } = yield* decodeInput(StateInput)(input)
  const state = yield* desk.read

  return textResult({
    state,
    teaching: {
      workflow: `${state.workflow.title}: ${state.workflow.lede}. The page runs ${state.workflow.functionName}(flow), a straight-line TypeScript function, inside the ForkScript VM; every flow.ask(...) suspends it as a live continuation.`,
      concept: entryText(conceptTopic(state.mode), state.workflow.id),
    },
    workflows: WorkflowIds.map((id) => ({ id, title: Workflows[id].title, lede: Workflows[id].lede })),
    source: includeSource ? sourceOf(state.workflow.id) : null,
  })
})

const selectWorkflowTool = Effect.fn("ForkflowWebMcp.selectWorkflow")(function* selectWorkflow(
  desk: ForkflowDesk,
  input: WebMcpToolInput
) {
  const { fresh = false, workflowId } = yield* decodeInput(WorkflowInput)(input)
  const before = yield* desk.read
  const restart = fresh || (before.workflow.id === workflowId && before.page === "workflow")

  yield* desk.send(restart ? AppMessage.ClickedStartFresh() : AppMessage.SelectedWorkflowTab({ value: workflowId }))

  return stateResult(yield* desk.settle(freshSession(before, workflowId), VM_SETTLE))
})

const modeReady = (mode: Mode) => (state: WebMcpState) =>
  state.mode === mode &&
  !state.busy &&
  Match.value(mode).pipe(
    Match.when("run", () => state.run !== null),
    Match.when("compare", () => state.compare !== null),
    Match.when("audit", () => state.audit !== null || state.notice !== null),
    Match.exhaustive
  )

const openAuditPath = Effect.fn("ForkflowWebMcp.openAuditPath")(function* openAuditPath(
  desk: ForkflowDesk,
  before: WebMcpState,
  index: number
) {
  const row = before.audit?.paths[index]

  if (row === undefined) {
    return failure(
      before.audit === null
        ? "No verified audit is available yet. Call forkflow_set_mode with mode audit first, then pick a path index from state.audit.paths."
        : `No audit path ${index}. Valid indices are 0 to ${before.audit.pathsListed - 1}.`
    )
  }

  yield* desk.send(AppMessage.ClickedInspectPath({ index }))

  const settled = yield* desk.settle(
    (state) => state.mode === "run" && !state.busy && sameChoices(trailChoices(state.run), row.choices),
    VM_SETTLE
  )

  return stateResult(settled, { opened: row.decisions.join(" → ") })
})

const compareExtremes = Effect.fn("ForkflowWebMcp.compareExtremes")(function* compareExtremes(
  desk: ForkflowDesk,
  before: WebMcpState
) {
  const best = before.audit?.best ?? null
  const row = best === null ? undefined : before.audit?.paths[best]

  if (row === undefined) {
    return failure(
      "Best vs. worst needs a verified audit. Call forkflow_set_mode with mode audit first, then ask again."
    )
  }

  yield* desk.send(AppMessage.ClickedCompareExtremes())

  const settled = yield* desk.settle(
    (state) =>
      state.mode === "compare" && !state.busy && sameChoices(trailChoices(state.compare?.a ?? null), row.choices),
    VM_SETTLE
  )

  return stateResult(settled)
})

const setModeTool = Effect.fn("ForkflowWebMcp.setMode")(function* setMode(desk: ForkflowDesk, input: WebMcpToolInput) {
  const { auditPath, bestVsWorst = false, mode } = yield* decodeInput(ModeInput)(input)
  const before = yield* desk.read

  if (auditPath !== undefined && mode !== "run") {
    return failure("auditPath opens a verified path in the Run, so it needs mode run.")
  }

  if (bestVsWorst && mode !== "compare") {
    return failure("bestVsWorst walks the best and worst verified paths into Fork & Compare, so it needs mode compare.")
  }

  if (auditPath !== undefined) {
    return yield* openAuditPath(desk, before, auditPath)
  }

  if (bestVsWorst) {
    return yield* compareExtremes(desk, before)
  }

  yield* desk.send(AppMessage.ToggledModeGroup({ value: [flowModeOf(mode)] }))

  return stateResult(yield* desk.settle(modeReady(mode), VM_SETTLE))
})

const choose = Effect.fn("ForkflowWebMcp.choose")(function* choose(
  desk: ForkflowDesk,
  before: WebMcpState,
  lane: Lane,
  choice: string | undefined
) {
  const view = laneOf(before, lane)

  if (view === null || view.status === "finished") {
    return failure(
      view === null
        ? `Lane ${lane} is not on screen. In Run use lane run; in Fork & Compare use lane a or b.`
        : `Lane ${lane} has finished (${view.outcome ?? "done"}). Rewind with action rewind and a nodeId from its trail, or restart.`
    )
  }

  const options = view.decisions.map((decision) => decision.value)

  if (choice === undefined || !options.includes(choice)) {
    return failure(`Pick one of the paused decisions for lane ${lane}: ${options.join(", ")}.`)
  }

  yield* desk.send(AppMessage.PickedChoice({ lane, choice }))

  const settled = yield* desk.settle(
    (state) => !state.busy && (laneOf(state, lane)?.nodeId !== view.nodeId || state.notice !== before.notice),
    VM_SETTLE
  )

  return stateResult(settled, { chose: choice, at: view.question })
})

const rewind = Effect.fn("ForkflowWebMcp.rewind")(function* rewind(
  desk: ForkflowDesk,
  before: WebMcpState,
  lane: Lane,
  nodeId: NodeId | undefined
) {
  const view = laneOf(before, lane)
  const crumbs = view?.trail ?? []

  if (nodeId === undefined || !crumbs.some((crumb) => crumb.nodeId === nodeId)) {
    return failure(
      `Rewind needs a nodeId from lane ${lane}'s trail: ${crumbs.map((crumb) => `${crumb.nodeId} (${crumb.label})`).join(", ")}.`
    )
  }

  yield* desk.send(AppMessage.PickedCrumb({ lane, id: nodeId }))

  return stateResult(yield* desk.settle((state) => laneOf(state, lane)?.nodeId === nodeId, UI_SETTLE))
})

const diverge = Effect.fn("ForkflowWebMcp.diverge")(function* diverge(desk: ForkflowDesk, before: WebMcpState) {
  const { compare } = before

  if (before.mode !== "compare" || compare === null || compare.a?.nodeId !== compare.b?.nodeId) {
    return failure(
      "Diverge needs Fork & Compare with both scenarios still on the fork. Switch with forkflow_set_mode, or rewind both lanes to the fork first."
    )
  }

  yield* desk.send(AppMessage.ClickedAutoDiverge())

  const settled = yield* desk.settle(
    (state) => !state.busy && state.compare !== null && state.compare.a?.nodeId !== state.compare.b?.nodeId,
    VM_SETTLE
  )

  return stateResult(settled)
})

const submitDecisionTool = Effect.fn("ForkflowWebMcp.submitDecision")(function* submitDecision(
  desk: ForkflowDesk,
  input: WebMcpToolInput
) {
  const { action = "choose", choice, lane, nodeId } = yield* decodeInput(DecisionInput)(input)
  const before = yield* desk.read

  if (before.page !== "workflow") {
    return failure("No workflow is open. Call forkflow_select_workflow first.")
  }

  if (before.mode === "audit" && (action === "choose" || action === "rewind")) {
    return failure(
      "Verify Rules shows every path at once. Switch to run or compare with forkflow_set_mode (or open a verified path with auditPath) before deciding."
    )
  }

  const target = lane ?? defaultLane(before)

  return yield* Match.value(action).pipe(
    Match.when("choose", () => choose(desk, before, target, choice)),
    Match.when("rewind", () => rewind(desk, before, target, nodeId)),
    Match.when("diverge", () => diverge(desk, before)),
    Match.when("restart", () =>
      Effect.flatMap(desk.send(AppMessage.ClickedStartFresh()), () =>
        Effect.map(desk.settle(freshSession(before, before.workflow.id), VM_SETTLE), (settled) => stateResult(settled))
      )
    ),
    Match.exhaustive
  )
})

const freezeLink = Effect.fn("ForkflowWebMcp.freezeLink")(function* freezeLink(
  desk: ForkflowDesk,
  before: WebMcpState,
  lane: Lane
) {
  const view = laneOf(before, lane)

  if (!before.live) {
    return failure("The workflow is still opening. Try again in a moment.")
  }

  if (before.mode !== "audit" && (view === null || view.status === "finished")) {
    return failure(`Lane ${lane} has nothing paused to freeze. Rewind a step first.`)
  }

  yield* desk.send(AppMessage.RequestedSeal({ lane }))

  const settled = yield* desk.settle(
    (state) =>
      state.freeze.request > before.freeze.request &&
      !state.pending.sealing &&
      (state.freeze.link !== null || state.freeze.notice !== null),
    VM_SETTLE
  )

  const { link } = settled.state.freeze

  return link === null
    ? failure(settled.state.freeze.notice ?? "The freeze did not finish.")
    : textResult({
        settled: settled.settled,
        link,
        explain:
          "hashLink keeps the frozen continuation in the #save= fragment, so it wakes entirely in the browser; previewLink uses ?save= so the server can render a preview first. Either one resumes at the same paused line with intake not replayed.",
        state: settled.state,
      })
})

const restoreLink = Effect.fn("ForkflowWebMcp.restoreLink")(function* restoreLink(
  desk: ForkflowDesk,
  before: WebMcpState,
  link: string | undefined
) {
  if (link === undefined) {
    return failure("Restore needs link: a #save= or ?save= URL, or a bare FRKSEAL1 token.")
  }

  yield* desk.send(AppMessage.RequestedWakeSealDialog({ text: link }))

  const settled = yield* desk.settle(
    (state) =>
      state.freeze.request > before.freeze.request &&
      !state.pending.waking &&
      !state.pending.opening &&
      (state.sessionId === before.sessionId ? state.freeze.notice !== null : state.mode === "run"),
    VM_SETTLE
  )

  return settled.state.sessionId === before.sessionId
    ? failure(settled.state.freeze.notice ?? "The link did not restore.")
    : stateResult(settled)
})

const toggleSource = Effect.fn("ForkflowWebMcp.toggleSource")(function* toggleSource(
  desk: ForkflowDesk,
  before: WebMcpState,
  fullSource: boolean | undefined
) {
  const target = fullSource ?? !before.freeze.fullSource

  if (target !== before.freeze.fullSource) {
    yield* desk.send(AppMessage.ClickedSourceToggle())
  }

  return stateResult(yield* desk.settle((state) => state.freeze.fullSource === target, UI_SETTLE))
})

const freezeTool = Effect.fn("ForkflowWebMcp.freeze")(function* freeze(desk: ForkflowDesk, input: WebMcpToolInput) {
  const { action = "freeze", fullSource, lane, link } = yield* decodeInput(FreezeInput)(input)
  const before = yield* desk.read

  return yield* Match.value(action).pipe(
    Match.when("freeze", () => freezeLink(desk, before, lane ?? defaultLane(before))),
    Match.when("restore", () => restoreLink(desk, before, link)),
    Match.when("source", () => toggleSource(desk, before, fullSource)),
    Match.when("close", () =>
      Effect.flatMap(desk.send(AppMessage.RequestedCloseSealDialog()), () =>
        Effect.map(
          desk.settle((state) => !state.freeze.dialogOpen, UI_SETTLE),
          (settled) => stateResult(settled)
        )
      )
    ),
    Match.exhaustive
  )
})

const setGuide = Effect.fn("ForkflowWebMcp.setGuide")(function* setGuide(
  desk: ForkflowDesk,
  before: WebMcpState,
  open: boolean | undefined
) {
  const target = open ?? !before.explain.guideOn

  if (target !== before.explain.guideOn) {
    yield* desk.send(AppMessage.ToggledExplainAll())
  }

  const settled = yield* desk.settle((state) => state.explain.guideOn === target, UI_SETTLE)
  const { mode, workflow } = settled.state

  return textResult({
    settled: settled.settled,
    guideOn: settled.state.explain.guideOn,
    guide: ExplainTopic.literals
      .filter((topic) => topicModes(topic).includes(mode))
      .map((topic) => entryText(topic, workflow.id)),
    explain: settled.state.explain,
  })
})

const setTopic = Effect.fn("ForkflowWebMcp.setTopic")(function* setTopic(
  desk: ForkflowDesk,
  before: WebMcpState,
  topic: ExplainTopic,
  open: boolean
) {
  const homes = topicModes(topic)
  const home = homes[0] ?? "run"

  if (open && !homes.includes(before.mode)) {
    yield* desk.send(AppMessage.ToggledModeGroup({ value: [flowModeOf(home)] }))
    yield* desk.settle(modeReady(home), VM_SETTLE)
  }

  yield* desk.send(
    open
      ? AppMessage.OpenedExplain({ topic, slot: topic === "freeze-url" ? "strip" : "main" })
      : AppMessage.ClosedExplain()
  )

  const settled = yield* desk.settle(
    (state) => (open ? state.explain.topic === topic : state.explain.topic === null),
    UI_SETTLE
  )

  return textResult({
    settled: settled.settled,
    open,
    content: entryText(topic, settled.state.workflow.id),
    explain: settled.state.explain,
    mode: settled.state.mode,
  })
})

const explainTool = Effect.fn("ForkflowWebMcp.explain")(function* explain(desk: ForkflowDesk, input: WebMcpToolInput) {
  const { open, topic } = yield* decodeInput(ExplainInput)(input)
  const before = yield* desk.read

  return topic === undefined ? yield* setGuide(desk, before, open) : yield* setTopic(desk, before, topic, open ?? true)
})

const laneSchema = { type: "string", enum: ["run", "a", "b"] } as const

export const forkflowTools = (desk: ForkflowDesk): readonly WebMcpToolDefinition[] => [
  {
    name: "forkflow_get_state",
    title: "Read the ForkFlow page",
    description:
      'Read what the viewer sees in ForkFlow: three straight-line TypeScript business workflows (tax-return, spend-approval, dunning-recovery) running in a ForkScript VM, where every flow.ask(...) suspends the function as a live continuation. Returns the active workflow, the mode ("run" = Ledger Run, "compare" = Fork & Compare, "audit" = Verify Rules), and for each visible lane the paused step, source line and code, question, the decisions it accepts (value, label, rationale, impact, whether already explored), the frame locals captured at that pause, the audit ledger rows, headline figures, intake run count, and the rewind trail with node ids. In audit mode it also returns the policy verdict, each rule with its checked and violation counts, search metrics, and the reachable paths. Also returns freeze/restore state, the explain guide state, a short teaching note for the current mode, and the workflow list. Pass includeSource: true to also get the full workflow source. Call this first and after every change.',
    annotations: { readOnlyHint: true, idempotentHint: true },
    inputSchema: {
      type: "object",
      properties: { includeSource: { type: "boolean", description: "Include the workflow's full TypeScript source." } },
      additionalProperties: false,
    },
    execute: (input) => runTool(getStateTool(desk, input)),
  },
  {
    name: "forkflow_select_workflow",
    title: "Open a workflow",
    description:
      "Switch the page to another workflow (tax-return, spend-approval or dunning-recovery), closing the current session and opening a fresh one at its first pause in the current mode. Selecting the workflow already on screen, or passing fresh: true, starts that workflow over from a brand-new session (dropping rewinds, forks and any restored link). Waits until the new session is open and returns the new state.",
    annotations: { destructiveHint: true },
    inputSchema: {
      type: "object",
      properties: {
        workflowId: { type: "string", enum: [...WorkflowIds] },
        fresh: { type: "boolean", description: "Restart even when this workflow is already open." },
      },
      required: ["workflowId"],
      additionalProperties: false,
    },
    execute: (input) => runTool(selectWorkflowTool(desk, input)),
  },
  {
    name: "forkflow_set_mode",
    title: "Switch Run, Fork & Compare, or Verify Rules",
    description:
      'Switch the page\'s mode, keeping the live session: "run" (the Ledger Run: one paused decision, its source line, locals and ledger), "compare" (Fork & Compare: two scenarios resumed from copies of the same paused continuation, side by side with a live delta), or "audit" (Verify Rules: the same function driven by an exhaustive search handler that proves every policy rule on every reachable path). Waits for the mode to be ready (in audit mode, for the verification report). With mode run and auditPath (an index from state.audit.paths) it walks the live VM along that verified path into the Run, like the row\'s Open in Run button. With mode compare and bestVsWorst: true it walks the best and worst verified paths into the two scenarios.',
    annotations: { idempotentHint: true },
    inputSchema: {
      type: "object",
      properties: {
        mode: { type: "string", enum: ["run", "compare", "audit"] },
        auditPath: {
          type: "integer",
          minimum: 0,
          description: "Open this verified path (state.audit.paths[].index) in the Run.",
        },
        bestVsWorst: { type: "boolean", description: "Compare the best and worst verified paths side by side." },
      },
      required: ["mode"],
      additionalProperties: false,
    },
    execute: (input) => runTool(setModeTool(desk, input)),
  },
  {
    name: "forkflow_submit_decision",
    title: "Answer, rewind or restart the paused workflow",
    description:
      'Act on the suspended workflow like the viewer would. action "choose" (the default) resumes the paused flow.ask(...) in a lane with one of its decisions (state.<lane>.decisions[].value); a decision already explored is an instant jump, a new one resumes the continuation in the VM. action "rewind" jumps a lane back to a node of its trail (nodeId from state.run.trail or state.compare.a/b.trail) without replaying anything. action "restart" opens a brand-new session of the same workflow. action "diverge" (Fork & Compare only, both scenarios on the fork) sends the first option down scenario A and the last down scenario B. lane is "run" in Run mode and "a" or "b" in Fork & Compare (defaults to the visible one). Waits for the VM and returns the new state.',
    annotations: { destructiveHint: false },
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["choose", "rewind", "restart", "diverge"] },
        choice: { type: "string", description: "A decision value from the lane's decisions." },
        lane: laneSchema,
        nodeId: { type: "integer", minimum: 0, description: "For rewind: a trail node id." },
      },
      additionalProperties: false,
    },
    execute: (input) => runTool(submitDecisionTool(desk, input)),
  },
  {
    name: "forkflow_freeze_url",
    title: "Freeze or restore a paused continuation",
    description:
      'action "freeze" (the default) serializes the paused continuation a lane shows (call stack, locals and ledger) into a portable FRKSEAL1 token, opens the Freeze dialog, and returns its #save= link (wakes in the browser) and ?save= link (server preview), plus size, step and line. lane defaults to the visible lane; in Verify Rules it freezes the audit root. action "restore" wakes a pasted link or bare token in a fresh session, mid-workflow, without replaying intake, and switches to Run. action "close" closes the dialog. action "source" shows or hides the full workflow source under the Run (fullSource true/false, omitted to flip).',
    annotations: { destructiveHint: false },
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["freeze", "restore", "close", "source"] },
        lane: laneSchema,
        link: { type: "string", minLength: 1, description: "For restore: a #save= or ?save= link, or a token." },
        fullSource: { type: "boolean", description: "For source: show (true) or hide (false) the full source." },
      },
      additionalProperties: false,
    },
    execute: (input) => runTool(freezeTool(desk, input)),
  },
  {
    name: "forkflow_toggle_explain",
    title: "Show an explanation",
    description:
      'Teach with the page\'s own guidance. With no topic, turn the top-bar "? Explain" guide on or off (omit open to flip it) and get every callout for the current mode. With a topic, open (or with open: false close) that inline ? popover and get its text: what the viewer sees, how ForkScript does it, and something to try. Topics: intake, freeze-url, decision-prompt, audit-ledger, workflow-source, frame-locals (Run); compare-branches, dual-inspector (Fork & Compare); policy-verification, audit-metrics, reachable-paths (Verify Rules). Opening a topic from another mode switches to that mode first.',
    annotations: { idempotentHint: true },
    inputSchema: {
      type: "object",
      properties: {
        topic: { type: "string", enum: [...ExplainTopic.literals] },
        open: { type: "boolean" },
      },
      additionalProperties: false,
    },
    execute: (input) => runTool(explainTool(desk, input)),
  },
]

const deskOf = (
  latest: SubscriptionRef.SubscriptionRef<WebMcpState>,
  send: (message: AppMessage) => Effect.Effect<void>
): ForkflowDesk => ({
  read: SubscriptionRef.get(latest),
  send,
  settle: (done, within) =>
    SubscriptionRef.changes(latest).pipe(
      Stream.filter(done),
      Stream.runHead,
      Effect.timeoutOption(within),
      Effect.map(Option.flatten),
      Effect.flatMap((found): Effect.Effect<Settled> =>
        Option.match(found, {
          onNone: () => Effect.map(SubscriptionRef.get(latest), (state) => ({ state, settled: false })),
          onSome: (state) => Effect.succeed({ state, settled: true }),
        })
      )
    ),
})

export const serveForkflowWebMcp = Effect.fn("ForkflowWebMcp.serve")(function* serve(
  initial: WebMcpState,
  changes: Stream.Stream<WebMcpState>,
  send: (message: AppMessage) => Effect.Effect<void>,
  realm: WebMcpRealm = globalThis
) {
  const latest = yield* SubscriptionRef.make(initial)

  yield* Effect.forkScoped(Stream.runForEach(changes, (next) => SubscriptionRef.set(latest, next)))

  return yield* registerWebMcpToolsScoped(forkflowTools(deskOf(latest, send)), realm)
})

export const ForkflowWebMcp = Mount.makeStream(
  "ForkflowWebMcp",
  { args: { state: ForkflowWebMcpState } },
  (_node: HTMLElement, { state }, changes) =>
    Stream.callback<AppMessage>((queue) =>
      serveForkflowWebMcp(state, changes.pipe(Stream.map((next) => next.state)), (message) =>
        Effect.asVoid(Queue.offer(queue, message))
      )
    )
)
