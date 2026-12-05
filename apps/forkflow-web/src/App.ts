import { Command, Component, Head, Router, Subscription, UiStruct } from "@effect/ui"
import { Tabs, ToggleGroup } from "@effect/ui-kit"
import { Html, HtmlHead, HtmlSubscription } from "@effect/ui/html"
import { Effect, Option, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"

import { DemosLink, isPlainClick, loadDemos } from "#components/DemosLink"
import { ExplainBanner, ExplainButton, ExplainCallout, ExplainTopic } from "#components/Explain"
import { ForkflowWebMcp, forkflowWebMcpStateOf, type WebMcpState } from "#components/forkflow-webmcp"
import { ForkFlowMark } from "#components/Mark"
import { DialogNotice, SealDialog } from "#components/SealDialog"
import {
  askCallSpan,
  askCount,
  askLine,
  callLines,
  sourceLines,
  sourceWindow,
  tokenize,
} from "#components/WorkflowSource"
import {
  askAt,
  askInfo,
  categoryOf,
  choiceAt,
  choiceInfo,
  deltaOf,
  extremesOf,
  formatFigure,
  invariantInfo,
  kilobytes,
  money,
  plural,
  primaryOf,
  secondaryOf,
  signedMoney,
  type WorkflowInfo,
  Workflows,
} from "#domain/Catalog"
import {
  type AskFrame,
  type AuditPath,
  AuditReport,
  type FlowMode,
  type FlowNode,
  type FlowSummary,
  type InitialState,
  type LedgerRow,
  type Metrics,
  NodeId,
  SessionId,
  WorkflowId,
  WorkflowIds,
} from "#domain/Flow"
import { parseSaveInput, parseSaveLink, saveHash, SealCard, saveSearch, sealInfo, SealToken } from "#domain/SealToken"
import {
  branchCount,
  childOf,
  commonAncestor,
  Lane,
  nearestPaused,
  nodeOf,
  pathTo,
  rootId,
  type Session,
  Session as SessionSchema,
  Split,
  withNodes,
} from "#domain/Timeline"

import { AppMessage, WalkTarget } from "./AppMessage.ts"
import { InitialWorkflowState } from "./queries/InitialWorkflowState.ts"
import { AppRoute, type FlowSearch, hasMalformedSave, saveTokenOf, searchOfRoute, sessionKeyOf } from "./routes.ts"
import { FlowVm } from "./services/FlowVm.ts"
import { SaveLinks } from "./services/SaveLinks.ts"

// ---------------------------------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------------------------------

/**
 * Opens a workflow's live session in the VM, or wakes a `?save=` token for it. A newer open interrupts an older one;
 * `request` names the open, so a late answer is recognised.
 */
export class OpenSession extends Command.Service<OpenSession>()("forkflow/OpenSession", {
  args: { workflowId: WorkflowId, token: Schema.NullOr(SealToken), request: Schema.Int },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* FlowVm
      return ({ request, token, workflowId }) =>
        vm.openSession(workflowId, Option.fromNullishOr(token)).pipe(
          Effect.match({
            onSuccess: (session) => AppMessage.SucceededOpenSession({ request, session }),
            onFailure: (error) => AppMessage.FailedOpenSession({ request, message: error.message }),
          })
        )
    })
  )
}

/** Resumes a paused `flow.ask(...)` with one choice. Decisions run one at a time, in the order they were made. */
export class StepChoice extends Command.Service<StepChoice>()("forkflow/StepChoice", {
  args: { sessionId: SessionId, from: NodeId, choice: Schema.String, lane: Lane },
  success: AppMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* FlowVm
      return ({ choice, from, lane, sessionId }) =>
        vm.step(sessionId, from, choice).pipe(
          Effect.match({
            onSuccess: (node) => AppMessage.SucceededStepChoice({ sessionId, lane, node }),
            onFailure: (error) => AppMessage.FailedStepChoice({ sessionId, message: error.message }),
          })
        )
    })
  )
}

/** Steps along audit paths from the session's root: decisions already taken are jumps, the rest are resumes. */
export class WalkPaths extends Command.Service<WalkPaths>()("forkflow/WalkPaths", {
  args: {
    sessionId: SessionId,
    from: NodeId,
    paths: Schema.Array(Schema.Array(Schema.String)),
    target: WalkTarget,
  },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* FlowVm
      return ({ from, paths, sessionId, target }) =>
        vm.walk(sessionId, from, paths).pipe(
          Effect.match({
            onSuccess: (walked) => AppMessage.SucceededWalkPaths({ sessionId, target, paths: walked }),
            onFailure: (error) => AppMessage.FailedWalkPaths({ sessionId, message: error.message }),
          })
        )
    })
  )
}

/**
 * Audits every reachable path from the live session's root (node 0): the workflow's start, or the mid-workflow pause a
 * save woke, so the paths it reports step from the very continuation Inspect in Ledger walks from.
 */
export class AuditSession extends Command.Service<AuditSession>()("forkflow/AuditSession", {
  args: { sessionId: SessionId },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* FlowVm
      return ({ sessionId }) =>
        vm.audit(sessionId, rootId).pipe(
          Effect.match({
            onSuccess: (report) => AppMessage.SucceededAuditSession({ sessionId, report }),
            onFailure: (error) => AppMessage.FailedAuditSession({ sessionId, message: error.message }),
          })
        )
    })
  )
}

/** Seals a paused node into a `FRKSEAL1` token and works out its links. */
export class SealNode extends Command.Service<SealNode>()("forkflow/SealNode", {
  args: {
    sessionId: SessionId,
    request: Schema.Int,
    nodeId: NodeId,
    workflowId: WorkflowId,
    askId: Schema.String,
    step: Schema.Int,
    line: Schema.Int,
    origin: Schema.String,
  },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* FlowVm
      const links = yield* SaveLinks
      return ({ askId, line, nodeId, origin, request, sessionId, step, workflowId }) =>
        vm.seal(sessionId, nodeId).pipe(
          Effect.flatMap((token) =>
            Effect.map(links.pageUrl, (page) => {
              const info = sealInfo(token)
              return AppMessage.SucceededSealNode({
                sessionId,
                request,
                seal: {
                  token,
                  nodeId,
                  magic: info.magic,
                  bytes: info.bytes,
                  workflowId,
                  askId,
                  step,
                  line,
                  origin,
                  hashLink: `${page}${saveHash(token, workflowId)}`,
                  previewLink: `${page}${saveSearch(token, workflowId)}`,
                },
              })
            })
          ),
          Effect.catch((error) =>
            Effect.succeed(AppMessage.FailedSealNode({ sessionId, request, message: error.message }))
          )
        )
    })
  )
}

/** Wakes pasted text (a save link or a bare token) in a fresh session of whichever workflow it was sealed in. */
export class WakeSave extends Command.Service<WakeSave>()("forkflow/WakeSave", {
  args: { text: Schema.String, request: Schema.Int },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* FlowVm
      return ({ request, text }) =>
        parseSaveInput(text).pipe(
          Effect.flatMap((link) => vm.wake(link.token, link.workflowId)),
          Effect.match({
            onSuccess: (session) => AppMessage.SucceededWakeSave({ request, session }),
            onFailure: (error) => AppMessage.FailedWakeSave({ request, message: error.message }),
          })
        )
    })
  )
}

/** Closes a session the page no longer shows, aborting its continuations. */
export class CloseSession extends Command.Service<CloseSession>()("forkflow/CloseSession", {
  args: { sessionId: SessionId },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* FlowVm
      return ({ sessionId }) => vm.closeSession(sessionId)
    })
  )
}

/** Copies a link or token to the clipboard. */
export class CopyText extends Command.Service<CopyText>()("forkflow/CopyText", {
  args: { text: Schema.String, what: Schema.String },
  success: AppMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const links = yield* SaveLinks
      return ({ text, what }) =>
        Effect.map(links.copy(text), (copied) => AppMessage.CompletedCopyText({ what, copied }))
    })
  )
}

/** Reads the page's hash, where a `#save=` link carries its token. */
export class ReadSaveLink extends Command.Service<ReadSaveLink>()("forkflow/ReadSaveLink", {
  success: AppMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const links = yield* SaveLinks
      return () => Effect.map(links.readHash, (hash) => AppMessage.CompletedReadSaveLink({ hash }))
    })
  )
}

/** Removes a `#save=` link from the address bar once it has been read. */
export class ClearSaveLink extends Command.Service<ClearSaveLink>()("forkflow/ClearSaveLink", {}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const links = yield* SaveLinks
      return () => links.clearHash
    })
  )
}

const navigate = (search: FlowSearch) => Router.push(AppRoute, AppRoute.Flow({ search })).pipe(Command.asNoop)

// ---------------------------------------------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------------------------------------------

export const AppProps = Schema.Struct({ route: AppRoute })
export type AppProps = typeof AppProps.Type

export const AuditFilter = Schema.Literals(["all", "optimal", "risk"])
export type AuditFilter = typeof AuditFilter.Type

export const Scenario = Schema.Literals(["a", "b"])

export const BrokenSave = Schema.Literals(["fresh", "kept"])
export type BrokenSave = typeof BrokenSave.Type
export type Scenario = typeof Scenario.Type

/** The audit of a live session's root, by the session it was made in. */
export const LiveAudit = Schema.Struct({ sessionId: SessionId, report: AuditReport })
export type LiveAudit = typeof LiveAudit.Type

/**
 * The page's state. The VM holds the live continuations; the page holds the nodes the VM reported, which node each
 * folio shows, and the dialog's state.
 */
export const AppModel = Schema.Struct({
  route: AppRoute,
  workflowId: WorkflowId,
  mode: Schema.Literals(["run", "split", "audit"]),
  /** What the open session was opened for (see `sessionKeyOf`): a route with the same key keeps it. */
  sessionKey: Schema.String,
  session: Schema.NullOr(SessionSchema),
  /**
   * Whether the session's root is a save the visitor pasted or followed as a `#save=` link: a mid-workflow pause the
   * route (and so the `initial` query's audit) knows nothing about.
   */
  pastedRoot: Schema.Boolean,
  /** The audit of the live session's root, once the VM reported it. */
  liveAudit: Schema.NullOr(LiveAudit),
  auditing: Schema.Boolean,
  /** The node the Ledger Run shows. */
  runId: NodeId,
  /** The deepest node of the Ledger Run's trail, so the crumbs past a rewind stay clickable. */
  trailEnd: NodeId,
  split: Schema.NullOr(Split),
  /** The scenario a narrow screen shows. */
  scenario: Scenario,
  requestSeq: Schema.Int,
  opening: Schema.NullOr(Schema.Int),
  /** Decisions sent to the VM and not answered yet. */
  stepping: Schema.Int,
  walking: Schema.Boolean,
  auditFilter: AuditFilter,
  fullSource: Schema.Boolean,
  sealOpen: Schema.Boolean,
  /** The seal in flight, by its request; a seal answered for another request is stale. */
  sealing: Schema.NullOr(Schema.Int),
  seal: Schema.NullOr(SealCard),
  /** The wake in flight, by its request. */
  waking: Schema.NullOr(Schema.Int),
  /** Bumped by every successful wake, so the dialog starts empty again. */
  wakes: Schema.Int,
  dialogNotice: Schema.NullOr(DialogNotice),
  notice: Schema.NullOr(Schema.String),
  /**
   * A malformed `#save=` link the page read, by what it kept: on the first load (`"fresh"`) the fresh workflow underneath
   * stays open; pasted later (`"kept"`) the visitor's current session and step stay exactly as they were.
   */
  brokenSave: Schema.NullOr(BrokenSave),
  /** Whether the top-bar `? Explain` guided overlay mode is active. */
  explainAll: Schema.Boolean,
  /** Which inline `?` contextual popover is currently open, if any. */
  explainTopic: Schema.NullOr(ExplainTopic),
  /** Which button slot opened `explainTopic` (distinguishes desktop strip vs mobile footer for Freeze/Restore). */
  explainSlot: Schema.String,
})
export type AppModel = typeof AppModel.Type

/** The request the first open of a page uses: `init` and `restore` agree on it. */
const firstRequest = 0

/** The open `init` starts for a route: a workflow page opens its session, the 404 opens nothing. */
const firstOpening = (route: AppRoute): number | null => (route._tag === "Flow" ? firstRequest : null)

const AppDef = Html.component({
  name: "App",
  props: AppProps,
  model: AppModel,
  message: AppMessage,
  queries: {
    initial: {
      query: InitialWorkflowState,
      args: ({ model }: { readonly model: AppModel }) =>
        model.route._tag === "Flow"
          ? { workflowId: model.workflowId, audit: model.mode === "audit", save: saveTokenOf(model.route) }
          : undefined,
    },
  },
  /**
   * History keeps what the visitor chose (workflow, mode, filter, scenario) and none of what the VM held: after Back
   * the old session is gone, no decision is in flight, the dialog is closed, and `init` opens a fresh session.
   */
  restore: (model, { route }) =>
    UiStruct.evolve(model, {
      sessionKey: sessionKeyOf(route),
      session: null,
      pastedRoot: false,
      liveAudit: null,
      auditing: false,
      runId: rootId,
      trailEnd: rootId,
      split: null,
      opening: firstOpening(route),
      stepping: 0,
      walking: false,
      sealOpen: false,
      sealing: null,
      seal: null,
      waking: null,
      dialogNotice: null,
      notice: null,
      brokenSave: null,
      explainAll: false,
      explainTopic: null,
      explainSlot: "main",
    }),
})

const isWorkflowId = Schema.is(WorkflowId)
const isFlowMode = Schema.is(Schema.Literals(["run", "split", "audit"]))
const isAuditFilter = Schema.is(AuditFilter)
const isScenario = Schema.is(Scenario)

const isCurrent = (model: AppModel, sessionId: SessionId) => model.session?.sessionId === sessionId

/** The node a folio shows. */
const laneId = (model: AppModel, lane: Lane): NodeId =>
  lane === "run" || model.split === null ? model.runId : model.split[lane]

/** The split with one scenario moved to `id`. */
const moveLane = (split: Split, lane: "a" | "b", id: NodeId): Split =>
  lane === "a" ? UiStruct.evolve(split, { a: id }) : UiStruct.evolve(split, { b: id })

const initialOf = (result: AsyncResult.AsyncResult<InitialState, unknown>): InitialState | undefined =>
  AsyncResult.isSuccess(result) ? result.value : undefined

/**
 * The audit the page shows and Inspect in Ledger walks: the live session's own, once the VM reported it. Until then,
 * the `initial` query's (made on the server) when it audited the same root the session holds; never the query's for a
 * pasted save, whose root is a pause the route doesn't name.
 */
