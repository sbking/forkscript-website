import { UiStruct } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Predicate, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"

import { ExplainTopicSchema } from "#components/guide"
import { DialogNoticeSchema } from "#components/seal-dialog"
import { AuditReportSchema, FlowModeSchema, NodeIdSchema, SessionIdSchema, WorkflowIdSchema } from "#domain/flow"
import type { AuditReport, InitialState, FlowFailure } from "#domain/flow"
import { SealCardSchema } from "#domain/seal-token"
import { SessionSchema, SplitSchema, rootId } from "#domain/timeline"
import type { Session } from "#domain/timeline"

import { AppMessage } from "./app-message.ts"
import { InitialWorkflowState } from "./queries/initial-workflow-state.ts"
import { AppRoute, saveTokenOf, searchOfRoute, sessionKeyOf } from "./routes.ts"
import type { LocationRoute } from "./routes.ts"

export type InitialResult = AsyncResult.AsyncResult<InitialState, FlowFailure>

export const AppPropsSchema = Schema.Struct({ route: AppRoute })

export type AppProps = typeof AppPropsSchema.Type

export const AuditFilterSchema = Schema.Literals(["all", "optimal", "risk"])

export type AuditFilter = typeof AuditFilterSchema.Type

export const ScenarioSchema = Schema.Literals(["a", "b"])

export const BrokenSaveSchema = Schema.Literals(["fresh", "kept"])

export type BrokenSave = typeof BrokenSaveSchema.Type

export type Scenario = typeof ScenarioSchema.Type

export const LiveAuditSchema = Schema.Struct({ sessionId: SessionIdSchema, report: AuditReportSchema })

export type LiveAudit = typeof LiveAuditSchema.Type

export const AppModelSchema = Schema.Struct({
  route: AppRoute,
  workflowId: WorkflowIdSchema,
  mode: FlowModeSchema,
  previewAudit: Schema.NullOr(Schema.Boolean),

  sessionKey: Schema.String,
  session: Schema.NullOr(SessionSchema),

  pastedRoot: Schema.Boolean,

  liveAudit: Schema.NullOr(LiveAuditSchema),
  auditing: Schema.Boolean,

  runId: NodeIdSchema,

  trailEnd: NodeIdSchema,
  split: Schema.NullOr(SplitSchema),

  scenario: ScenarioSchema,
  requestSeq: Schema.Int,
  opening: Schema.NullOr(Schema.Int),

  stepping: Schema.Int,
  walking: Schema.Boolean,
  auditFilter: AuditFilterSchema,
  fullSource: Schema.Boolean,
  sealOpen: Schema.Boolean,

  sealing: Schema.NullOr(Schema.Int),
  seal: Schema.NullOr(SealCardSchema),

  waking: Schema.NullOr(Schema.Int),

  wakes: Schema.Int,
  freezes: Schema.Int,
  dialogNotice: Schema.NullOr(DialogNoticeSchema),
  notice: Schema.NullOr(Schema.String),

  brokenSave: Schema.NullOr(BrokenSaveSchema),

  guideOpen: Schema.Boolean,

  guideTopic: Schema.NullOr(ExplainTopicSchema),

  muted: Schema.Boolean,
})

export type AppModel = typeof AppModelSchema.Type

const firstRequest = 0

export const firstOpening = (route: LocationRoute): number | null =>
  Predicate.isTagged(route, "Flow") ? firstRequest : null

export const AppDef = Html.component({
  name: "App",
  props: AppPropsSchema,
  model: AppModelSchema,
  message: AppMessage,
  queries: {
    initial: {
      query: InitialWorkflowState,
      args: ({ model }: { readonly model: AppModel }) =>
        Predicate.isTagged(model.route, "Flow") && model.previewAudit !== null
          ? { workflowId: model.workflowId, audit: model.previewAudit, save: saveTokenOf(model.route) }
          : undefined,
    },
  },

  restore: (model, { route }) =>
    UiStruct.evolve(model, {
      sessionKey: sessionKeyOf(route),
      previewAudit: searchOfRoute(route).mode === "audit",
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
      guideOpen: false,
      guideTopic: null,
      fullSource: false,
    }),
})

export const initialOf = (result: InitialResult): InitialState | undefined =>
  AsyncResult.isSuccess(result) ? result.value : undefined

export const auditOf = (model: AppModel, initial: InitialState | undefined): AuditReport | null => {
  const { liveAudit, session } = model

  if (session !== null && liveAudit !== null && liveAudit.sessionId === session.sessionId) {
    return liveAudit.report
  }

  if (model.pastedRoot || model.previewAudit === null) {
    return null
  }

  return initial !== undefined && initial.workflowId === model.workflowId ? initial.audit : null
}

export const shownSession = (model: AppModel, initial: InitialState | undefined): Session | undefined =>
  model.session ??
  (model.previewAudit !== null && initial !== undefined && initial.workflowId === model.workflowId
    ? {
        sessionId: SessionIdSchema.make("preview"),
        workflowId: initial.workflowId,
        woken: initial.woken,
        nodes: [initial.root],
      }
    : undefined)

export const initialModelOf = (route: LocationRoute): AppModel => {
  const search = searchOfRoute(route)

  return {
    route,
    workflowId: search.wf,
    mode: search.mode,
    sessionKey: sessionKeyOf(route),
    previewAudit: searchOfRoute(route).mode === "audit",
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
    freezes: 0,
    dialogNotice: null,
    notice: null,
    brokenSave: null,
    guideOpen: false,
    guideTopic: null,
    muted: false,
  }
}
