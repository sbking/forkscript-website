import { UiSchema, UiStruct } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Cause, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"

import type { CodeFailure } from "#components/code-drawer"
import { CodeFailureSchema } from "#components/code-drawer"
import { captionOf, conflictCount, conflictGroups, lastStep, stepView } from "#domain/replay"
import type { StepView } from "#domain/replay"
import { ConstraintsSchema, InspectorTabSchema, SheetIdSchema, sheets } from "#domain/sheet"
import { proofKind, SolveReportSchema } from "#domain/solve"
import type { SolveReport } from "#domain/solve"
import { generatorCode } from "#domain/solver-source"
import { InitialSolve } from "#queries/initial-solve"

import { PlaybackSpeed, SheetWorkspaceMessage, WorkspaceExplainTopic } from "./sheet-workspace-message.ts"
import { verdictOf, webMcpSheetOf } from "./webmcp/forkgen-snapshot.ts"
import type { ForkgenState } from "./webmcp/forkgen-snapshot.ts"

export const ViewPrefsSchema = Schema.Struct({ heatmap: Schema.Boolean, ghosts: Schema.Boolean, speed: PlaybackSpeed })

export type ViewPrefs = typeof ViewPrefsSchema.Type

export const defaultViewPrefs: ViewPrefs = { heatmap: true, ghosts: true, speed: "1x" }

export const SheetWorkspacePropsSchema = Schema.Struct({
  sheet: SheetIdSchema,
  seed: Schema.Int,
  tab: InspectorTabSchema,
  initialConstraints: ConstraintsSchema,
  draft: Schema.String,
  code: Schema.NullOr(Schema.String),
  initialView: ViewPrefsSchema,
  muted: Schema.optionalKey(Schema.Boolean),
})

export type SheetWorkspaceProps = typeof SheetWorkspacePropsSchema.Type

export const SheetWorkspaceModelSchema = Schema.Struct({
  initial: Schema.Struct({ constraints: ConstraintsSchema, code: Schema.NullOr(Schema.String) }),
  constraints: ConstraintsSchema,
  settled: ConstraintsSchema,
  pinnedWalls: Schema.Array(Schema.Int),
  report: Schema.NullOr(SolveReportSchema),
  request: Schema.Int,
  solving: Schema.Boolean,
  failure: Schema.NullOr(CodeFailureSchema),
  settledFailure: Schema.NullOr(CodeFailureSchema),
  pendingSeed: Schema.NullOr(Schema.Int),
  seedDraft: Schema.String,
  step: Schema.NullOr(Schema.Int),
  playing: Schema.Boolean,
  speed: PlaybackSpeed,
  heatmap: Schema.Boolean,
  ghosts: Schema.Boolean,
  explainTopic: Schema.NullOr(WorkspaceExplainTopic),
  explainOverlay: Schema.Boolean,
})

export type SheetWorkspaceModel = typeof SheetWorkspaceModelSchema.Type

export const SheetWorkspaceEvents = UiSchema.TaggedEnum({
  ToggledSound: {},
  ToggledConstraint: { key: Schema.String, checked: Schema.Boolean },
  EditedCode: { source: Schema.String },
  RanCode: { source: Schema.String },
  ResetCode: {},
  AdjustedView: { view: ViewPrefsSchema },
  Left: { constraints: ConstraintsSchema, view: ViewPrefsSchema },
})

export const SheetWorkspaceDef = Html.component({
  name: "SheetWorkspace",
  props: SheetWorkspacePropsSchema,
  model: SheetWorkspaceModelSchema,
  message: SheetWorkspaceMessage,
  events: SheetWorkspaceEvents,
  queries: {
    initial: {
      query: InitialSolve,

      args: ({ model, props }: { readonly model: SheetWorkspaceModel; readonly props: SheetWorkspaceProps }) =>
        model.report === null
          ? { sheet: props.sheet, seed: props.seed, constraints: model.initial.constraints, code: model.initial.code }
          : undefined,
    },
  },
  restore: (model, props) =>
    UiStruct.evolve(model, {
      constraints: model.solving ? model.settled : model.constraints,
      pinnedWalls: model.solving ? (model.report?.pinnedWalls ?? []) : model.pinnedWalls,
      failure: model.solving ? model.settledFailure : model.failure,
      solving: false,
      playing: false,
      pendingSeed: null,
      seedDraft: String(props.seed),
      explainTopic: null,
      explainOverlay: false,
    }),
})

export const initialFailure = (initial: AsyncResult.AsyncResult<SolveReport, unknown>): CodeFailure | null => {
  if (!AsyncResult.isFailure(initial)) {
    return null
  }

  const error = Option.getOrUndefined(AsyncResult.error(initial))

  if (isCodeFailure(error)) {
    return { kind: error.kind, message: error.message, line: error.line }
  }

  const squashed = Cause.squash(initial.cause)

  return { kind: "engine", message: squashed instanceof Error ? squashed.message : String(squashed), line: null }
}