const auditOf = (model: AppModel, initial: InitialState | undefined): AuditReport | null => {
  const { liveAudit, session } = model
  if (session !== null && liveAudit !== null && liveAudit.sessionId === session.sessionId) return liveAudit.report
  if (session !== null && model.pastedRoot) return null
  return initial !== undefined && initial.workflowId === model.workflowId ? initial.audit : null
}

// ---------------------------------------------------------------------------------------------------------------
// Update
// ---------------------------------------------------------------------------------------------------------------

/** The dialog's status line, by tone. */
const warn = (text: string): DialogNotice => ({ text, tone: "warn" })
const error = (text: string): DialogNotice => ({ text, tone: "error" })

/** Forgets the session on screen, closing it in the VM. */
const leaveSession = AppDef.update(($) =>
  $.evolve({
    session: null,
    pastedRoot: false,
    liveAudit: null,
    auditing: false,
    runId: rootId,
    trailEnd: rootId,
    split: null,
    stepping: 0,
    walking: false,
  }).run(...($.model.session === null ? [] : [CloseSession.make({ sessionId: $.model.session.sessionId })]))
)

/** What-If Split with no split yet forks at the Ledger Run's paused decision. */
const ensureSplit = AppDef.update(($) => {
  const { session } = $.model
  if ($.model.mode !== "split" || $.model.split !== null || session === null) return $.model
  const paused = nearestPaused(session, $.model.runId)
  return paused === undefined ? $.model : $.evolve({ split: { forkId: paused.id, a: paused.id, b: paused.id } })
})

/** Audit Policy with a live session audits that session's root, once per session. */
const ensureAudit = AppDef.update(($) => {
  const { liveAudit, session } = $.model
  if ($.model.mode !== "audit" || session === null || $.model.auditing) return $.model
  if (liveAudit !== null && liveAudit.sessionId === session.sessionId) return $.model
  return $.evolve({ auditing: true }).run(AuditSession.make({ sessionId: session.sessionId }))
})

/**
 * Leaving a page abandons whatever its dialog was doing: the dialog closes, and the request counter moves on, so a
 * seal or wake still in flight lands stale (a woken session is closed on arrival) and never reopens or navigates.
 */
const abandonDialog = AppDef.update(($) =>
  $.evolve({
    requestSeq: (request) => request + 1,
    sealOpen: false,
    sealing: null,
    seal: null,
    waking: null,
    dialogNotice: null,
  })
)

/** Shows `id` in a folio: a jump along the timeline, never a replay. */
const jump = (lane: Lane, id: NodeId) =>
  AppDef.update(($) => {
    const { session } = $.model
    if (session === null || nodeOf(session, id) === undefined) return $.model
    if (lane === "run") {
      const onTrail = pathTo(session, $.model.trailEnd).some((node) => node.id === id)
      return $.evolve({ runId: id, trailEnd: onTrail ? $.model.trailEnd : id })
    }
    return $.evolve({ split: (split) => (split === null ? null : moveLane(split, lane, id)) })
  })

/** Makes `choice` at the decision a folio shows: a known branch is a jump, a new one a resume in the VM. */
const pick = (lane: Lane, choice: string) =>
  AppDef.update(($) => {
    const { session } = $.model
    if (session === null || $.model.stepping > 0 || $.model.walking) return $.model
    const node = nodeOf(session, laneId($.model, lane))
    if (node === undefined || node.view._tag !== "Paused" || !node.view.frame.options.includes(choice)) return $.model
    const known = childOf(session, node.id, choice)
    if (known !== undefined) return $.combine(jump(lane, known.id))
    return $.evolve({ stepping: (count) => count + 1, notice: null }).run(
      StepChoice.make({ sessionId: session.sessionId, from: node.id, choice, lane })
    )
  })

/** Opens the dialog and seals the decision a folio shows. */
const seal = (lane: Lane) =>
  AppDef.update(($) => {
    const { session } = $.model
    const opened = $.evolve({ sealOpen: true, dialogNotice: null, explainTopic: null })
    if (session === null)
      return opened.evolve({ dialogNotice: warn("This workflow is still opening. Try again in a moment.") })
    const id = $.model.mode === "audit" ? rootId : laneId($.model, lane)
    const node = nodeOf(session, id)
    if (node === undefined || node.view._tag !== "Paused") {
      return opened.evolve({
        dialogNotice: warn("A finished workflow has nothing left to save. Rewind a step first."),
      })
    }
    const { frame } = node.view
    const origin = $.model.mode === "audit" ? "Audit root" : lane === "run" ? "Run" : `Scenario ${lane.toUpperCase()}`
    const request = $.model.requestSeq + 1
    return opened.evolve({ requestSeq: request, sealing: request }).run(
      SealNode.make({
        sessionId: session.sessionId,
        request,
        nodeId: node.id,
        workflowId: session.workflowId,
        askId: frame.askId,
        step: frame.step,
        line: askLine(session.workflowId, frame.askId),
        origin,
      })
    )
  })

/** Starts waking pasted text or a hash in a fresh session. */
const wake = (text: string) =>
  AppDef.update(($) => {
    const request = $.model.requestSeq + 1
    return $.evolve({ requestSeq: request, waking: request, dialogNotice: null }).run(WakeSave.make({ text, request }))
  })

