import { Command, Router, UiStruct } from "@effect/ui"
import { Option, Predicate, Schema } from "effect"

import { loadDemos } from "#components/demos-link"
import type { DialogNotice } from "#components/seal-dialog"
import { askLine } from "#components/workflow-source"
import { extremesOf } from "#domain/catalog"
import { WorkflowIdSchema, FlowModeSchema } from "#domain/flow"
import type { FlowMode, SessionId, NodeId } from "#domain/flow"
import { parseSaveLink } from "#domain/seal-token"
import { childOf, commonAncestor, nearestPaused, nodeOf, pathTo, rootId, withNodes } from "#domain/timeline"
import type { Lane, Split } from "#domain/timeline"

import {
  AuditSession,
  ClearSaveLink,
  CloseSession,
  CopyText,
  OpenSession,
  SealNode,
  StepChoice,
  WakeSave,
  WalkPaths,
} from "./app-commands.ts"
import { AppDef, auditOf, AuditFilterSchema, initialOf, ScenarioSchema } from "./app-state.ts"
import type { AppModel, BrokenSave } from "./app-state.ts"
import { AppRoute, searchOfRoute, sessionKeyOf, saveTokenOf } from "./routes.ts"
import type { FlowSearch } from "./routes.ts"

const navigate = (search: FlowSearch) => Router.push(AppRoute, AppRoute.Flow({ search })).pipe(Command.asNoop)

const isWorkflowId = Schema.is(WorkflowIdSchema)

const isFlowMode = Schema.is(FlowModeSchema)

const isAuditFilter = Schema.is(AuditFilterSchema)

const isScenario = Schema.is(ScenarioSchema)

const isCurrent = (model: AppModel, sessionId: SessionId) => model.session?.sessionId === sessionId

const laneId = (model: AppModel, lane: Lane): NodeId =>
  lane === "run" || model.split === null ? model.runId : model.split[lane]

const moveLane = (split: Split, lane: "a" | "b", id: NodeId): Split =>
  lane === "a" ? UiStruct.evolve(split, { a: id }) : UiStruct.evolve(split, { b: id })

const warn = (text: string): DialogNotice => ({ text, tone: "warn" })

const error = (text: string): DialogNotice => ({ text, tone: "error" })