const isCodeFailure = Schema.is(CodeFailureSchema)

export const shownReport = (
  model: SheetWorkspaceModel,
  initial: AsyncResult.AsyncResult<SolveReport, unknown>
): SolveReport | null => model.report ?? (AsyncResult.isSuccess(initial) ? initial.value : null)

export const viewOf = (model: SheetWorkspaceModel): ViewPrefs => ({
  heatmap: model.heatmap,
  ghosts: model.ghosts,
  speed: model.speed,
})

export const dialSeed = (model: SheetWorkspaceModel, props: SheetWorkspaceProps): number =>
  model.pendingSeed ?? props.seed

export const activeFailure = (
  model: SheetWorkspaceModel,
  report: SolveReport | null,
  opening: CodeFailure | null
): CodeFailure | null => model.failure ?? (report === null ? opening : null)

export const shownConflicts = (view: StepView): number =>
  Object.values(view.heat).reduce((sum, count) => sum + count, 0)

export type Status = "solving" | "verified" | "unverified" | "unsat" | "sample" | "budget" | "error" | "idle"

export const statusOf = (
  model: SheetWorkspaceModel,
  report: SolveReport | null,
  loading: boolean,
  failure: CodeFailure | null
): Status => {
  if (model.solving || model.pendingSeed !== null || (report === null && loading)) {
    return "solving"
  }

  if (failure !== null) {
    return "error"
  }

  if (report === null) {
    return "idle"
  }

  if (report.status === "unsatisfiable") {
    return proofKind(report) === "none" ? "sample" : "unsat"
  }

  if (report.status === "budget_exhausted") {
    return "budget"
  }

  return report.verification.ok ? "verified" : "unverified"
}

export const statusWords: Readonly<Record<Status, string>> = {
  solving: "SOLVING…",
  verified: "VERIFIED",
  unverified: "UNVERIFIED",
  unsat: "PROVED IMPOSSIBLE",
  sample: "SAMPLE EXHAUSTED",
  budget: "BUDGET REACHED",
  error: "CODE ERROR",
  idle: "READY",
}

export const workspaceSnapshot = (
  model: SheetWorkspaceModel,
  props: SheetWorkspaceProps,
  initial: AsyncResult.AsyncResult<SolveReport, unknown>
): ForkgenState => {
  const report = shownReport(model, initial)
  const loading = report === null && !AsyncResult.isFailure(initial)
  const failure = activeFailure(model, report, initialFailure(initial))
  const status = statusOf(model, report, loading, failure)
  const spec = sheets[props.sheet]
  const view = report === null ? null : stepView(report, model.step ?? lastStep(report))

  return {
    sheet: webMcpSheetOf[props.sheet],
    sheetNumber: spec.number,
    title: spec.title,
    seed: props.seed,
    pendingSeed: model.pendingSeed,
    pinnedWalls: model.pinnedWalls,
    tab: props.tab,
    verdict: verdictOf[status],
    badge: statusWords[status],
    busy: status === "solving",
    request: model.request,
    search:
      report === null
        ? null
        : {
            status: report.status,
            custom: report.custom,
            proof: proofKind(report),
            complete: report.complete,
            exhaustedEveryWorld: report.exhausted,
            branches: report.forks,
            rewinds: report.backtracks,
            conflicts: conflictCount(report),
            nodes: report.nodes,
            maxDepth: report.maxDepth,
            undoneWrites: report.undone,
            recordedSteps: report.events.length,
            elapsedMs: report.elapsedMs,
            verification: report.verification,
          },
    conflictReasons:
      report === null
        ? []
        : conflictGroups(report).map((group) => ({ label: group.label, count: group.count, firstStep: group.step })),
    constraints: spec.constraints.map((entry) => ({
      key: entry.key,
      label: entry.label,
      detail: entry.detail,
      impossible: entry.impossible,
      enabled: model.constraints[entry.key] === true,
    })),
    impossibleMode: spec.constraints.some((entry) => entry.impossible && model.constraints[entry.key] === true),
    overlays: { heatmap: model.heatmap, ghosts: model.ghosts, speed: model.speed, playing: model.playing },
    replay:
      report === null || view === null
        ? null
        : {
            step: view.index,
            lastStep: lastStep(report),
            atEnd: view.index >= lastStep(report),
            caption: captionOf(report, view),
            rewindsSoFar: view.rewinds,
            conflictsShown: shownConflicts(view),
          },
    failure,
    code: {
      source: props.draft,
      edited: props.draft !== generatorCode(props.sheet),
      running: props.code !== null,
      unsaved: props.draft !== (props.code ?? generatorCode(props.sheet)),
    },
    explain: { guide: model.explainOverlay, topic: model.explainTopic },
  }
}