/** Whether a hash carries a `save=` parameter at all, well-formed or not. */
const namesSave = (hash: string): boolean => /(?:^|[#&?])save=/i.test(hash)

/**
 * A `#save=` hash: a well-formed link wakes in a fresh session; a malformed one is refused out loud and changes nothing
 * else: `broken` says whether it came with the first load (the fresh workflow stays open underneath) or was pasted into
 * an open page (the visitor's session and step stay as they were). Either way the hash is cleared, so a reload doesn't
 * read it again.
 */
const readSaveHash = (hash: string, broken: BrokenSave) =>
  AppDef.update(($) => {
    if (Option.isSome(parseSaveLink(hash)))
      return $.combine(wake(hash), ($) => $.set($.model).run(ClearSaveLink.make()))
    return namesSave(hash) ? $.evolve({ brokenSave: broken, notice: null }).run(ClearSaveLink.make()) : $.model
  })

const changedRoute = AppDef.update("ChangedRoute", ($, { route }) => {
  if (route._tag === "NotFound") {
    return $.combine(leaveSession, abandonDialog, ($) =>
      $.evolve({ route, opening: null, sessionKey: "", explainAll: false, explainTopic: null })
    )
  }
  const search = searchOfRoute(route)
  const key = sessionKeyOf(route)
  const live = $.model.session !== null || $.model.opening !== null
  if (key === $.model.sessionKey && live) {
    // A mode change keeps the session but invalidates a wake still in flight: the request counter moves past it, so
    // it lands stale (its session closed on arrival) and never pulls the visitor back to the Ledger Run.
    const modeChanged = search.mode !== $.model.mode
    const invalidate = modeChanged && $.model.waking !== null
    return $.combine(
      ($) =>
        $.evolve({
          route,
          mode: search.mode,
          requestSeq: (seq) => (invalidate ? seq + 1 : seq),
          waking: (waking) => (invalidate ? null : waking),
          explainTopic: (topic) => (modeChanged ? null : topic),
        }),
      ensureSplit,
      ensureAudit
    )
  }
  return $.combine(leaveSession, abandonDialog, ($) => {
    const request = $.model.requestSeq + 1
    return $.evolve({
      route,
      workflowId: search.wf,
      mode: search.mode,
      sessionKey: key,
      requestSeq: request,
      opening: request,
      auditFilter: "all",
      fullSource: false,
      notice: null,
      brokenSave: null,
      explainTopic: null,
    }).run(OpenSession.make({ workflowId: search.wf, token: saveTokenOf(route), request }))
  })
})

/**
 * Start fresh: closes the session on screen (a restored one included, whose route may already read clean) and opens a
 * brand-new one of the same workflow at its first pause, then moves the URL to the same workflow and mode with no
 * `?save=`. The session key already names that clean route and the open is in flight, so the `ChangedRoute` the push
 * brings keeps this open instead of starting a second one.
 */
const startFresh = AppDef.update(($) => {
  if ($.model.route._tag !== "Flow") return $.model
  return $.combine(leaveSession, abandonDialog, ($) => {
    const { mode, workflowId } = $.model
    const request = $.model.requestSeq + 1
    return $.evolve({
      sessionKey: `${workflowId}|`,
      requestSeq: request,
      opening: request,
      auditFilter: "all",
      fullSource: false,
      scenario: "a",
      notice: null,
      brokenSave: null,
      explainTopic: null,
    }).run(OpenSession.make({ workflowId, token: null, request }), navigate({ wf: workflowId, mode }))
  })
})

/** The search for the page in `mode`, keeping the workflow and any `?save=` the route carries. */
const searchFor = (model: AppModel, mode: FlowMode): FlowSearch => {
  const save = model.route._tag === "Flow" ? model.route.search.save : undefined
  return save === undefined ? { wf: model.workflowId, mode } : { wf: model.workflowId, mode, save }
}

const update = {
  ChangedRoute: changedRoute,
  ClickedDemosLink: AppDef.update("ClickedDemosLink", ($) => $.set($.model).run(loadDemos)),
  ClickedStartFresh: AppDef.update("ClickedStartFresh", ($) => $.combine(startFresh)),
  SelectedWorkflowTab: AppDef.update("SelectedWorkflowTab", ($, { value }) =>
    !isWorkflowId(value) || (value === $.model.workflowId && $.model.route._tag === "Flow")
      ? $.model
      : $.set($.model).run(navigate({ wf: value, mode: $.model.mode }))
  ),
  ToggledModeGroup: AppDef.update("ToggledModeGroup", ($, { value }) => {
    const mode = value[0]
    // The 404 has no mode on screen: every mode button, Run included, leads back to a workflow page.
    return mode === undefined || !isFlowMode(mode) || ($.model.route._tag === "Flow" && mode === $.model.mode)
      ? $.model
      : $.set($.model).run(navigate(searchFor($.model, mode)))
  }),
  PickedChoice: AppDef.update("PickedChoice", ($, { choice, lane }) => $.combine(pick(lane, choice))),
  PickedCrumb: AppDef.update("PickedCrumb", ($, { id, lane }) => $.combine(jump(lane, id))),
  ClickedForkWhatIf: AppDef.update("ClickedForkWhatIf", ($) => {
    const { session } = $.model
    if (session === null) return $.model
    const from = $.model.mode === "split" && $.model.split !== null ? $.model.split.a : $.model.runId
    const paused = nearestPaused(session, from)
    if (paused === undefined) return $.model
    const forked = $.evolve({ split: { forkId: paused.id, a: paused.id, b: paused.id }, scenario: "a" })
    return $.model.mode === "split" ? forked : forked.run(navigate(searchFor($.model, "split")))
  }),
  ClickedAutoDiverge: AppDef.update("ClickedAutoDiverge", ($) => {
    const { session, split } = $.model
    if (session === null || split === null || split.a !== split.b || $.model.stepping > 0) return $.model
    const node = nodeOf(session, split.a)
    if (node === undefined || node.view._tag !== "Paused") return $.model
    const { options } = node.view.frame
    const first = options[0]
    const last = options[options.length - 1]
    if (first === undefined || last === undefined || first === last) return $.model
    return $.combine(pick("a", first), ($) => {
      const known = childOf(session, node.id, last)
      return known !== undefined
        ? $.combine(jump("b", known.id))
        : $.evolve({ stepping: (count) => count + 1 }).run(
            StepChoice.make({ sessionId: session.sessionId, from: node.id, choice: last, lane: "b" })
          )
    })
  }),
  ToggledScenarioGroup: AppDef.update("ToggledScenarioGroup", ($, { value }) => {
    const scenario = value[0]
    return scenario === undefined || !isScenario(scenario) ? $.model : $.evolve({ scenario })
  }),
  ClickedSourceToggle: AppDef.update("ClickedSourceToggle", ($) => $.evolve({ fullSource: (full) => !full })),
  ToggledAuditFilter: AppDef.update("ToggledAuditFilter", ($, { value }) => {
    const filter = value[0]
    return filter === undefined || !isAuditFilter(filter) ? $.model : $.evolve({ auditFilter: filter })
  }),
  ClickedInspectPath: AppDef.update("ClickedInspectPath", ($, { index }) => {
    const { session } = $.model
    // Steps from node 0 with the choices of the audit on screen, which audited that very node.
    const path = auditOf($.model, initialOf($.queries.initial))?.paths[index]
    if (session === null || path === undefined || $.model.walking) return $.model
    return $.evolve({ walking: true, notice: null }).run(
      WalkPaths.make({
        sessionId: session.sessionId,
        from: rootId,
        paths: [path.choices.map((step) => step.choice)],
        target: "run",
      })
    )
  }),
  ClickedCompareExtremes: AppDef.update("ClickedCompareExtremes", ($) => {
    const { session } = $.model
    const report = auditOf($.model, initialOf($.queries.initial))
    const extremes = report === null ? undefined : extremesOf($.model.workflowId, report)
    if (session === null || extremes === undefined || $.model.walking) return $.model
    return $.evolve({ walking: true, notice: null }).run(
      WalkPaths.make({
        sessionId: session.sessionId,
        from: rootId,
        paths: [extremes.best.choices.map((step) => step.choice), extremes.worst.choices.map((step) => step.choice)],
        target: "compare",
      })
    )
  }),
  RequestedSeal: AppDef.update("RequestedSeal", ($, { lane }) => $.combine(seal(lane))),
  ClickedWakeSave: AppDef.update("ClickedWakeSave", ($) =>
    $.evolve({ sealOpen: true, dialogNotice: null, explainTopic: null })
  ),
  RequestedCopySealDialog: AppDef.update("RequestedCopySealDialog", ($, { text, what }) =>
    $.set($.model).run(CopyText.make({ text, what }))
  ),
  RequestedWakeSealDialog: AppDef.update("RequestedWakeSealDialog", ($, { text }) => $.combine(wake(text))),
  RequestedCloseSealDialog: AppDef.update("RequestedCloseSealDialog", ($) =>
    $.evolve({ sealOpen: false, dialogNotice: null })
  ),
  SucceededAuditSession: AppDef.update("SucceededAuditSession", ($, { report, sessionId }) =>
    isCurrent($.model, sessionId) ? $.evolve({ auditing: false, liveAudit: { sessionId, report } }) : $.model
  ),
  FailedAuditSession: AppDef.update("FailedAuditSession", ($, { message, sessionId }) =>
    isCurrent($.model, sessionId)
      ? $.evolve({ auditing: false, notice: `Couldn't verify this workflow: ${message}` })
      : $.model
  ),
  SucceededOpenSession: AppDef.update("SucceededOpenSession", ($, { request, session }) =>
    $.model.opening !== request
      ? $.set($.model).run(CloseSession.make({ sessionId: session.sessionId }))
      : $.combine(
          ($) =>
            $.evolve({
              opening: null,
              session: {
                sessionId: session.sessionId,
                workflowId: session.workflowId,
                woken: session.woken,
                nodes: [session.root],
              },
              pastedRoot: false,
              runId: session.root.id,
              trailEnd: session.root.id,
              split: null,
            }),
          ensureSplit,
          ensureAudit
        )
  ),
  FailedOpenSession: AppDef.update("FailedOpenSession", ($, { message, request }) =>
    $.model.opening !== request
      ? $.model
      : $.evolve({ opening: null, notice: `Couldn't open this workflow: ${message}` })
  ),
  SucceededStepChoice: AppDef.update("SucceededStepChoice", ($, { lane, node, sessionId }) => {
    const { session } = $.model
    if (session === null || !isCurrent($.model, sessionId)) return $.model
    const recorded = $.evolve({ stepping: (count) => Math.max(0, count - 1), session: withNodes(session, [node]) })
    if (node.parentId !== laneId($.model, lane)) return recorded
    if (lane === "run") return recorded.evolve({ runId: node.id, trailEnd: node.id })
    return recorded.evolve({ split: (split) => (split === null ? null : moveLane(split, lane, node.id)) })
  }),
  FailedStepChoice: AppDef.update("FailedStepChoice", ($, { message, sessionId }) =>
    isCurrent($.model, sessionId) ? $.evolve({ stepping: 0, notice: message }) : $.model
  ),
  SucceededWalkPaths: AppDef.update("SucceededWalkPaths", ($, { paths, sessionId, target }) => {
    const { session } = $.model
    if (session === null || !isCurrent($.model, sessionId)) return $.model
    const grown = withNodes(session, paths.flat())
    const endOf = (index: number): NodeId => paths[index]?.at(-1)?.id ?? rootId
    if (target === "run") {
      const end = endOf(0)
      return $.evolve({ walking: false, session: grown, runId: end, trailEnd: end }).run(
        navigate(searchFor($.model, "run"))
      )
    }
    const a = endOf(0)
    const b = endOf(1)
    return $.evolve({
      walking: false,
      session: grown,
      split: { forkId: commonAncestor(grown, a, b), a, b },
      scenario: "a",
    }).run(navigate(searchFor($.model, "split")))
  }),
  FailedWalkPaths: AppDef.update("FailedWalkPaths", ($, { message, sessionId }) =>
    isCurrent($.model, sessionId) ? $.evolve({ walking: false, notice: message }) : $.model
  ),
  SucceededSealNode: AppDef.update("SucceededSealNode", ($, { request, seal, sessionId }) =>
    $.model.sealing === request && isCurrent($.model, sessionId) ? $.evolve({ sealing: null, seal }) : $.model
  ),
  FailedSealNode: AppDef.update("FailedSealNode", ($, { message, request, sessionId }) =>
    $.model.sealing === request && isCurrent($.model, sessionId)
      ? $.evolve({ sealing: null, dialogNotice: error(message) })
      : $.model
  ),
  SucceededWakeSave: AppDef.update("SucceededWakeSave", ($, { request, session }) =>
    $.model.waking !== request
      ? $.set($.model).run(CloseSession.make({ sessionId: session.sessionId }))
      : $.combine(leaveSession, ($) =>
          $.evolve({
            workflowId: session.workflowId,
            sessionKey: `${session.workflowId}|`,
            opening: null,
            waking: null,
            // The old session's seal, or one still in flight for it, can't belong to the woken session.
            requestSeq: (seq) => seq + 1,
            sealing: null,
            seal: null,
            wakes: (count) => count + 1,
            brokenSave: null,
            sealOpen: false,
            dialogNotice: null,
            session: {
              sessionId: session.sessionId,
              workflowId: session.workflowId,
              woken: true,
              nodes: [session.root],
            },
            pastedRoot: true,
            runId: session.root.id,
            trailEnd: session.root.id,
            notice:
              session.root.view._tag === "Paused"
                ? `Restored saved state at Step ${session.root.view.frame.step} · intake was not replayed`
                : "Restored saved state",
          }).run(navigate({ wf: session.workflowId, mode: "run" }))
        )
  ),
  FailedWakeSave: AppDef.update("FailedWakeSave", ($, { message, request }) =>
    $.model.waking !== request
      ? $.model
      : $.evolve({
          waking: null,
          dialogNotice: error(`Couldn't restore: ${message}`),
          notice: $.model.sealOpen ? $.model.notice : `Couldn't restore the saved link: ${message}`,
        })
  ),
  CompletedCopyText: AppDef.update("CompletedCopyText", ($, { copied, what }) =>
    $.evolve({
      dialogNotice: copied
        ? { text: `Copied ${what}`, tone: "ok" }
        : warn("The clipboard isn't available here; select the text instead"),
    })
  ),
  CompletedReadSaveLink: AppDef.update("CompletedReadSaveLink", ($, { hash }) =>
    $.combine(readSaveHash(hash, "fresh"))
  ),
  ChangedSaveHash: AppDef.update("ChangedSaveHash", ($, { hash }) => $.combine(readSaveHash(hash, "kept"))),
  ToggledExplainAll: AppDef.update("ToggledExplainAll", ($) =>
    $.evolve({
      explainAll: (on) => !on,
      explainTopic: (topic) => ($.model.explainAll ? null : topic),
    })
  ),
  OpenedExplain: AppDef.update("OpenedExplain", ($, { slot, topic }) =>
    $.evolve({ explainTopic: topic, explainSlot: slot ?? "main" })
  ),
  ClosedExplain: AppDef.update("ClosedExplain", ($) => $.evolve({ explainTopic: null })),
  PressedEscape: AppDef.update("PressedEscape", ($) =>
    $.model.explainTopic !== null
      ? $.evolve({ explainTopic: null })
      : $.model.explainAll
        ? $.evolve({ explainAll: false })
        : $.model
  ),
}

// ---------------------------------------------------------------------------------------------------------------
// View helpers
// ---------------------------------------------------------------------------------------------------------------

type H = Html.H<AppMessage>

/** What any node shows, paused or finished. */
interface NodeFacts {
  readonly metrics: Metrics
  readonly ledger: ReadonlyArray<LedgerRow>
  readonly intakeRuns: number
  readonly frame: AskFrame | null
  readonly summary: FlowSummary | null
}

const factsOf = (node: FlowNode): NodeFacts =>
  node.view._tag === "Paused"
    ? {
        metrics: node.view.frame.metrics,
        ledger: node.view.frame.ledger,
        intakeRuns: node.view.frame.intakeRuns,
        frame: node.view.frame,
        summary: null,
      }
    : {
        metrics: node.view.summary.metrics,
        ledger: node.view.summary.ledger,
        intakeRuns: node.view.summary.intakeRuns,
        frame: null,
        summary: node.view.summary,
      }

/** The source line a node sits on: its `flow.ask(...)` line, or 0 once the workflow returned. */
const lineOf = (workflowId: WorkflowId, node: FlowNode): number =>
  node.view._tag === "Paused" ? askLine(workflowId, node.view.frame.askId) : 0

/**
 * The session the page draws: the live one, or before it opens (on the server, and until the VM worker answers) a
 * one-node preview of the query's first pause.
 */
const shownSession = (model: AppModel, initial: InitialState | undefined): Session | undefined =>
  model.session ??
  (initial !== undefined && initial.workflowId === model.workflowId
    ? {
        sessionId: SessionId.make("preview"),
        workflowId: initial.workflowId,
        woken: initial.woken,
        nodes: [initial.root],
      }
    : undefined)

const crumbLabel = (session: Session, node: FlowNode): string => {
  if (node.parentId === null) {
    return session.woken && node.view._tag === "Paused" ? `Restored · Step ${node.view.frame.step}` : "Start · Intake ✓"
  }
  if (node.askId === null || node.choice === null) return "Step"
  const parent = nodeOf(session, node.parentId)
  const attempt =
    node.askId === "gateway" &&
    parent?.view._tag === "Paused" &&
    typeof parent.view.frame.locals["attempt"] === "number"
      ? ` #${parent.view.frame.locals["attempt"]}`
      : ""
  return `${askInfo(node.askId).crumb}${attempt}: ${choiceInfo(node.askId, node.choice).label}`
}

/** The crumb's word or two on a narrow screen, where the full label (still its accessible name) doesn't fit. */
const crumbShort = (session: Session, node: FlowNode): string => {
  if (node.parentId === null) return session.woken && node.view._tag === "Paused" ? "Restored" : "Start"
  if (node.askId === null || node.choice === null) return "Step"
  return choiceInfo(node.askId, node.choice).short
}

const outcomeTone = (workflowId: WorkflowId, outcome: string): "good" | "warn" | "risk" => {
  if (workflowId === "tax-return") return outcome === "balance-due" ? "warn" : "good"
  if (workflowId === "spend-approval")
    return outcome === "disbursed" ? "good" : outcome === "cancelled" ? "warn" : "risk"
  return outcome === "recovered" ? "good" : outcome === "downgraded" ? "warn" : "risk"
}

const outcomeLabel = (outcome: string): string =>
  outcome.replace(/-/g, " ").replace(/^\w/, (letter) => letter.toUpperCase())

// ---------------------------------------------------------------------------------------------------------------
// Masthead and strip
// ---------------------------------------------------------------------------------------------------------------

const modeLabels: { readonly [K in FlowMode]: string } = {
  run: "Run",
  split: "Fork & Compare",
  audit: "Verify Rules",
}
const modes: ReadonlyArray<FlowMode> = ["run", "split", "audit"]

/** Inline `?` button wired to `model.explainTopic` / `model.explainSlot`. */
const explainBtn = (
  h: H,
  model: AppModel,
  topic: ExplainTopic,
  options?: {
    readonly side?: "top" | "bottom" | "left" | "right"
    readonly align?: "start" | "center" | "end"
    readonly slot?: string
  }
) => {
  const slot = options?.slot ?? "main"
  return ExplainButton(h, {
    topic,
    workflowId: model.workflowId,
    open: model.explainTopic === topic && model.explainSlot === slot,
    onOpen: AppMessage.OpenedExplain({ topic, slot }),
    onClose: AppMessage.ClosedExplain(),
    ...(options?.side === undefined ? {} : { side: options.side }),
    ...(options?.align === undefined ? {} : { align: options.align }),
    ...(slot === "main" ? {} : { keySuffix: slot }),
  })
}

/** Illuminated non-overlapping callout card shown when global `? Explain` mode is active. */
const explainCallout = (h: H, model: AppModel, number: number, topic: ExplainTopic, slot = "main") =>
  model.explainAll &&
  ExplainCallout(h, {
    number,
    topic,
    workflowId: model.workflowId,
    onOpenDetail: AppMessage.OpenedExplain({ topic, slot }),
  })

const Brand = (h: H) =>
  h.a
    .class("brand")
    .attrs({ href: AppRoute.Flow.href({ search: {} }), "aria-label": "ForkFlow home" })
    .children(
      ForkFlowMark(h),
      h.span
        .class("brand-text")
        .children(
          h.span.class("wordmark").children("ForkFlow"),
          h.span.class("brand-sub").children("Branch, verify, and freeze TypeScript on ForkScript")
        )
    )

const ModeGroup = (h: H, model: AppModel) =>
  ToggleGroup(h, {
    key: "mode",
    props: { value: model.route._tag === "Flow" ? [model.mode] : [], items: modes.map((value) => ({ value })) },
    onEmit: ({ value }) => AppMessage.ToggledModeGroup({ value }),
    view: (toggleGroup) =>
      toggleGroup
        .root(h.div.class("seg", "mode-seg").attr("aria-label", "Mode"))
        .children(
          modes.map((mode) =>
            toggleGroup
              .item({ element: h.button.key(mode).attrs({ "data-mode": mode }), value: mode })
              .children(modeLabels[mode])
          )
        ),
  })

interface StripFacts {
  readonly info: WorkflowInfo
  readonly session: Session | undefined
  /** The node the Ledger Run (or Scenario A) shows. */
  readonly node: FlowNode | undefined
  /** The audit Audit Policy shows. */
  readonly audit: AuditReport | null
}

/** The runtime's proof, set apart from the money: how often the intake ran, and that no branch ever replayed it. */
const IntakeMetric = (h: H, node: FlowNode | undefined) =>
  h.div
    .key("intake")
    .class("metric", "metric-intake-cell")
    .children(
      h.dt("Intake Step"),
      h.dd
        .class("tabular", "metric-intake")
        .children(
          node === undefined ? "—" : `Ran ${factsOf(node).intakeRuns}×`,
          node !== undefined && h.span.class("metric-note").children(" · never replayed")
        )
    )

/**
 * What the telemetry strip reads in each mode: the Ledger Run's money (the paused line is already in the prompt and the
 * source), the split's lines and delta, or the proof.
 */
const StripMetrics = (h: H, model: AppModel, facts: StripFacts) => {
  const { audit, info, node, session } = facts
  if (model.mode === "audit") {
    const proved = audit === null ? 0 : audit.invariants.filter((invariant) => invariant.violations === 0).length
    const checked = audit === null ? 0 : Math.min(...audit.invariants.map((invariant) => invariant.checked))
    const min = audit?.paths[audit.minIndex]
    const max = audit?.paths[audit.maxIndex]
    return [
      h.div
        .key("paths")
        .class("metric")
        .children(
          h.dt("Paths Checked"),
          h.dd
            .class("tabular", "metric-line", "metric-paths")
            .children(audit === null ? "—" : `${checked} / ${audit.stats.reachablePaths}`)
        ),
      h.div
        .key("invariants")
        .class("metric")
        .children(
          h.dt("Invariants"),
          h.dd
            .class("tabular", "metric-invariants", audit !== null && proved === audit.invariants.length && "all-proved")
            .children(audit === null ? "—" : `${proved} / ${audit.invariants.length} Proved`)
        ),
      h.div
        .key("range")
        .class("metric", "metric-primary")
        .children(
          h.dt("Outcome Range"),
          h.dd
            .class("tabular", "metric-primary-value")
            .children(
              min === undefined || max === undefined
                ? "—"
                : `${formatFigure(info.primaryFormat, min.metrics.primary)} – ${formatFigure(info.primaryFormat, max.metrics.primary)}`
            )
        ),
    ]
  }
  if (model.mode === "split" && model.split !== null && session !== undefined) {
    const deltas = splitDeltas(session, model.split)
    const same = model.split.a === model.split.b
    const bothFinished = same && deltas !== undefined && deltas.a.view._tag === "Finished"
    const la = deltas === undefined ? 0 : lineOf(session.workflowId, deltas.a)
    const lb = deltas === undefined ? 0 : lineOf(session.workflowId, deltas.b)
    return [
      h.div
        .key("line")
        .class("metric", "metric-lines-cell")
        .children(
          h.dt("Active Lines"),
          h.dd
            .class("tabular", "mono", "metric-line")
            .children(
              h.span.class("line-a").children(la > 0 ? `A L${la}` : "A done"),
              h.span.class("line-sep").children(" · "),
              h.span.class("line-b").children(lb > 0 ? `B L${lb}` : "B done")
            )
        ),
      IntakeMetric(h, node),
      h.div
        .key("delta")
        .class("metric", "metric-primary")
        .children(
          h.dt("B vs A Delta"),
          h.dd
            .class("tabular", "metric-primary-value", deltas !== undefined && !same && `delta-${deltas.primary.tone}`)
            .children(
              deltas === undefined
                ? "—"
                : bothFinished
                  ? "Same outcome · rewind either trail"
                  : same
                    ? "Same step · pick choices"
                    : `Δ ${deltas.primary.text}`
            )
        ),
    ]
  }
  const settled = node !== undefined && factsOf(node).summary !== null
  // The Tax Return's first pause shows the household's figure before any filing choice: say it is the baseline it starts
  // from ("Baseline Tax Est."), then the plain "Est. Total Tax" once a choice is made or a save restored.
  const base = info.id === "tax-return" && node !== undefined && node.parentId === null && session?.woken !== true
  return [
    IntakeMetric(h, node),
    h.div
      .key("primary")
      .class("metric", "metric-primary")
      .children(
        h.dt
          .attr("data-settled", settled ? "true" : "false")
          .children(settled ? info.settledPrimaryLabel : base ? "Baseline Tax Est." : info.primaryLabel),
        h.dd
          .class("tabular", "metric-primary-value")
          .children(node === undefined ? "—" : primaryOf(info.id, factsOf(node).metrics))
      ),
    h.div
      .key("secondary")
      .class("metric", "metric-secondary")
      .children(
        h.dt(info.secondaryLabel),
        h.dd
          .class("tabular", "metric-secondary-value")
          .children(node === undefined ? "—" : secondaryOf(info.id, factsOf(node).metrics))
      ),
  ]
}

/** A button label with a shorter form for a phone (`styles.css` shows one of the two). */
const buttonLabel = (h: H, long: string, short: string) => [
  h.span.class("label-long").children(long),
  h.span.class("label-short").attr("aria-hidden", "true").children(short),
]

/**
 * Which lane Freeze to URL freezes in this mode, what it is called, whether that lane has already returned, and the
 * node it would freeze (Verify Rules freezes the audit's root).
 */
const freezeTarget = (model: AppModel, session: Session | undefined, node: FlowNode | undefined) => {
  const lane: Lane = model.mode === "split" ? model.scenario : "run"
  const target =
    model.mode === "split" && model.split !== null && session !== undefined
      ? nodeOf(session, model.split[model.scenario])
      : node
  return {
    lane,
    label: model.mode === "split" ? `Freeze ${lane.toUpperCase()} URL` : "Freeze to URL",
    finished: target !== undefined && factsOf(target).frame === null && model.mode !== "audit",
    nodeId: model.mode === "audit" ? rootId : target?.id,
  }
}

/**
 * The size of the snapshot this Freeze button last froze: only when the frozen node is the one the button targets now,
 * so Freeze A URL never wears Scenario B's snapshot, and a Run that moved on drops the badge of the step it left.
 */
const frozenBytes = (model: AppModel, freeze: ReturnType<typeof freezeTarget>): number | undefined =>
  model.seal !== null &&
  model.seal.workflowId === model.workflowId &&
  freeze.nodeId !== undefined &&
  model.seal.nodeId === freeze.nodeId
    ? model.seal.bytes
    : undefined

/**
 * Freeze to URL and Restore URL, the strip's pair at every width and in every mode: Freeze in a quiet hairline frame
 * (`seal-btn`), Restore URL a borderless ghost beside it (`wake-btn`), subordinate to it, so the choice cards' solid
 * action pills stay the loudest thing on a cold load.
 */
const UrlButtons = (
  h: H,
  model: AppModel,
  freeze: ReturnType<typeof freezeTarget>,
  /** The strip's pair (`seal-btn` / `wake-btn`), or the phone Run's footer pair under the ledger (`url-footer-*`). */
  place: "strip" | "footer" = "strip"
) => {
  const bytes = frozenBytes(model, freeze)
  const [sealClass, wakeClass] = place === "strip" ? ["seal-btn", "wake-btn"] : ["url-footer-seal", "url-footer-wake"]
  return [
    model.mode !== "audit" &&
      h.button
        .class("btn", "btn-outline", sealClass)
        .attrs({
          type: "button",
          "aria-haspopup": "dialog",
          "aria-label": freeze.label,
          title: freeze.finished
            ? "This branch has finished: rewind a step to freeze it"
            : "Freeze this exact paused step into a shareable URL",
          disabled: model.session !== null && !freeze.finished ? undefined : "",
          "data-lane": freeze.lane,
        })
        .on("click", AppMessage.RequestedSeal({ lane: freeze.lane }))
        .children(
          h.span.class("label-long").children(freeze.label),
          bytes !== undefined &&
            h.span
              .class("size-badge", "tabular")
              .attrs({ title: `${bytes} bytes`, "aria-hidden": "true" })
              .children(kilobytes(bytes))
        ),
    h.button
      .class("btn", "btn-ghost", wakeClass)
      .attrs({
        type: "button",
        "aria-haspopup": "dialog",
        "aria-label": "Restore URL",
        title: "Open a saved link right where it paused",
      })
      .on("click", AppMessage.ClickedWakeSave())
      .children("Restore URL"),
  ]
}

/**
 * Whether Re-fork from A would change anything: it re-forks both scenarios at A's nearest paused node, so on a split
 * that already sits there, both scenarios at its fork, it would be a no-op and stays disabled.
 */
const canRefork = (model: AppModel, session: Session | undefined): boolean => {
  if (model.session === null || model.mode !== "split" || model.split === null || session === undefined) return false
  const { split } = model
  const target = nearestPaused(session, split.a)
  return target !== undefined && (split.forkId !== target.id || split.a !== target.id || split.b !== target.id)
}

/**
 * The strip: the integrated top band of the workspace sheet, the mode's figures, then Freeze to URL and Restore URL, the
 * page's one place for them in every mode, at every width and on a failure panel too (a phone sets them on a sub-row
 * under the figures). The run forks from the prompt itself, right under the decision it forks; the split keeps a
 * Re-fork here, as a secondary action, enabled once either scenario has moved off the fork. In the split, Freeze A or B
 * URL freezes the scenario chosen in the A/B toggle (the one a phone shows), and is disabled once that scenario has
 * returned.
 */
const Strip = (h: H, model: AppModel, facts: StripFacts) => {
  const splitting = model.mode === "split" && model.split !== null
  return h.section
    .class("strip")
    .attrs({ "aria-label": "Figures and actions", "data-mode": model.mode })
    .children(
      h.div
        .class("strip-metrics-wrap")
        .children(
          h.dl.class("strip-metrics").children(StripMetrics(h, model, facts)),
          model.mode !== "audit" && explainBtn(h, model, "intake", { side: "bottom", align: "start" })
        ),
      h.div
        .class("strip-actions")
        .attrs({ role: "group", "aria-label": "Save and load" })
        .children(
          splitting &&
            h.button
              .class("btn", "btn-quiet", "fork-btn")
              .attrs({
                type: "button",
                "aria-label": "Re-fork from A",
                title: "Fork both scenarios again from Scenario A's paused step",
                disabled: canRefork(model, facts.session) ? undefined : "",
              })
              .on("click", AppMessage.ClickedForkWhatIf())
              .children(
                h.span.class("btn-glyph").attr("aria-hidden", "true").children("⑂"),
                ...buttonLabel(h, "Re-fork from A", "Re-fork")
              ),
          ...UrlButtons(h, model, freezeTarget(model, facts.session, facts.node)),
          explainBtn(h, model, "freeze-url", { side: "bottom", align: "end", slot: "strip" })
        )
    )
}

// ---------------------------------------------------------------------------------------------------------------
// Decision folio pieces
// ---------------------------------------------------------------------------------------------------------------

const Crumbs = (
  h: H,
  options: {
    readonly session: Session
    readonly lane: Lane
    readonly trail: ReadonlyArray<FlowNode>
    readonly activeId: NodeId
    readonly forkId: NodeId | null
  }
) => {
  const forkAt = options.forkId === null ? -1 : options.trail.findIndex((node) => node.id === options.forkId)
  return h.ol
    .class("crumbs")
    .attr("aria-label", "Decision trail: jump back to any step")
    .children(
      options.trail.map((node, index) => {
        const active = node.id === options.activeId
        const shared = forkAt >= 0 && index < forkAt
        const branches = branchCount(options.session, node.id)
        const label = crumbLabel(options.session, node)
        // The root of a fresh session ran the intake, once: its tooltip and accessible name say so in words.
        const name = node.parentId === null && !options.session.woken ? "Start · Intake ran once" : label
        return h.li
          .key(`crumb-${node.id}`)
          .class("crumb-item", shared && "shared", index === forkAt && "fork-point")
          .children(
            h.button
              .class("crumb", active && "on")
              .attrs({
                type: "button",
                "data-node": String(node.id),
                // A narrow screen draws this instead of the label (`styles.css`); the accessible name stays the full one.
                "data-short": crumbShort(options.session, node),
                "aria-label": `${name}${branches > 1 ? `, ${branches} branches` : ""}`,
                "aria-current": active ? "step" : undefined,
                disabled: shared ? "" : undefined,
                title: shared
                  ? "Shared step: before the fork"
                  : node.parentId === null
                    ? name
                    : "Jump back here without re-running anything",
              })
              .on("click", AppMessage.PickedCrumb({ lane: options.lane, id: node.id }))
              .children(
                h.span.class("crumb-label").children(label),
                branches > 1 &&
                  h.span
                    .class("crumb-fork", "tabular")
                    .attr("aria-label", `${branches} branches`)
                    .children(`⑂${branches}`)
              )
          )
      })
    )
}

const ChoiceCards = (
  h: H,
  options: {
    readonly session: Session
    readonly node: FlowNode
    readonly frame: AskFrame
    readonly lane: Lane
    readonly busy: boolean
    readonly compact: boolean
  }
) =>
  h.div
    .class("choices", options.compact && "compact")
    .attr("role", "group")
    .attr("aria-label", askAt(options.frame).question)
    .children(
      options.frame.options.map((choice) => {
        const info = choiceAt(options.frame, choice)
        const explored = childOf(options.session, options.node.id, choice) !== undefined
        return h.button
          .key(`choice-${choice}`)
          .class("choice", `tone-${info.tone}`, explored && "explored")
          .attrs({
            type: "button",
            "data-choice": choice,
            "aria-disabled": options.busy ? "true" : undefined,
          })
          .on("click", AppMessage.PickedChoice({ lane: options.lane, choice }))
          .children(
            h.span.class("choice-head").children(
              h.span.class("choice-label").children(info.label),
              h.span.class("choice-tags").children(
                explored &&
                  h.span
                    .class("choice-explored")
                    .attr("title", "Already explored: a jump, not a replay")
                    .children("kept"),
                // What `flow.ask(...)` returns when this card is picked: the card is the call's option, verbatim.
                !options.compact &&
                  h.span
                    .class("choice-token", "mono")
                    .attrs({ title: `flow.ask returns "${choice}"`, "aria-hidden": "true" })
                    .children(`"${choice}"`)
              )
            ),
            !options.compact && h.span.class("choice-rationale").children(info.rationale),
            h.span.class("choice-foot").children(
              h.span.class("choice-impact", "mono").children(info.impact),
              h.span
                .class("choice-cue")
                .attr("aria-hidden", "true")
                .children(options.compact ? "→" : explored ? "Jump →" : `${info.action ?? "Choose"} →`)
            )
          )
      })
    )

/**
 * A phone's glance at the code: the function, and its paused `flow.ask(...)` call whole (every line until its brackets
 * close), highlighted, right above the question, with a link down to the full source. The eyebrow just above already
 * says where it paused, so the peek carries no second status pill. A wider screen has the whole source folio beside the
 * prompt, so `styles.css` hides this there.
 */
const CodePeek = (h: H, workflowId: WorkflowId, line: number) => {
  const lines = sourceLines(workflowId)
  const call = callLines(lines, line)
  const shown = lines.slice(call.from - 1, call.to)
  const indent = Math.min(
    ...shown.filter((text) => text.trim() !== "").map((text) => text.length - text.trimStart().length)
  )
  return h.div.class("code-peek").children(
    h.div.class("peek-head", "code-peek-head").children(
      h.span.class("peek-file", "mono").attr("aria-hidden", "true").children(
        `${Workflows[workflowId].functionName}(flow) `,
        // The hook a desktop reads in the source folio's subtitle: plain synchronous TypeScript that pauses mid-function.
        h.span.class("peek-no-await").children("· plain TS")
      ),
      h.a.class("peek-more").attrs({ href: "#workflow-source" }).children("Code & values ↓")
    ),
    h.code
      .class("peek-code", "code-peek-lines", "mono")
      .attr("aria-hidden", "true")
      .children(
        shown.map((text, offset) =>
          h.span
            .key(`peek-${call.from + offset}`)
            .class("peek-line")
            .children(
              h.span.class("peek-no", "tabular").children(String(call.from + offset)),
              // A wrapped line hangs two columns in from its own first character, so a long call's arguments stay under it.
              h.span
                .class("peek-text")
                .attr("style", `--lead: ${text.slice(indent).length - text.slice(indent).trimStart().length}ch`)
                .children(
                  tokenize(text.slice(indent).trimStart()).map((token, index) =>
                    token.kind === "plain"
                      ? token.text
                      : h.span.key(`p-${index}`).class(`tok-${token.kind}`).children(token.text)
                  )
                )
            )
        )
      )
  )
}

/**
 * The fork bridge's words for a paused frame. Its step comes from the frame itself, never the length of the trail, so a
 * restored Step 2 offers Step 2 and a rewind to Step 1 offers Step 1. A two-option pause forks into both of its paths;
 * a pause with three or more options compares two of them, so it never promises "both paths" it doesn't have.
 */
export const forkBridgeLabel = (frame: { readonly step: number; readonly options: ReadonlyArray<string> }): string =>
  frame.step === 1
    ? frame.options.length === 2
      ? "Or fork and compare both paths"
      : "Or fork and compare two choices"
    : frame.options.length === 2
      ? `Or fork and compare Step ${frame.step}`
      : `Or compare two Step ${frame.step} choices`

/**
 * The run's fork, one quiet line under the choices: fork this very step into two branches to compare instead of
 * picking one, worded by `forkBridgeLabel`. Its visible label and its accessible name are the same words.
 */
const ForkBridge = (h: H, frame: AskFrame, enabled: boolean) =>
  h.button
    .class("btn", "fork-btn", "fork-bridge")
    .attrs({
      type: "button",
      "aria-label": forkBridgeLabel(frame),
      "data-step": String(frame.step),
      "data-options": String(frame.options.length),
      title:
        frame.options.length === 2
          ? `Fork Step ${frame.step} into two branches to compare`
          : `Compare two of Step ${frame.step}'s choices`,
      disabled: enabled ? undefined : "",
    })
    .on("click", AppMessage.ClickedForkWhatIf())
    .children(
      h.span.class("btn-glyph").attr("aria-hidden", "true").children("⑂"),
      h.span.class("label-long").children(forkBridgeLabel(frame)),
      h.span.class("fork-bridge-arrow").attr("aria-hidden", "true").children("→")
    )

const Prompt = (
  h: H,
  options: {
    readonly model: AppModel
    readonly session: Session
    readonly node: FlowNode
    readonly frame: AskFrame
    readonly lane: Lane
    readonly busy: boolean
    readonly compact: boolean
    /**
     * The run's own fork, a quiet link right under the choices of the decision it forks, on every paused step. The
     * split re-forks from the strip instead.
     */
    readonly fork?: { readonly enabled: boolean } | undefined
  }
) => {
  const ask = askAt(options.frame)
  const line = askLine(options.session.workflowId, options.frame.askId)
  return h.section
    .class("prompt")
    .attr("aria-label", "Paused decision")
    .children(
      h.div
        .class("prompt-head")
        .children(
          h.p
            .class("prompt-eyebrow")
            .children(
              h.span.class("status-dot").attr("aria-hidden", "true"),
              h.span.class("tabular").children(`Step ${options.frame.step}`),
              " · ",
              h.span.class("tabular").children(`Paused at line ${line}`)
            ),
          options.lane === "run" && explainBtn(h, options.model, "decision-prompt", { side: "bottom", align: "end" })
        ),
      options.lane === "run" && CodePeek(h, options.session.workflowId, line),
      h.h2.class("prompt-question").children(ask.question),
      !options.compact && h.p.class("prompt-context").children(ask.context),
      ChoiceCards(h, options),
      options.fork !== undefined && ForkBridge(h, options.frame, options.fork.enabled)
    )
}

const Terminal = (h: H, model: AppModel, workflowId: WorkflowId, summary: FlowSummary, compact: boolean) => {
  const tone = outcomeTone(workflowId, summary.outcome)
  const info = Workflows[workflowId]
  return h.section
    .class("terminal", `tone-${tone}`)
    .attrs({ "aria-label": "Workflow finished", role: "status" })
    .children(
      h.div
        .class("terminal-head")
        .children(
          h.p
            .class("terminal-eyebrow", "mono")
            .children(`Returned after ${plural(summary.steps, "decision")} · finally ran`),
          !compact && explainBtn(h, model, "decision-prompt", { side: "bottom", align: "end" })
        ),
      h.h2.class("terminal-headline").children(summary.headline),
      h.dl
        .class("terminal-figures")
        .children(
          h.div.children(
            h.dt.attr("data-settled", "true").children(info.settledPrimaryLabel),
            h.dd.class("tabular").children(primaryOf(workflowId, summary.metrics))
          ),
          h.div.children(
            h.dt(info.secondaryLabel),
            h.dd.class("tabular").children(secondaryOf(workflowId, summary.metrics))
          ),
          h.div.children(
            h.dt("Outcome"),
            h.dd.class("outcome-chip", `tone-${tone}`).children(outcomeLabel(summary.outcome))
          )
        ),
      !compact &&
        h.p
          .class("terminal-note")
          .children("Click any step in the trail above to jump back without replaying intake and try another path.")
    )
}

const kindLabels: Readonly<Record<string, string>> = {
  income: "Income",
  tax: "Tax",
  payment: "Payment",
  deduction: "Deduction",
  credit: "Credit",
  memo: "Memo",
  hold: "Hold",
  release: "Release",
  disbursement: "Disbursed",
  receivable: "Receivable",
  contraction: "Contraction",
  churn: "Churn",
}

/**
 * How a ledger amount reads: gross income is the starting figure, not a gain, so it reads unsigned in plain ink; a
 * deduction that lowers taxable income is favourable, so it reads in neutral cobalt; credits and payments read
 * emerald `+$`; crimson `−$` is kept for real liabilities, holds, declines and losses.
 */
const amountTone = (row: LedgerRow): string =>
  Math.round(row.amount) === 0
    ? "zero"
    : row.kind === "income" && row.amount > 0
      ? "income"
      : row.kind === "deduction" && row.amount < 0
        ? "deduct"
        : row.amount < 0
          ? "neg"
          : "pos"

/** A ledger amount's text: gross income unsigned (`$172,000`), everything else signed. */
const amountText = (row: LedgerRow): string =>
  amountTone(row) === "income" ? money(row.amount) : signedMoney(row.amount)

const LedgerTable = (
  h: H,
  options: {
    readonly rows: ReadonlyArray<LedgerRow>
    readonly sharedRows: number
    readonly caption: string
    readonly model?: AppModel | undefined
    readonly explain?: boolean | undefined
  }
) => {
  const summarizeShared = options.sharedRows > 0
  const visibleRows = summarizeShared ? options.rows.slice(options.sharedRows) : options.rows
  return h.section
    .class("ledger")
    .attr("aria-label", options.caption)
    .children(
      h.header
        .class("ledger-head")
        .children(
          h.div
            .class("section-head-title")
            .children(
              h.h3.class("section-title").children(options.caption),
              options.explain === true &&
                options.model !== undefined &&
                explainBtn(h, options.model, "audit-ledger", { side: "bottom", align: "start" })
            ),
          h.span.class("ledger-count", "tabular").children(plural(options.rows.length, "row"))
        ),
      options.explain === true && options.model !== undefined && explainCallout(h, options.model, 3, "audit-ledger"),
      h.div.class("ledger-scroll").children(
        h.table.class("ledger-table").children(
          h.thead.children(
            h.tr.children(
              h.th.attrs({ scope: "col" }).class("col-no").children("#"),
              h.th.attrs({ scope: "col" }).children("Entry"),
              h.th.attrs({ scope: "col" }).class("col-kind").children("Kind"),
              h.th.attrs({ scope: "col" }).class("col-amount").children("Amount")
            )
          ),
          h.tbody.children(
            summarizeShared &&
              h.tr
                .key("shared-summary")
                .class("shared", "shared-summary")
                .children(
                  h.td
                    .class("col-no", "tabular")
                    .children(options.sharedRows === 1 ? "01" : `01–${String(options.sharedRows).padStart(2, "0")}`),
                  h.td
                    .class("col-entry")
                    .children(
                      `${plural(options.sharedRows, "shared pre-fork entry").replace(/entrys$/, "entries")}${
                        visibleRows.length === 0 ? " · no new entries since fork" : ""
                      }`
                    ),
                  h.td.class("col-kind").children("Shared"),
                  h.td.class("col-amount", "tabular", "zero").children("—")
                ),
            visibleRows.map((row, offset) => {
              const index = summarizeShared ? options.sharedRows + offset : offset
              return h.tr
                .key(`row-${index}`)
                .class(`kind-${row.kind}`)
                .children(
                  h.td.class("col-no", "tabular").children(String(index + 1).padStart(2, "0")),
                  h.td.class("col-entry").children(row.entry),
                  h.td.class("col-kind").children(kindLabels[row.kind] ?? row.kind),
                  h.td.class("col-amount", "tabular", amountTone(row)).children(amountText(row))
                )
            })
          )
        )
      )
    )
}

// ---------------------------------------------------------------------------------------------------------------
// Source panel
// ---------------------------------------------------------------------------------------------------------------

interface Cursor {
  readonly line: number
  readonly label: string
  readonly tone: "run" | "a" | "b"
}

/**
 * The workflow's source with its cursors as a highlighted call and a rail: every line of the paused `flow.ask(...)`
 * call is washed and railed, while only the call's first line carries the bold line number. With `gutter` (two
 * cursors, in the What-If Split) each cursor's letter sits once, on its call's first line, in a gutter column of its
 * own between the line numbers and the code, so no badge ever covers a line's text or repeats down the call.
 */
const SourceListing = (
  h: H,
  options: {
    readonly workflowId: WorkflowId
    readonly cursors: ReadonlyArray<Cursor>
    readonly full: boolean
    readonly gutter: boolean
  }
) => {
  const lines = sourceLines(options.workflowId)
  const spans = options.cursors.map((cursor) => ({ cursor, span: askCallSpan(options.workflowId, cursor.line) }))
  const window = sourceWindow(
    lines,
    spans.flatMap(({ span }) => [span.from, span.to]),
    options.full,
    {
      contextBefore: options.gutter ? 6 : 1,
    }
  )
  const shown = lines.slice(window.from - 1, window.to)
  return h.div.class("source-frame").children(
    h.pre
      .class("source", options.gutter && "with-gutter")
      .attrs({ tabindex: "0", "aria-label": `${Workflows[options.workflowId].functionName} source` })
      .children(
        h.code.children(
          shown.map((text, offset) => {
            const no = window.from + offset
            const here = spans.filter(({ span }) => span.from <= no && no <= span.to).map(({ cursor }) => cursor)
            const starts = here.filter((cursor) => cursor.line === no)
            return h.span
              .key(`line-${no}`)
              .class(
                "code-line",
                here.length > 0 && "hot",
                here.length > 0 && starts.length === 0 && "hot-cont",
                ...here.map((cursor) => `cursor-${cursor.tone}`),
                text.includes("flow.ask(") && "ask-line"
              )
              .attrs({ "data-line": String(no), id: options.gutter ? `split-line-${no}` : undefined })
              .children(
                h.span.class("code-no", "tabular").attr("aria-hidden", "true").children(String(no)),
                options.gutter &&
                  h.span
                    .class("code-gutter")
                    .children(
                      starts.map((cursor) =>
                        h.span
                          .key(`badge-${cursor.tone}`)
                          .class("code-badge", `pill-${cursor.tone}`)
                          .attr("title", cursor.label)
                          .children(cursor.tone.toUpperCase())
                      )
                    ),
                h.span
                  .class("code-text")
                  .children(
                    text === ""
                      ? " "
                      : tokenize(text).map((token, index) =>
                          token.kind === "plain"
                            ? token.text
                            : h.span.key(`t-${index}`).class(`tok-${token.kind}`).children(token.text)
                        )
                  )
              )
          })
        )
      ),
    h.div.class("source-foot").children(
      h.span
        .class("source-range", "tabular", "mono")
        .children(
          window.from === 1 && window.to === lines.length
            ? `${lines.length} lines`
            : `Lines ${window.from}–${window.to} of ${lines.length}`
        ),
      // With no paused cursor (the workflow returned, or both Compare branches finished) the whole function is already
      // on screen, so there is nothing to focus on and no toggle to offer.
      options.cursors.length > 0 &&
        h.button
          .class("btn", "btn-link")
          .attrs({ type: "button", "aria-pressed": options.full ? "true" : "false" })
          .on("click", AppMessage.ClickedSourceToggle())
          .children(options.full ? "Focus on the paused line" : "Show full source")
    )
  )
}

const scalarText = (value: string | number | boolean): string =>
  typeof value === "number"
    ? Number.isInteger(value)
      ? value.toLocaleString("en-US")
      : value.toFixed(3)
    : typeof value === "string"
      ? `"${value}"`
      : String(value)

const LocalsTable = (
  h: H,
  entries: ReadonlyArray<readonly [string, string | number | boolean]>,
  caption: string,
  explain?: AppModel
) =>
  h.section
    .class("locals")
    .attr("aria-label", caption)
    .children(
      h.div
        .class("locals-head")
        .children(
          h.h3.class("section-title").children(caption),
          explain !== undefined && explainBtn(h, explain, "frame-locals", { side: "top", align: "end" })
        ),
      h.dl.class("locals-list").children(
        entries.map(([name, value]) =>
          h.div
            .key(`local-${name}`)
            .class("local")
            .children(
              h.dt.class("mono").children(name),
              h.dd.class("mono", "tabular", `local-${typeof value}`).children(scalarText(value))
            )
        )
      )
    )

const SourceFolio = (h: H, model: AppModel, session: Session, node: FlowNode) => {
  const info = Workflows[session.workflowId]
  const facts = factsOf(node)
  const line = lineOf(session.workflowId, node)
  return h.aside
    .class("source-folio")
    .attrs({ id: "workflow-source", "aria-label": "Workflow source" })
    .children(
      h.header
        .class("source-head")
        .children(
          h.div
            .class("source-title")
            .children(
              h.span.class("source-file", "mono").children(`${info.functionName}(flow)`),
              h.span
                .class("source-sub")
                .children(`Plain TypeScript · ${askCount(session.workflowId)} pause points · no await or replay`)
            ),
          h.div
            .class("source-head-right")
            .children(
              facts.frame === null
                ? h.span.class("status-pill", "pill-done", "mono").children("RETURNED")
                : h.span.class("status-pill", "pill-paused", "mono", "tabular").children(`PAUSED · LINE ${line}`),
              explainBtn(h, model, "workflow-source", { side: "bottom", align: "end" })
            )
        ),
      explainCallout(h, model, 4, "workflow-source"),
      SourceListing(h, {
        workflowId: session.workflowId,
        cursors: line > 0 ? [{ line, label: `Paused at line ${line}`, tone: "run" }] : [],
        full: model.fullSource,
        gutter: false,
      }),
      facts.frame !== null
        ? LocalsTable(h, Object.entries(facts.frame.locals), `Values at line ${line}`, model)
        : facts.summary !== null && LocalsTable(h, Object.entries(facts.summary.facts), "Final values", model)
    )
}

// ---------------------------------------------------------------------------------------------------------------
// Ledger Run
// ---------------------------------------------------------------------------------------------------------------

const taxReturnDisclaimer =
  "Illustrative 2024 federal tax model for software demonstration only — simplified rules (omits state tax, AMT, QBI, NIIT, and post-2024 law changes). Not tax, financial, or legal advice; consult a qualified tax professional."

const forkflowColophon =
  "Fictional scenarios and simplified models for demonstrating resumable ForkScript workflows — not tax, financial, or legal advice."

const RunFolio = (h: H, model: AppModel, session: Session) => {
  const node = nodeOf(session, model.runId) ?? session.nodes[0]!
  const ends = pathTo(session, model.trailEnd)
  const trail = ends.some((step) => step.id === node.id) ? ends : pathTo(session, node.id)
  const facts = factsOf(node)
  const busy = model.stepping > 0 || model.session === null
  // An untouched first pause has no earlier step to go back to: the head says what the workflow is about, and the
  // trail appears with the first decision (or a restore, whose root is a step of its own).
  const atStart = trail.length === 1 && !session.woken
  return h.div.class("run-folio").children(
    h.section
      .class("decision-folio")
      .attr("aria-label", "Decision folio")
      .children(
        h.header.class("folio-head", atStart && "at-start").children(
          // A phone shows the workflow's short premise, so the uppercase kicker stays on one line (`styles.css`).
          h.p
            .class("eyebrow", "folio-kicker")
            .children(
              h.span.class("lede-long").children(Workflows[session.workflowId].lede),
              h.span.class("lede-short").children(Workflows[session.workflowId].ledeShort)
            ),
          session.workflowId === "tax-return" &&
            h.p.class("tax-disclaimer").attr("data-disclaimer", "tax-return").children(taxReturnDisclaimer),
          !atStart && Crumbs(h, { session, lane: "run", trail, activeId: node.id, forkId: null })
        ),
        explainCallout(h, model, 2, "decision-prompt"),
        facts.frame !== null
          ? Prompt(h, {
              model,
              session,
              node,
              frame: facts.frame,
              lane: "run",
              busy,
              compact: false,
              // Every paused step offers its own fork, worded by the frame's step (never by the trail's length).
              fork: { enabled: model.session !== null },
            })
          : facts.summary !== null && Terminal(h, model, session.workflowId, facts.summary, false),
        LedgerTable(h, { rows: facts.ledger, sharedRows: 0, caption: "Audit Ledger", model, explain: true }),
        // A phone's Run moves Freeze to URL and Restore URL from the strip to here, under the ledger, so nothing stands
        // between the figures and the code peek; a wider screen keeps them in the strip and hides this (`styles.css`).
        h.div
          .class("mobile-url-footer")
          .attrs({ role: "group", "aria-label": "Save and load" })
          .children(
            ...UrlButtons(h, model, freezeTarget(model, session, node), "footer"),
            explainBtn(h, model, "freeze-url", { side: "top", align: "end", slot: "footer" })
          )
      ),
    SourceFolio(h, model, session, node)
  )
}

// ---------------------------------------------------------------------------------------------------------------
// What-If Split
// ---------------------------------------------------------------------------------------------------------------

const ScenarioColumn = (h: H, model: AppModel, session: Session, split: Split, lane: "a" | "b") => {
  const node = nodeOf(session, split[lane]) ?? session.nodes[0]!
  const fork = nodeOf(session, split.forkId)
  const trail = pathTo(session, node.id)
  const facts = factsOf(node)
  const info = Workflows[session.workflowId]
  const forkLine = fork === undefined ? 0 : lineOf(session.workflowId, fork)
  const forkStep = fork !== undefined && fork.view._tag === "Paused" ? fork.view.frame.step : 0
  const sharedRows = fork === undefined ? 0 : factsOf(fork).ledger.length
  const name = lane === "a" ? "Scenario A" : "Scenario B"
  return h.section
    .key(`scenario-${lane}`)
    .class("scenario", `scenario-${lane}`, model.scenario === lane && "chosen")
    .attrs({ "aria-label": name, "data-scenario": lane })
    .children(
      h.header.class("scenario-head").children(
        h.h2.class("scenario-name").children(name),
        facts.frame === null
          ? h.span.class("scenario-cursor", "mono", "tabular").children("returned")
          : h.a
              .class("scenario-cursor", "mono", "tabular")
              .attrs({
                href: `#split-line-${lineOf(session.workflowId, node)}`,
                title: "Jump to paused line in workflow source",
              })
              .children(`${lane.toUpperCase()} · L${lineOf(session.workflowId, node)} ↓`)
      ),
      h.p.class("fork-marker", "mono", "tabular").children(`⑂ Forked at Step ${forkStep} · line ${forkLine}`),
      Crumbs(h, { session, lane, trail, activeId: node.id, forkId: split.forkId }),
      facts.frame !== null
        ? Prompt(h, { model, session, node, frame: facts.frame, lane, busy: model.stepping > 0, compact: true })
        : facts.summary !== null && Terminal(h, model, session.workflowId, facts.summary, true),
      // A returned scenario's Terminal already carries its figures and outcome: no second, older set beside it.
      facts.frame !== null &&
        h.dl
          .class("scenario-kpis")
          .children(
            h.div.children(
              h.dt(info.primaryLabel),
              h.dd.class("tabular").children(primaryOf(session.workflowId, facts.metrics))
            ),
            h.div.children(
              h.dt(info.secondaryLabel),
              h.dd.class("tabular").children(secondaryOf(session.workflowId, facts.metrics))
            ),
            h.div.class("kpi-status").children(h.dt("Status"), h.dd.children(facts.metrics.status))
          ),
      LedgerTable(h, { rows: facts.ledger, sharedRows, caption: `${name} ledger` }),
      h.div.class("seal-lane-row").children(
        h.button
          .class("btn", lane === "a" ? "btn-cobalt" : "btn-emerald", "seal-lane")
          .attrs({
            type: "button",
            "aria-haspopup": "dialog",
            title:
              facts.frame === null
                ? "Returned branch cannot be frozen: rewind a step first"
                : `Freeze Scenario ${lane.toUpperCase()} into a shareable URL`,
            disabled: facts.frame === null || model.session === null ? "" : undefined,
          })
          .on("click", AppMessage.RequestedSeal({ lane }))
          .children(`Freeze ${lane.toUpperCase()} URL`),
        facts.frame === null && h.span.class("seal-lane-note").children("Returned · rewind a step to freeze")
      )
    )
}

const statusOf = (facts: NodeFacts): string =>
  facts.summary === null ? facts.metrics.status : outcomeLabel(facts.summary.outcome)

/**
 * The last choice a scenario made after the two scenarios parted, such as `Standard Deduction` against `Itemized`;
 * `undefined` while the scenario still sits where they parted.
 */
const divergingChoice = (session: Session, split: Split, lane: "a" | "b"): string | undefined => {
  const common = commonAncestor(session, split.a, split.b)
  if (split[lane] === common) return undefined
  const node = nodeOf(session, split[lane])
  return node === undefined || node.askId === null || node.choice === null
    ? undefined
    : choiceInfo(node.askId, node.choice).label
}

/** The diverging choice's short label for a narrow screen's Scenario A / B toggle tab. */
const divergingChoiceShort = (session: Session, split: Split, lane: "a" | "b"): string | undefined => {
  const common = commonAncestor(session, split.a, split.b)
  if (split[lane] === common) return undefined
  const node = nodeOf(session, split[lane])
  return node === undefined || node.askId === null || node.choice === null
    ? undefined
    : choiceInfo(node.askId, node.choice).short
}

/** B vs A on both figures, each toned by which way its own figure improves. */
const splitDeltas = (session: Session, split: Split) => {
  const info = Workflows[session.workflowId]
  const a = nodeOf(session, split.a)
  const b = nodeOf(session, split.b)
  if (a === undefined || b === undefined) return undefined
  const fa = factsOf(a)
  const fb = factsOf(b)
  return {
    a,
    b,
    fa,
    fb,
    primary: deltaOf(info.primaryFormat, info.better, fa.metrics.primary, fb.metrics.primary),
    secondary: deltaOf(info.secondaryFormat, info.secondaryBetter, fa.metrics.secondary, fb.metrics.secondary),
  }
}

const LaneStatus = (h: H, session: Session, split: Split, lane: "a" | "b", facts: NodeFacts) => {
  const choice = divergingChoice(session, split, lane)
  return h.div
    .class(`status-${lane}`)
    .children(
      h.dt(lane.toUpperCase()),
      h.dd.children(
        h.span.class("spine-choice").children(choice ?? statusOf(facts)),
        choice !== undefined && h.span.class("spine-lane-status").children(statusOf(facts))
      )
    )
}

const DeltaSpine = (h: H, model: AppModel, session: Session, split: Split) => {
  const info = Workflows[session.workflowId]
  const deltas = splitDeltas(session, split)
  if (deltas === undefined) return h.section.class("spine")
  const { a, fa, fb, primary, secondary } = deltas
  const same = split.a === split.b
  const canDiverge = same && a.view._tag === "Paused" && a.view.frame.options.length > 1
  return h.section
    .class("spine", same && "same")
    .attrs({ "aria-label": "Live difference (B vs A)", "aria-live": "polite" })
    .children(
      h.div
        .class("spine-head")
        .children(
          h.p.class("spine-eyebrow", "mono").children("B vs A · live difference"),
          h.span.class("spine-mobile-tag", "mono").children("B vs A"),
          explainBtn(h, model, "compare-branches", { side: "bottom", align: "center" })
        ),
      h.div
        .class("spine-figure", `delta-${primary.tone}`)
        .children(
          h.span.class("spine-value", "tabular").children(primary.text),
          h.span
            .class("spine-caption")
            .children(
              (fa.summary !== null && fb.summary !== null
                ? info.settledPrimaryLabel
                : fa.summary === null && fb.summary === null
                  ? info.primaryLabel
                  : info.id === "spend-approval"
                    ? "total spend"
                    : info.id === "dunning-recovery"
                      ? "ARR"
                      : info.primaryLabel
              )
                .toLowerCase()
                .replace(/\barr\b/g, "ARR")
            )
        ),
      h.div
        .class("spine-figure", "spine-secondary", `delta-${secondary.tone}`)
        .children(
          h.span.class("spine-value", "tabular").children(secondary.text),
          h.span.class("spine-caption").children(info.secondaryLabel.toLowerCase())
        ),
      h.dl
        .class("spine-status")
        .children(LaneStatus(h, session, split, "a", fa), LaneStatus(h, session, split, "b", fb)),
      canDiverge
        ? h.button
            .class("btn", "btn-ink", "diverge-btn")
            .attrs({ type: "button", disabled: model.stepping > 0 ? "" : undefined })
            .on("click", AppMessage.ClickedAutoDiverge())
            .children("Compare two choices")
        : same &&
            h.p
              .class("spine-note")
              .children(
                a.view._tag === "Finished"
                  ? "Both scenarios finished on this path. Rewind either trail."
                  : "Both scenarios are at this step. Pick a choice on either side."
              )
    )
}

const SplitFolio = (h: H, model: AppModel, session: Session) => {
  const split = model.split
  if (split === null) {
    return h.section
      .class("empty-folio")
      .children(
        h.p.children("This workflow has finished on every branch shown. Rewind the run, then fork."),
        h.button
          .class("btn", "btn-primary")
          .attrs({ type: "button" })
          .on("click", AppMessage.ClickedForkWhatIf())
          .children("Fork here")
      )
  }
  const a = nodeOf(session, split.a)
  const b = nodeOf(session, split.b)
  const factsA = a === undefined ? undefined : factsOf(a)
  const factsB = b === undefined ? undefined : factsOf(b)
  const cursors: Array<Cursor> = []
  const lineA = a === undefined ? 0 : lineOf(session.workflowId, a)
  const lineB = b === undefined ? 0 : lineOf(session.workflowId, b)
  if (lineA > 0) cursors.push({ line: lineA, label: `A · L${lineA}`, tone: "a" })
  if (lineB > 0) cursors.push({ line: lineB, label: `B · L${lineB}`, tone: "b" })
  const branchLocals = (lane: "a" | "b", facts: NodeFacts | undefined, line: number) => {
    if (facts === undefined) return false
    const entries =
      facts.frame !== null
        ? Object.entries(facts.frame.locals)
        : facts.summary !== null
          ? Object.entries(facts.summary.facts)
          : []
    const caption =
      facts.frame !== null
        ? `Scenario ${lane.toUpperCase()} · Values at line ${line}`
        : `Scenario ${lane.toUpperCase()} · Final values`
    return h.div
      .key(`split-locals-${lane}`)
      .class("split-locals-card", `split-locals-${lane}`)
      .children(LocalsTable(h, entries, caption))
  }
  const choiceA = divergingChoiceShort(session, split, "a")
  const choiceB = divergingChoiceShort(session, split, "b")
  return h.div
    .class("split-folio")
    .attr("data-scenario", model.scenario)
    .children(
      ToggleGroup(h, {
        key: "scenario",
        props: { value: [model.scenario], items: [{ value: "a" }, { value: "b" }] },
        onEmit: ({ value }) => AppMessage.ToggledScenarioGroup({ value }),
        view: (toggleGroup) =>
          toggleGroup.root(h.div.class("seg", "scenario-seg").attr("aria-label", "Scenario shown")).children(
            toggleGroup
              .item({
                element: h.button
                  .key("a")
                  .attrs({ "data-scenario": "a", "aria-label": choiceA ? `Scenario A: ${choiceA}` : "Scenario A" }),
                value: "a",
              })
              .children(
                "Scenario A",
                choiceA !== undefined && h.span.class("scenario-tab-choice").children(` · ${choiceA}`)
              ),
            toggleGroup
              .item({
                element: h.button
                  .key("b")
                  .attrs({ "data-scenario": "b", "aria-label": choiceB ? `Scenario B: ${choiceB}` : "Scenario B" }),
                value: "b",
              })
              .children(
                "Scenario B",
                choiceB !== undefined && h.span.class("scenario-tab-choice").children(` · ${choiceB}`)
              )
          ),
      }),
      model.explainAll && h.div.class("explain-strip-wrap").children(explainCallout(h, model, 2, "compare-branches")),
      h.div
        .class("diptych")
        .children(
          ScenarioColumn(h, model, session, split, "a"),
          DeltaSpine(h, model, session, split),
          ScenarioColumn(h, model, session, split, "b")
        ),
      h.div
        .class("mobile-url-footer", "mobile-split-footer")
        .attrs({ role: "group", "aria-label": "Save and load" })
        .children(
          h.button
            .class("btn", "btn-quiet", "fork-btn")
            .attrs({
              type: "button",
              "aria-label": "Re-fork from A",
              title: "Fork both scenarios again from Scenario A's paused step",
              disabled: canRefork(model, session) ? undefined : "",
            })
            .on("click", AppMessage.ClickedForkWhatIf())
            .children(
              h.span.class("btn-glyph").attr("aria-hidden", "true").children("⑂"),
              ...buttonLabel(h, "Re-fork from A", "Re-fork")
            ),
          ...UrlButtons(h, model, freezeTarget(model, session, a), "footer"),
          explainBtn(h, model, "freeze-url", { side: "top", align: "end", slot: "footer" })
        ),
      h.section
        .class("inspector")
        .attrs({ id: "split-source", "aria-label": "Source inspector with both cursors" })
        .children(
          h.header
            .class("source-head")
            .children(
              h.div
                .class("source-title")
                .children(
                  h.span.class("source-file", "mono").children(`${Workflows[session.workflowId].functionName}(flow)`),
                  h.span
                    .class("source-sub")
                    .children(
                      lineA > 0 && lineB > 0
                        ? "Both branches paused inside this function"
                        : lineA > 0 || lineB > 0
                          ? "One branch paused, one returned"
                          : "Both branches returned from this function"
                    )
                ),
              h.div
                .class("source-head-right")
                .children(
                  h.span
                    .class("cursor-legend")
                    .children(
                      h.span.class("code-pill", "pill-a").children(lineA > 0 ? `A · L${lineA}` : "A · done"),
                      h.span.class("code-pill", "pill-b").children(lineB > 0 ? `B · L${lineB}` : "B · done")
                    ),
                  explainBtn(h, model, "dual-inspector", { side: "top", align: "end" })
                )
            ),
          explainCallout(h, model, 3, "dual-inspector"),
          h.div
            .class("inspector-body")
            .children(
              SourceListing(h, { workflowId: session.workflowId, cursors, full: model.fullSource, gutter: true }),
              h.div
                .class("inspector-locals")
                .children(branchLocals("a", factsA, lineA), branchLocals("b", factsB, lineB))
            )
        )
    )
}

// ---------------------------------------------------------------------------------------------------------------
// Audit Policy
// ---------------------------------------------------------------------------------------------------------------

const filters: ReadonlyArray<{ readonly value: AuditFilter; readonly label: string }> = [
  { value: "all", label: "All" },
  { value: "optimal", label: "Optimal / Approved" },
  { value: "risk", label: "Rejected / Risk" },
]

const PathChoices = (h: H, path: AuditPath) =>
  h.ol.class("path-steps").children(
    path.choices.map((step, index) =>
      h.li
        .key(`s-${index}`)
        .class("path-step", `tone-${choiceInfo(step.askId, step.choice).tone}`)
        .children(choiceInfo(step.askId, step.choice).label)
    )
  )

/**
 * The way out of a failure panel: a link to the same workflow and mode with any `?save=` left off, so following it opens
 * a fresh session instead of retrying the link that failed (a reload would keep `?save=` and fail again). Without
 * JavaScript, or with a modified or middle click, the link is simply followed; a plain click on the live page runs
 * `ClickedStartFresh`, which always opens a brand-new session, even when the route already reads clean (a restored
 * session's does) and following the link alone would keep the session that failed.
 */
const StartFresh = (h: H, model: AppModel, next: string) =>
  h.div.class("audit-failed-next").children(
    h.p.children(next),
    h.a
      .class("btn", "btn-quiet", "start-fresh", "start-fresh-btn")
      .attr("href", AppRoute.Flow.href({ search: { wf: model.workflowId, mode: model.mode } }))
      .on("click", (click) => (isPlainClick(click) ? AppMessage.ClickedStartFresh() : undefined), {
        preventDefault: true,
      })
      .children("Start fresh")
  )

const AuditFolio = (
  h: H,
  model: AppModel,
  workflowId: WorkflowId,
  report: AuditReport | null,
  waiting: boolean,
  session: Session | undefined,
  /** Why no report will come, when the VM refused to open or audit: shown as a failure, never as a pending audit. */
  failure: string | undefined
) => {
  const info = Workflows[workflowId]
  const root = session?.nodes[0]
  const wokenStep =
    session?.woken === true && root !== undefined && root.view._tag === "Paused" ? root.view.frame.step : undefined
  if (report === null && failure !== undefined) {
    return h.section
      .class("audit-pending", "audit-failed")
      .attrs({ role: "alert" })
      .children(
        h.p.class("eyebrow").children("Verify Rules"),
        h.h2.children("Couldn't verify policy rules"),
        h.p.class("audit-failed-reason").children(failure),
        StartFresh(h, model, "Start a fresh session of this workflow, or switch workflows above.")
      )
  }
  if (report === null) {
    return h.section
      .class("audit-pending")
      .attrs({ role: "status" })
      .children(
        h.p.class("eyebrow").children("Verify Rules"),
        h.h2.children(
          wokenStep !== undefined
            ? `Exploring every reachable path from the restored Step ${wokenStep}…`
            : waiting
              ? "Exploring every reachable path…"
              : "Preparing policy verification…"
        )
      )
  }
  const min = report.paths[report.minIndex]
  const max = report.paths[report.maxIndex]
  const extremes = extremesOf(workflowId, report)
  const counts = new Map<string, number>()
  for (const path of report.paths) counts.set(path.outcome, (counts.get(path.outcome) ?? 0) + 1)
  const shown = report.paths.filter(
    (path) => model.auditFilter === "all" || categoryOf(workflowId, path, report) === model.auditFilter
  )
  const violations = report.invariants.reduce((total, invariant) => total + invariant.violations, 0)
  return h.div.class("audit-folio").children(
    h.section.class("audit-head").children(
      h.div
        .class("audit-title")
        .children(
          h.div
            .class("section-head-title")
            .children(
              h.p.class("eyebrow").children("Policy verification"),
              explainBtn(h, model, "policy-verification", { side: "bottom", align: "start" })
            ),
          h.h2
            .class("audit-headline")
            .children(
              violations === 0
                ? `Every reachable path proved · ${plural(report.stats.reachablePaths, "path")}`
                : `${plural(violations, "violation")} found`
            ),
          h.p
            .class("audit-lede")
            .children(
              wokenStep !== undefined
                ? `Audited from the restored pause at Step ${wokenStep}: every path below starts there. `
                : "",
              "ForkFlow resumed this TypeScript function across every choice at every pause point and verified each completed ",
              "path against the rules below, with no separate model to maintain."
            ),
          workflowId === "tax-return" &&
            h.p
              .class("tax-disclaimer", "audit-disclaimer")
              .attr("data-disclaimer", "tax-return-audit")
              .children(taxReturnDisclaimer)
        ),
      h.button
        .class("btn", "btn-primary", "compare-btn")
        .attrs({
          type: "button",
          disabled: model.session === null || model.walking || extremes === undefined ? "" : undefined,
        })
        .on("click", AppMessage.ClickedCompareExtremes())
        .children("Compare Best vs. Worst")
    ),
    explainCallout(h, model, 1, "policy-verification"),
    h.ul
      .class("stamps")
      .attr("aria-label", "Policy invariants")
      .children(
        report.invariants.map((invariant) => {
          const proved = invariant.violations === 0
          const about = invariantInfo(invariant.id)
          return h.li
            .key(`inv-${invariant.id}`)
            .class("stamp", proved ? "proved" : "violated")
            .children(
              h.span
                .class("stamp-mark", "mono")
                .children(proved ? "PROVED · 0 VIOLATIONS" : `VIOLATED · ${invariant.violations}`),
              h.span.class("stamp-label").children(about.label),
              h.code.class("stamp-statement").children(about.statement),
              h.span.class("stamp-checked", "tabular").children(`${invariant.checked} paths checked`)
            )
        })
      ),
    explainCallout(h, model, 2, "audit-metrics"),
    h.div.class("audit-grid").children(
      h.section
        .class("bounds")
        .attr("aria-label", "Outcome bounds")
        .children(
          h.h3.class("section-title").children("Outcome bounds"),
          h.dl
            .class("bounds-list")
            .children(
              h.div.children(
                h.dt.class("bound-min").children(`Min ${info.boundsLabel.toLowerCase()}`),
                h.dd
                  .class("tabular", "mono")
                  .children(min === undefined ? "—" : formatFigure(info.primaryFormat, min.metrics.primary))
              ),
              h.div.children(
                h.dt.class("bound-max").children(`Max ${info.boundsLabel.toLowerCase()}`),
                h.dd
                  .class("tabular", "mono")
                  .children(max === undefined ? "—" : formatFigure(info.primaryFormat, max.metrics.primary))
              ),
              ...[...counts.entries()].map(([outcome, count]) =>
                h.div
                  .key(`count-${outcome}`)
                  .children(
                    h.dt(`${outcomeLabel(outcome)} paths`),
                    h.dd.class("tabular", "mono", `tone-${outcomeTone(workflowId, outcome)}`).children(String(count))
                  )
              )
            )
        ),
      h.section
        .class("search-metrics")
        .attr("aria-label", "Search metrics")
        .children(
          h.div
            .class("section-head-title")
            .children(
              h.h3.class("section-title").children("Search"),
              explainBtn(h, model, "audit-metrics", { side: "bottom", align: "end" })
            ),
          h.dl
            .class("bounds-list")
            .children(
              h.div.children(
                h.dt("Reachable paths"),
                h.dd.class("tabular", "mono").children(String(report.stats.reachablePaths))
              ),
              h.div.children(
                h.dt("Decisions explored"),
                h.dd.class("tabular", "mono").children(String(report.stats.decisionsExplored))
              ),
              h.div.children(
                h.dt("Branches resumed"),
                h.dd.class("tabular", "mono").children(String(report.stats.resumes))
              ),
              h.div.children(
                h.dt("Branches released"),
                h.dd.class("tabular", "mono").children(String(report.stats.aborted))
              ),
              h.div.children(h.dt("Intake runs"), h.dd.class("tabular", "mono").children(String(report.intakeRuns))),
              h.div.children(
                h.dt("Duration"),
                h.dd.class("tabular", "mono").children(`${report.durationMs.toFixed(1)} ms`)
              )
            )
        )
    ),
    h.section
      .class("paths")
      .attr("aria-label", "Reachable paths ledger")
      .children(
        h.header.class("paths-head").children(
          h.div
            .class("section-head-title")
            .children(
              h.h3.class("section-title").children("Reachable paths ledger"),
              explainBtn(h, model, "reachable-paths", { side: "bottom", align: "start" })
            ),
          ToggleGroup(h, {
            key: "audit-filter",
            props: { value: [model.auditFilter], items: filters.map(({ value }) => ({ value })) },
            onEmit: ({ value }) => AppMessage.ToggledAuditFilter({ value }),
            view: (toggleGroup) =>
              toggleGroup
                .root(h.div.class("seg", "seg-sm", "filter-seg").attr("aria-label", "Filter paths"))
                .children(
                  filters.map(({ label, value }) =>
                    toggleGroup.item({ element: h.button.key(value).attr("data-filter", value), value }).children(label)
                  )
                ),
          }),
          h.span.class("paths-count", "tabular").children(`${shown.length} of ${report.paths.length}`)
        ),
        explainCallout(h, model, 3, "reachable-paths"),
        h.div.class("paths-scroll").children(
          h.table.class("paths-table").children(
            h.thead.children(
              h.tr.children(
                h.th.attrs({ scope: "col" }).class("col-no").children("#"),
                h.th.attrs({ scope: "col" }).children("Decisions"),
                h.th.attrs({ scope: "col" }).children("Outcome"),
                // Every path here has returned: its figure is settled, never still pending.
                h.th.attrs({ scope: "col" }).class("col-amount").children(info.settledPrimaryLabel),
                h.th.attrs({ scope: "col" }).class("col-amount").children(info.secondaryLabel),
                h.th.attrs({ scope: "col" }).class("col-action").children(h.span.class("sr-only").children("Inspect"))
              )
            ),
            h.tbody.children(
              shown.map((path) => {
                const category = categoryOf(workflowId, path, report)
                return h.tr
                  .key(`path-${path.index}`)
                  .class(`cat-${category}`)
                  .attr("data-path", String(path.index))
                  .children(
                    h.td.class("col-no", "tabular").children(String(path.index + 1).padStart(2, "0")),
                    h.td.class("col-steps").children(PathChoices(h, path)),
                    h.td
                      .class("col-outcome")
                      .children(
                        h.span
                          .class("outcome-chip", `tone-${outcomeTone(workflowId, path.outcome)}`)
                          .children(outcomeLabel(path.outcome))
                      ),
                    h.td
                      .class("col-amount", "tabular")
                      .children(formatFigure(info.primaryFormat, path.metrics.primary)),
                    h.td
                      .class("col-amount", "tabular")
                      .children(formatFigure(info.secondaryFormat, path.metrics.secondary)),
                    h.td.class("col-action").children(
                      h.button
                        .class("btn", "btn-link", "inspect-btn")
                        .attrs({ type: "button", disabled: model.session === null || model.walking ? "" : undefined })
                        .on("click", AppMessage.ClickedInspectPath({ index: path.index }))
                        .children("Open in Run")
                    )
                  )
              })
            )
          )
        )
      )
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------------------------------------------

const NotFoundPage = (h: H) =>
  h.main.class("workspace", "missing").children(
    h.section.class("missing-card").children(
      h.p.class("eyebrow", "mono").children("404 · Page not found"),
      h.h1.class("missing-title").children("This workflow page doesn't exist"),
      h.p.children("Pick a workflow to run step-by-step, compare branches, or verify every path."),
      h.a
        .class("btn", "btn-primary")
        .attr("href", AppRoute.Flow.href({ search: {} }))
        .children("Open Tax Return")
    )
  )

const Workspace = (
  h: H,
  model: AppModel,
  initial: InitialState | undefined,
  result: AsyncResult.AsyncResult<InitialState, unknown>
) => {
  const session = shownSession(model, initial)
  if (model.mode === "audit") {
    const waiting = model.auditing || AsyncResult.isInitial(result) || (AsyncResult.isSuccess(result) && result.waiting)
    return AuditFolio(
      h,
      model,
      model.workflowId,
      auditOf(model, initial),
      waiting,
      session,
      auditFailureOf(model, result)
    )
  }
  if (session === undefined) {
    return h.section
      .class("audit-pending")
      .attrs({ role: "status" })
      .children(
        h.p.class("eyebrow").children(Workflows[model.workflowId].title),
        h.h2.children(AsyncResult.isFailure(result) ? "Couldn't open this workflow." : "Preparing workflow…"),
        AsyncResult.isFailure(result) &&
          StartFresh(h, model, "Start a fresh session of this workflow, or switch workflows above.")
      )
  }
  if (model.mode === "split") {
    return model.session === null
      ? h.section.class("audit-pending").attrs({ role: "status" }).children(h.h2.children("Opening both branches…"))
      : SplitFolio(h, model, session)
  }
  return RunFolio(h, model, session)
}

/**
 * Why Verify Rules has no report coming, if it has none: the page's settled query failed with no session to audit (as a
 * refused `?save=` does on the server, where the session's open is still pending, and stays refused once it lands), or
 * the VM refused to open or audit the session (its notice). Otherwise an open or an audit still in flight is never a
 * failure.
 */
const auditFailureOf = (
  model: AppModel,
  result: AsyncResult.AsyncResult<InitialState, unknown>
): string | undefined => {
  if (AsyncResult.isFailure(result) && !result.waiting && model.session === null) {
    return (
      model.notice ??
      (saveTokenOf(model.route) !== null
        ? "Couldn't restore this saved link, so there is no workflow to verify."
        : "Couldn't verify this workflow.")
    )
  }
  if (model.auditing || model.opening !== null) return undefined
  return model.notice ?? undefined
}

const activeNodeOf = (model: AppModel, session: Session | undefined): FlowNode | undefined => {
  if (session === undefined) return undefined
  const id =
    model.mode === "split" && model.split !== null ? model.split.a : model.mode === "audit" ? rootId : model.runId
  return nodeOf(session, id) ?? session.nodes[0]
}

const workflowTabs = WorkflowIds.map((value) => ({ value }))

/** What the page says when the link it loaded with (`?save=` or `#save=`) doesn't decode: a fresh workflow is open underneath. */
export const restoreFailed = "That saved link couldn't be restored — showing a fresh workflow instead."

/** What the page says when a malformed `#save=` is pasted into an open page: nothing the visitor had changes. */
export const restoreKept = "That saved link couldn't be restored — keeping your current workflow."

/** The alert a malformed save link leaves on the page, if any: which one says what the page kept. */
export const restoreNoticeOf = (model: AppModel): string | undefined =>
  model.brokenSave === "kept"
    ? restoreKept
    : model.brokenSave === "fresh" || hasMalformedSave(model.route)
      ? restoreFailed
      : undefined

/**
 * One quiet line under a wide screen's workspace: what each action does from here, naming the paused line in the Run.
 * A phone hides it (`styles.css`), keeping its fold for the decision.
 */
export const workspaceCueOf = (
  model: AppModel,
  session: Session | undefined,
  audit: AuditReport | null = null
): string | null => {
  const node = model.mode === "run" ? activeNodeOf(model, session) : undefined
  const line = session !== undefined && node !== undefined ? lineOf(session.workflowId, node) : 0
  if (line > 0) {
    const compareCue =
      model.split !== null &&
      (model.split.forkId !== node?.id || model.split.a !== node?.id || model.split.b !== node?.id)
        ? "Fork & Compare to reopen your split"
        : "Fork & Compare to branch from here"
    return `Pick a choice to resume line ${line} · ${compareCue} · Verify Rules to prove every path`
  }
  if (model.mode === "split") {
    const state = splitState(model, session)
    return state === "both-done"
      ? "Both branches finished · Rewind either trail to the fork · Verify Rules to prove every path"
      : state === "one-done"
        ? "Step the paused branch · Freeze it to a URL · Rewind to the fork to try another path"
        : "Step either branch · Freeze a paused branch to a URL · Rewind to the fork to try another path"
  }
  if (model.mode === "audit") {
    // Only a finished report may say every path verified: while exploring, or after a failure, there is no cue.
    return audit === null
      ? null
      : "Every reachable path verified · Click Open in Run on any row · Compare Best vs. Worst"
  }
  if (node !== undefined && factsOf(node).summary !== null) {
    return "Click any step in the trail to rewind without replaying intake · Verify Rules to prove every path"
  }
  return "Fork & Compare to branch without replaying intake · Freeze to URL to share a paused step · Verify Rules to prove every path"
}

/**
 * How many scenarios in Fork & Compare have finished: `"both-done"`, `"one-done"`, or `"both-live"` (including a cold
 * `?mode=split` still opening its session).
 */
const splitState = (model: AppModel, session: Session | undefined): "both-live" | "one-done" | "both-done" => {
  if (model.split === null || session === undefined) return "both-live"
  const finished = (id: NodeId) => {
    const node = nodeOf(session, id)
    return node !== undefined && node.view._tag === "Finished"
  }
  const doneA = finished(model.split.a)
  const doneB = finished(model.split.b)
  return doneA && doneB ? "both-done" : doneA || doneB ? "one-done" : "both-live"
}

const WorkspaceCue = (h: H, model: AppModel, session: Session | undefined, audit: AuditReport | null) => {
  const cue = workspaceCueOf(model, session, audit)
  return cue !== null && h.p.class("workspace-cue").children(cue)
}

export const webMcpStateAt = (model: AppModel, result: AsyncResult.AsyncResult<InitialState, unknown>): WebMcpState => {
  const initial = initialOf(result)
  const session = shownSession(model, initial)
  const flow = model.route._tag === "Flow"
  const audit = flow ? auditOf(model, initial) : null
  return forkflowWebMcpStateOf({
    found: flow,
    workflowId: model.workflowId,
    mode: model.mode,
    session,
    live: model.session !== null,
    runId: model.runId,
    trailEnd: model.trailEnd,
    split: model.split,
    scenario: model.scenario,
    audit,
    auditFilter: model.auditFilter,
    opening: model.opening !== null,
    stepping: model.stepping > 0,
    walking: model.walking,
    auditing: model.auditing,
    sealing: model.sealing !== null,
    waking: model.waking !== null,
    requestSeq: model.requestSeq,
    sealOpen: model.sealOpen,
    seal: model.seal,
    dialogNotice: model.dialogNotice?.text ?? null,
    notice: model.notice,
    cue: flow ? workspaceCueOf(model, session, model.mode === "audit" ? audit : null) : null,
    fullSource: model.fullSource,
    explainAll: model.explainAll,
    explainTopic: model.explainTopic,
  })
}

const appView = AppDef.view((h, model) => {
  const result = h.queries.initial
  const initial = AsyncResult.isSuccess(result) ? result.value : undefined
  const session = shownSession(model, initial)
  const flow = model.route._tag === "Flow"
  const restoreNotice = restoreNoticeOf(model)
  const audit = flow && model.mode === "audit" ? auditOf(model, initial) : null
  // Verify Rules' failure panel carries the VM's refusal itself, so the sheet doesn't repeat it as a notice.
  const auditFailure = flow && model.mode === "audit" && audit === null ? auditFailureOf(model, result) : undefined
  return h.div
    .class("app")
    .attrs({
      "data-route": model.route._tag,
      "data-mode": model.mode,
      "data-workflow": model.workflowId,
      "data-live": model.session === null ? "false" : "true",
      "data-explain-active": model.explainAll ? "true" : "false",
      // Whether a Run or Split folio is on screen, with its own Freeze / Restore footer for a phone (`styles.css`).
      "data-has-folio":
        flow &&
        ((model.mode === "run" && session !== undefined) ||
          (model.mode === "split" && model.session !== null && model.split !== null))
          ? "true"
          : "false",
    })
    .children(
      Tabs(h, {
        key: "workflows",
        props: { value: flow ? model.workflowId : null, tabs: workflowTabs },
        onEmit: { Selected: ({ value }) => AppMessage.SelectedWorkflowTab({ value }) },
        view: (tabs) =>
          tabs.root(h.div.class("frame")).children(
            // ForkFlow owns the top-left corner; the three workflows and the way to all ten demos read as one group, and
            // the modes sit flush right. A phone puts Demos opposite ForkFlow instead (`styles.css`).
            h.header.class("masthead").children(
              Brand(h),
              tabs
                .list(h.nav.class("workflow-tabs").attr("aria-label", "Workflows"))
                .children(
                  WorkflowIds.map((id) =>
                    tabs
                      .tab({ element: h.button.key(id).attr("data-workflow", id), value: id })
                      .children(
                        h.span.class("tab-no", "tabular", "mono").children(Workflows[id].numeral),
                        h.span.class("tab-title").children(Workflows[id].title)
                      )
                  )
                ),
              h.div.class("masthead-right").children(
                flow &&
                  h.button
                    .class("explain-toggle")
                    .attrs({
                      type: "button",
                      "aria-pressed": model.explainAll ? "true" : "false",
                      "aria-label": model.explainAll ? "Hide explanations" : "Explain this page",
                      title: model.explainAll ? "Hide explanations (Esc)" : "Explain every pane and ForkScript concept",
                      "data-explain-toggle": "",
                    })
                    .on("click", AppMessage.ToggledExplainAll())
                    .children(
                      h.span.class("explain-toggle-glyph").attr("aria-hidden", "true").children("?"),
                      h.span.class("explain-toggle-label").children("Explain")
                    ),
                flow &&
                  (() => {
                    const freeze = freezeTarget(model, session, activeNodeOf(model, session))
                    const canFreeze = model.mode !== "audit" && model.session !== null && !freeze.finished
                    return h.button
                      .class("masthead-freeze")
                      .attrs({
                        type: "button",
                        "aria-haspopup": "dialog",
                        "aria-label": canFreeze ? freeze.label : "Restore URL",
                        title: canFreeze ? "Freeze this paused step into a shareable URL" : "Open a frozen link",
                      })
                      .on(
                        "click",
                        canFreeze ? AppMessage.RequestedSeal({ lane: freeze.lane }) : AppMessage.ClickedWakeSave()
                      )
                      .children(h.span.class("masthead-freeze-pill").children(canFreeze ? "Freeze" : "Restore"))
                  })(),
                DemosLink(h, AppMessage.ClickedDemosLink())
              ),
              ModeGroup(h, model)
            ),
            // A workflow page draws its notices inside the sheet, under the strip; the 404 keeps them above its card.
            !flow &&
              restoreNotice !== undefined &&
              h.p.class("notice", "tone-error").attrs({ role: "alert" }).children(restoreNotice),
            !flow && model.notice !== null && h.p.class("notice").attrs({ role: "status" }).children(model.notice),
            // The page's `<main>` landmark holds the tab panel, so `role="tabpanel"` never replaces it.
            flow
              ? h.main.class("workspace").children(
                  // The page's one `h1`, for assistive tech: the folios' questions and headlines are its `h2`s.
                  h.h1.class("sr-only").children(`${Workflows[model.workflowId].title} · ${modeLabels[model.mode]}`),
                  model.explainAll && ExplainBanner(h, AppMessage.ToggledExplainAll()),
                  // One framed folio sheet: the figures and Freeze / Load as its top band, the mode's folio below a hairline.
                  h.div
                    .class("workspace-sheet")
                    .attr("data-mode", model.mode)
                    .children(
                      Strip(h, model, {
                        info: Workflows[model.workflowId],
                        session,
                        node: activeNodeOf(model, session),
                        audit,
                      }),
                      model.explainAll &&
                        model.mode !== "audit" &&
                        h.div.class("explain-strip-wrap").children(explainCallout(h, model, 1, "intake")),
                      restoreNotice !== undefined &&
                        h.p.class("notice", "tone-error").attrs({ role: "alert" }).children(restoreNotice),
                      model.notice !== null &&
                        model.notice !== auditFailure &&
                        h.p.class("notice").attrs({ role: "status" }).children(model.notice),
                      tabs
                        .panel({ element: h.div.class("workspace-panel"), value: model.workflowId })
                        ?.children(Workspace(h, model, initial, result))
                    ),
                  WorkspaceCue(h, model, session, audit),
                  h.footer
                    .class("workspace-colophon")
                    .attr("data-disclaimer", "forkflow-colophon")
                    .children(forkflowColophon)
                )
              : NotFoundPage(h)
          ),
      }),
      h.span
        .key("webmcp")
        .attrs({ hidden: "" })
        .onMount(ForkflowWebMcp({ state: webMcpStateAt(model, result) })),
      SealDialog(h, {
        key: `seal-${model.wakes}`,
        props: {
          open: model.sealOpen,
          seal: model.seal,
          sealing: model.sealing !== null,
          waking: model.waking !== null,
          notice: model.dialogNotice,
        },
        onEmit: {
          RequestedCopy: ({ text, what }) => AppMessage.RequestedCopySealDialog({ text, what }),
          RequestedWake: ({ text }) => AppMessage.RequestedWakeSealDialog({ text }),
          RequestedClose: () => AppMessage.RequestedCloseSealDialog(),
        },
      })
    )
})

const titleOf = (model: AppModel): string =>
  model.route._tag === "NotFound"
    ? "Not found · ForkFlow"
    : `${Workflows[model.workflowId].title} · ${modeLabels[model.mode]} · ForkFlow`

/** A `#save=` link pasted into the address bar while the page is open. */
const saveHashChanges = Subscription.make(
  "save-hash",
  Stream.unwrap(
    Effect.gen(function* () {
      const links = yield* SaveLinks
      return links.watchHash
    })
  ).pipe(Stream.map((hash) => AppMessage.ChangedSaveHash({ hash })))
)

/**
 * The live session's lease, for as long as the page shows that session. When the page lets go of it (an update
 * replaced it, or the instance unmounted, as Back and Forward remount the page from history) the lease's Stream
 * stops and closes the session in the VM. Closing twice is harmless, so the explicit `CloseSession` of an update and
 * the lease never conflict; the lease is what reaches the sessions an unmount would otherwise leave open.
 */
const sessionLease = (sessionId: SessionId) =>
  Subscription.make("session-lease", sessionId, () =>
    Stream.unwrap(
      Effect.gen(function* () {
        const vm = yield* FlowVm
        return Stream.never.pipe(Stream.ensuring(vm.closeSession(sessionId)))
      })
    )
  )

/**
 * ForkFlow: three straight-line TypeScript workflows run inside a ForkScript VM. Each `flow.ask(...)` is a paused
 * continuation, so the Ledger Run rewinds without replaying, What-If forks resume copies of one continuation, the
 * Audit Policy resumes every option of every pause, and a seal is the continuation itself. It needs its Commands'
 * services; see `App`.
 */
export const initialModelOf = (route: AppRoute): AppModel => {
  const search = searchOfRoute(route)
  return {
    route,
    workflowId: search.wf,
    mode: search.mode,
    sessionKey: sessionKeyOf(route),
    session: null,
    pastedRoot: false,
    liveAudit: null,
    auditing: false,
    runId: rootId,
    trailEnd: rootId,
    split: null,
    scenario: "a",
    requestSeq: firstRequest,
    opening: firstOpening(route),
    stepping: 0,
    walking: false,
    auditFilter: "all",
    fullSource: false,
    sealOpen: false,
    sealing: null,
    seal: null,
    waking: null,
    wakes: 0,
    dialogNotice: null,
    notice: null,
    brokenSave: null,
    explainAll: false,
    explainTopic: null,
    explainSlot: "main",
  }
}

export const AppNoDeps = AppDef.make({
  init: ($) => {
    const search = searchOfRoute($.props.route)
    const opening = firstOpening($.props.route)
    return $.set(initialModelOf($.props.route)).run(
      ...(opening === null
        ? []
        : [OpenSession.make({ workflowId: search.wf, token: saveTokenOf($.props.route), request: opening })]),
      ReadSaveLink.make()
    )
  },
  update,
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
    saveHashChanges,
    ...(model.session === null ? [] : [sessionLease(model.session.sessionId)]),
    ...(model.explainAll && model.explainTopic === null
      ? [HtmlSubscription.shortcuts([{ key: "Escape", message: AppMessage.PressedEscape() }])]
      : []),
  ],
  head: ({ model }) => [HtmlHead.lang("en"), Head.title(titleOf(model))],
  view: appView,
})

/** Every Command Layer the App provides. */
export const AppCommandLayers = [
  OpenSession.layer,
  AuditSession.layer,
  StepChoice.layer,
  WalkPaths.layer,
  SealNode.layer,
  WakeSave.layer,
  CloseSession.layer,
  CopyText.layer,
  ReadSaveLink.layer,
  ClearSaveLink.layer,
] as const

/** ForkFlow with its Commands and query; the VM and the save links come from the entry. */
export const App = AppNoDeps.pipe(Component.provide([...AppCommandLayers, InitialWorkflowState.layer]))