const leaveSession = AppDef.update(($) =>
  $.evolve({
    session: null,
    previewAudit: null,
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

const ensureSplit = AppDef.update(($) => {
  const { session } = $.model

  if ($.model.mode !== "split" || $.model.split !== null || session === null) {
    return $.model
  }

  const paused = nearestPaused(session, $.model.runId)

  return paused === undefined ? $.model : $.evolve({ split: { forkId: paused.id, a: paused.id, b: paused.id } })
})

const ensureAudit = AppDef.update(($) => {
  const { liveAudit, session } = $.model

  if ($.model.mode !== "audit" || session === null || $.model.auditing) {
    return $.model
  }

  if (liveAudit !== null && liveAudit.sessionId === session.sessionId) {
    return $.model
  }

  const report = auditOf($.model, initialOf($.queries.initial))

  if (report !== null) {
    return $.evolve({ liveAudit: { sessionId: session.sessionId, report } })
  }

  return $.evolve({ auditing: true }).run(AuditSession.make({ sessionId: session.sessionId }))
})

const abandonDialog = AppDef.update(($) =>
  $.evolve({
    requestSeq: (request) => request + 1,
    sealOpen: false,
    guideOpen: false,
    fullSource: false,
    sealing: null,
    seal: null,
    waking: null,
    dialogNotice: null,
  })
)

const jump = (lane: Lane, id: NodeId) =>
  AppDef.update(($) => {
    const { session } = $.model

    if (session === null || nodeOf(session, id) === undefined) {
      return $.model
    }

    if (lane === "run") {
      const onTrail = pathTo(session, $.model.trailEnd).some((node) => node.id === id)

      return $.evolve({ runId: id, trailEnd: onTrail ? $.model.trailEnd : id })
    }

    return $.evolve({ split: (split) => (split === null ? null : moveLane(split, lane, id)) })
  })

const pick = (lane: Lane, choice: string) =>
  AppDef.update(($) => {
    const { session } = $.model

    if (session === null || $.model.stepping > 0 || $.model.walking) {
      return $.model
    }

    const node = nodeOf(session, laneId($.model, lane))

    if (node === undefined || !Predicate.isTagged(node.view, "Paused") || !node.view.frame.options.includes(choice)) {
      return $.model
    }

    const known = childOf(session, node.id, choice)

    if (known !== undefined) {
      return $.combine(jump(lane, known.id))
    }

    return $.evolve({ stepping: (count) => count + 1, notice: null }).run(
      StepChoice.make({ sessionId: session.sessionId, from: node.id, choice, lane })
    )
  })

const laneTitles = { run: "Run", a: "Scenario A", b: "Scenario B" } as const

const freezeLane = (lane: Lane) =>
  AppDef.update(($) => {
    const { session } = $.model

    const opened = $.evolve({
      sealOpen: true,
      dialogNotice: null,
      guideTopic: null,
      guideOpen: false,
      fullSource: false,
    })

    if (session === null) {
      return opened.evolve({ dialogNotice: warn("This workflow is still opening. Try again in a moment.") })
    }

    const id = $.model.mode === "audit" ? rootId : laneId($.model, lane)
    const node = nodeOf(session, id)

    if (node === undefined || !Predicate.isTagged(node.view, "Paused")) {
      return opened.evolve({
        dialogNotice: warn("A finished workflow has nothing left to save. Rewind a step first."),
      })
    }

    const { frame } = node.view
    const origin = $.model.mode === "audit" ? "Audit root" : laneTitles[lane]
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

const wake = (text: string) =>
  AppDef.update(($) => {
    const request = $.model.requestSeq + 1

    return $.evolve({ requestSeq: request, waking: request, dialogNotice: null }).run(WakeSave.make({ text, request }))
  })

const namesSave = (hash: string): boolean => /(?:^|[#&?])save=/iu.test(hash)

const readSaveHash = (hash: string, broken: BrokenSave) =>
  AppDef.update(($) => {
    if (Option.isSome(parseSaveLink(hash))) {
      return $.combine(wake(hash), (next) => next.set(next.model).run(ClearSaveLink.make()))
    }

    return namesSave(hash) ? $.evolve({ brokenSave: broken, notice: null }).run(ClearSaveLink.make()) : $.model
  })

const changedRoute = AppDef.update("ChangedRoute", ($, { route }) => {
  if (Predicate.isTagged(route, "NotFound")) {
    return $.combine(leaveSession, abandonDialog, (next) =>
      next.evolve({ route, opening: null, sessionKey: "", guideOpen: false, guideTopic: null })
    )
  }

  const search = searchOfRoute(route)
  const key = sessionKeyOf(route)
  const live = $.model.session !== null || $.model.opening !== null

  if (key === $.model.sessionKey && live) {
    const modeChanged = search.mode !== $.model.mode
    const invalidate = modeChanged && $.model.waking !== null

    return $.combine(
      (next) =>
        next.evolve({
          route,
          mode: search.mode,
          requestSeq: (seq) => (invalidate ? seq + 1 : seq),
          waking: (waking) => (invalidate ? null : waking),
          guideTopic: (topic) => (modeChanged ? null : topic),
          guideOpen: (open) => open && !modeChanged,
          fullSource: (open) => open && !modeChanged,
          sealOpen: (open) => open && !modeChanged,
        }),
      ensureSplit,
      ensureAudit
    )
  }

  return $.combine(leaveSession, abandonDialog, (next) => {
    const request = next.model.requestSeq + 1

    return next
      .evolve({
        route,
        workflowId: search.wf,
        scenario: "a",
        mode: search.mode,
        sessionKey: key,
        requestSeq: request,
        opening: request,
        auditFilter: "all",
        fullSource: false,
        notice: null,
        brokenSave: null,
        guideTopic: null,
      })
      .run(OpenSession.make({ workflowId: search.wf, token: saveTokenOf(route), request }))
  })
})

const startFresh = AppDef.update(($) => {
  if (!Predicate.isTagged($.model.route, "Flow")) {
    return $.model
  }

  return $.combine(leaveSession, abandonDialog, (next) => {
    const { mode, workflowId } = next.model
    const request = next.model.requestSeq + 1

    return next
      .evolve({
        sessionKey: `${workflowId}|`,
        requestSeq: request,
        opening: request,
        auditFilter: "all",
        fullSource: false,
        scenario: "a",
        notice: null,
        brokenSave: null,
        guideTopic: null,
      })
      .run(OpenSession.make({ workflowId, token: null, request }), navigate({ wf: workflowId, mode }))
  })
})

const searchFor = (model: AppModel, mode: FlowMode): FlowSearch => {
  const save = Predicate.isTagged(model.route, "Flow") ? model.route.search.save : undefined

  return save === undefined ? { wf: model.workflowId, mode } : { wf: model.workflowId, mode, save }
}

export const update = {
  ChangedRoute: changedRoute,
  ClickedDemosLink: AppDef.update("ClickedDemosLink", ($) => $.set($.model).run(loadDemos)),
  ClickedStartFresh: AppDef.update("ClickedStartFresh", ($) => $.combine(startFresh)),
  SelectedWorkflowTab: AppDef.update("SelectedWorkflowTab", ($, { value }) =>
    !isWorkflowId(value) || (value === $.model.workflowId && Predicate.isTagged($.model.route, "Flow"))
      ? $.model
      : $.set($.model).run(navigate({ wf: value, mode: $.model.mode }))
  ),
  ToggledModeGroup: AppDef.update("ToggledModeGroup", ($, { value }) => {
    const [mode] = value

    return mode === undefined ||
      !isFlowMode(mode) ||
      (Predicate.isTagged($.model.route, "Flow") && mode === $.model.mode)
      ? $.model
      : $.set($.model).run(navigate(searchFor($.model, mode)))
  }),
  PickedChoice: AppDef.update("PickedChoice", ($, { choice, lane }) => $.combine(pick(lane, choice))),
  PickedCrumb: AppDef.update("PickedCrumb", ($, { id, lane }) => $.combine(jump(lane, id))),
  ClickedForkWhatIf: AppDef.update("ClickedForkWhatIf", ($) => {
    const { session } = $.model

    if (session === null) {
      return $.model
    }

    const from = $.model.mode === "split" && $.model.split !== null ? $.model.split.a : $.model.runId
    const paused = nearestPaused(session, from)

    if (paused === undefined) {
      return $.model
    }

    const forked = $.evolve({ split: { forkId: paused.id, a: paused.id, b: paused.id }, scenario: "a" })

    return $.model.mode === "split" ? forked : forked.run(navigate(searchFor($.model, "split")))
  }),
  ClickedAutoDiverge: AppDef.update("ClickedAutoDiverge", ($) => {
    const { session, split } = $.model

    if (session === null || split === null || split.a !== split.b || $.model.stepping > 0) {
      return $.model
    }

    const node = nodeOf(session, split.a)

    if (node === undefined || !Predicate.isTagged(node.view, "Paused")) {
      return $.model
    }

    const { options } = node.view.frame
    const [first] = options
    const last = options.at(-1)

    if (first === undefined || last === undefined || first === last) {
      return $.model
    }

    return $.combine(pick("a", first), (next) => {
      const known = childOf(session, node.id, last)

      return known === undefined
        ? next
            .evolve({ stepping: (count) => count + 1 })
            .run(StepChoice.make({ sessionId: session.sessionId, from: node.id, choice: last, lane: "b" }))
        : next.combine(jump("b", known.id))
    })
  }),
  ToggledScenarioGroup: AppDef.update("ToggledScenarioGroup", ($, { value }) => {
    const [scenario] = value

    return scenario === undefined || !isScenario(scenario) ? $.model : $.evolve({ scenario })
  }),
  ClickedSourceToggle: AppDef.update("ClickedSourceToggle", ($) =>
    $.evolve({ fullSource: (full) => !full, guideOpen: false, guideTopic: null, sealOpen: false })
  ),
  ToggledAuditFilter: AppDef.update("ToggledAuditFilter", ($, { value }) => {
    const [filter] = value

    return filter === undefined || !isAuditFilter(filter) ? $.model : $.evolve({ auditFilter: filter })
  }),
  ClickedInspectPath: AppDef.update("ClickedInspectPath", ($, { index }) => {
    const { session } = $.model

    const path = auditOf($.model, initialOf($.queries.initial))?.paths[index]

    if (session === null || path === undefined || $.model.walking) {
      return $.model
    }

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

    if (session === null || extremes === undefined || $.model.walking) {
      return $.model
    }

    return $.evolve({ walking: true, notice: null }).run(
      WalkPaths.make({
        sessionId: session.sessionId,
        from: rootId,
        paths: [extremes.best.choices.map((step) => step.choice), extremes.worst.choices.map((step) => step.choice)],
        target: "compare",
      })
    )
  }),
  RequestedSeal: AppDef.update("RequestedSeal", ($, { lane }) => $.combine(freezeLane(lane))),
  ClickedWakeSave: AppDef.update("ClickedWakeSave", ($) =>
    $.evolve({ sealOpen: true, dialogNotice: null, guideTopic: null, guideOpen: false, fullSource: false })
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
    $.model.opening === request
      ? $.combine(
          (next) =>
            next.evolve({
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
      : $.set($.model).run(CloseSession.make({ sessionId: session.sessionId }))
  ),
  FailedOpenSession: AppDef.update("FailedOpenSession", ($, { message, request }) =>
    $.model.opening === request
      ? $.evolve({ opening: null, notice: `Couldn't open this workflow: ${message}` })
      : $.model
  ),
  SucceededStepChoice: AppDef.update("SucceededStepChoice", ($, { lane, node, sessionId }) => {
    const { session } = $.model

    if (session === null || !isCurrent($.model, sessionId)) {
      return $.model
    }

    const recorded = $.evolve({ stepping: (count) => Math.max(0, count - 1), session: withNodes(session, [node]) })

    if (node.parentId !== laneId($.model, lane)) {
      return recorded
    }

    if (lane === "run") {
      return recorded.evolve({ runId: node.id, trailEnd: node.id })
    }

    return recorded.evolve({ split: (split) => (split === null ? null : moveLane(split, lane, node.id)) })
  }),
  FailedStepChoice: AppDef.update("FailedStepChoice", ($, { message, sessionId }) =>
    isCurrent($.model, sessionId) ? $.evolve({ stepping: 0, notice: message }) : $.model
  ),
  SucceededWalkPaths: AppDef.update("SucceededWalkPaths", ($, { paths, sessionId, target }) => {
    const { session } = $.model

    if (session === null || !isCurrent($.model, sessionId)) {
      return $.model
    }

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
    $.model.sealing === request && isCurrent($.model, sessionId)
      ? $.evolve({ sealing: null, seal, freezes: (count) => count + 1 })
      : $.model
  ),
  FailedSealNode: AppDef.update("FailedSealNode", ($, { message, request, sessionId }) =>
    $.model.sealing === request && isCurrent($.model, sessionId)
      ? $.evolve({ sealing: null, dialogNotice: error(message) })
      : $.model
  ),
  SucceededWakeSave: AppDef.update("SucceededWakeSave", ($, { request, session }) =>
    $.model.waking === request
      ? $.combine(leaveSession, (next) =>
          next
            .evolve({
              workflowId: session.workflowId,
              sessionKey: `${session.workflowId}|`,
              opening: null,
              waking: null,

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
              fullSource: false,
              guideOpen: false,
              guideTopic: null,
              auditFilter: "all",
              scenario: "a",
              runId: session.root.id,
              trailEnd: session.root.id,
              notice: Predicate.isTagged(session.root.view, "Paused")
                ? `Restored saved state at Step ${session.root.view.frame.step} · intake was not replayed`
                : "Restored saved state",
            })
            .run(navigate({ wf: session.workflowId, mode: "run" }))
        )
      : $.set($.model).run(CloseSession.make({ sessionId: session.sessionId }))
  ),
  FailedWakeSave: AppDef.update("FailedWakeSave", ($, { message, request }) =>
    $.model.waking === request
      ? $.evolve({
          waking: null,
          dialogNotice: error(`Couldn't restore: ${message}`),
          notice: $.model.sealOpen ? $.model.notice : `Couldn't restore the saved link: ${message}`,
        })
      : $.model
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

  ToggledGuide: AppDef.update("ToggledGuide", ($) =>
    $.evolve({ guideOpen: (open) => !open, guideTopic: null, fullSource: false, sealOpen: false })
  ),
  OpenedGuide: AppDef.update("OpenedGuide", ($, { topic }) =>
    $.evolve({ guideOpen: true, guideTopic: topic ?? null, fullSource: false, sealOpen: false })
  ),
  ClosedGuide: AppDef.update("ClosedGuide", ($) => $.evolve({ guideOpen: false, guideTopic: null })),
  ClosedSource: AppDef.update("ClosedSource", ($) => $.evolve({ fullSource: false })),
  ToggledSound: AppDef.update("ToggledSound", ($) => $.evolve({ muted: (muted) => !muted })),
  RewoundFork: AppDef.update("RewoundFork", ($) => {
    const { split, stepping } = $.model

    if (split === null || stepping > 0) {
      return $.model
    }

    const { forkId } = split

    return $.evolve({ split: { forkId, a: forkId, b: forkId } })
  }),
}
