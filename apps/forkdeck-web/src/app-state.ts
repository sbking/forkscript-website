import { UiStruct } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"

import { ExplainTopicSchema } from "#components/explain-content"
import { PlayFxSchema } from "#domain/play-fx"
import { PuzzleIdSchema } from "#domain/puzzles"
import { SoundScoreSchema } from "#domain/sound-score"
import { FolioTabSchema, PileNameSchema, solveModeOf, TableModeSchema } from "#domain/table"
import { solveKey, TimelineSchema } from "#domain/timeline"
import { NodeIdSchema, ObjectiveSchema, OptimalReportSchema, SolveReportSchema, SolveStepSchema } from "#domain/turn"
import type { InitialState, NodeId, Objective, SolveMode, SolveReport } from "#domain/turn"
import { InitialPuzzleState } from "#queries/initial-puzzle-state"

import { Messages } from "./app-message.ts"
import { AppRoutes } from "./routes.ts"

export const AppPropsSchema = Schema.Struct({ route: AppRoutes })

export type AppProps = typeof AppPropsSchema.Type

export const PlannedLineSchema = Schema.Struct({
  report: OptimalReportSchema,
  index: Schema.Int,
  steps: Schema.Array(SolveStepSchema),
})

export type PlannedLine = typeof PlannedLineSchema.Type

export const AppModelSchema = Schema.Struct({
  route: AppRoutes,
  puzzleId: PuzzleIdSchema,
  mode: TableModeSchema,
  objective: ObjectiveSchema,
  timeline: Schema.NullOr(TimelineSchema),

  trailEnd: NodeIdSchema,
  requestSeq: Schema.Int,

  opening: Schema.NullOr(Schema.Int),
  hovering: Schema.NullOr(Schema.String),
  focused: Schema.NullOr(Schema.String),
  stepping: Schema.Boolean,

  steppingBySolver: Schema.Boolean,

  assisted: Schema.Record(Schema.String, Schema.Boolean),
  solves: Schema.Record(Schema.String, SolveReportSchema),
  solving: Schema.NullOr(Schema.String),

  proving: Schema.NullOr(NodeIdSchema),
  line: Schema.Int,

  plan: Schema.NullOr(PlannedLineSchema),
  autoPlay: Schema.Boolean,
  autoSeq: Schema.Int,
  tab: FolioTabSchema,
  rulesOpen: Schema.Boolean,
  tip: Schema.NullOr(Schema.String),

  tipPinned: Schema.Boolean,
  pile: PileNameSchema,

  solved: Schema.Record(Schema.String, Schema.Boolean),
  notice: Schema.NullOr(Schema.String),

  playFx: Schema.NullOr(PlayFxSchema),
  fxSeq: Schema.Int,
  sound: Schema.Boolean,
  sfx: SoundScoreSchema,

  explainAll: Schema.Boolean,

  explainTopic: Schema.NullOr(ExplainTopicSchema),
})

export type AppModel = typeof AppModelSchema.Type

export const firstRequest = 0

export const root = NodeIdSchema.make(0)

export const effectiveObjective = (model: AppModel): Objective =>
  model.mode === "hand" ? "exact-lethal" : model.objective

export const AppDef = Html.component({
  name: "App",
  props: AppPropsSchema,
  model: AppModelSchema,
  message: Messages,
  queries: {
    initial: {
      query: InitialPuzzleState,
      args: ({ model }: { readonly model: AppModel }) => ({
        puzzleId: model.puzzleId,
        mode: solveModeOf(model.mode),
        objective: effectiveObjective(model),
      }),
      dropPrevious: true,
      onChange: (result) =>
        AsyncResult.isInitial(result) || result.waiting ? undefined : Messages.SettledInitialState(),
    },
  },

  restore: (model) =>
    UiStruct.evolve(model, {
      timeline: null,
      trailEnd: root,
      opening: firstRequest,
      hovering: null,
      focused: null,
      stepping: false,
      steppingBySolver: false,
      assisted: {},
      solves: {},
      solving: null,
      proving: null,
      line: 0,
      plan: null,
      autoPlay: false,
      rulesOpen: false,
      tip: null,
      tipPinned: false,
      notice: null,
      playFx: null,
      sfx: (sfx) => ({ seq: sfx.seq, cues: [] }),
      explainAll: false,
      explainTopic: null,
    }),
})

export const provesRoot = (model: AppModel, initial: InitialState, mode: SolveMode, objective: Objective) =>
  initial.puzzleId === model.puzzleId && initial.report.mode === mode && initial.report.objective === objective

export const reportFor = (
  model: AppModel,
  initial: InitialState | undefined,
  nodeId: NodeId
): SolveReport | undefined => {
  const { timeline } = model

  if (timeline !== null && (timeline.puzzleId !== model.puzzleId || timeline.nodes[nodeId] === undefined)) {
    return undefined
  }

  const mode = solveModeOf(model.mode)
  const objective = effectiveObjective(model)
  const solved = timeline === null ? undefined : model.solves[solveKey(nodeId, mode, objective)]

  if (solved !== undefined) {
    return solved
  }

  return nodeId === root && initial !== undefined && provesRoot(model, initial, mode, objective)
    ? initial.report
    : undefined
}

export const shownReport = (
  model: AppModel,
  initial: InitialState | undefined,
  nodeId: NodeId
): SolveReport | undefined =>
  model.mode === "hand" && model.proving !== nodeId ? undefined : reportFor(model, initial, nodeId)
