import { UiStruct } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Predicate, Schema } from "effect"

import { SealNoticeSchema } from "#components/seal-modal"
import { NodeIdSchema } from "#domain/game-state"
import type { Insight, NodeId } from "#domain/game-state"
import { BuiltinLevels, isBuiltin, LevelSchema, LevelDraftSchema } from "#domain/level"
import type { Level, LevelDraft } from "#domain/level"
import { SealTokenSchema } from "#domain/seal-token"
import { StageCueSchema } from "#domain/stage"
import type { StageCue } from "#domain/stage"
import { activeNode, InsightMapSchema, TimelineSchema } from "#domain/timeline"
import type { Timeline } from "#domain/timeline"
import { InitialLevelSession } from "#queries/initial-level-session"

import { Messages, SearchIntentSchema } from "./app-message.ts"
import type { SearchIntent, SearchPurpose } from "./app-message.ts"
import { AppRoutes } from "./routes.ts"

export const AppToastSchema = Schema.Struct({
  message: Schema.String,
  kind: Schema.Literals(["good", "bad"]),
  seq: Schema.Int,
})

export type AppToast = typeof AppToastSchema.Type

export const EditorDraftSchema = Schema.Struct({ levelKey: Schema.String, level: LevelDraftSchema })

export type EditorDraft = typeof EditorDraftSchema.Type

export const AppPropsSchema = Schema.Struct({ route: AppRoutes })

export type AppProps = typeof AppPropsSchema.Type

export const AppModelSchema = Schema.Struct({
  route: AppRoutes,

  live: Schema.Boolean,
  sound: Schema.Boolean,
  progress: Schema.Record(Schema.String, Schema.Int),
  level: LevelSchema,
  levelKey: Schema.String,

  saveToken: Schema.NullOr(SealTokenSchema),
  timeline: Schema.NullOr(TimelineSchema),

  requestSeq: Schema.Int,

  opening: Schema.NullOr(Schema.Int),

  busy: Schema.Boolean,
  queued: Schema.Array(Schema.Literals(["N", "S", "E", "W", "WAIT"])),
  insight: InsightMapSchema,
  showInsight: Schema.Boolean,
  ghosts: Schema.Boolean,

  searching: Schema.NullOr(SearchIntentSchema),
  redo: Schema.Record(Schema.String, NodeIdSchema),
  cue: StageCueSchema,
  seal: Schema.NullOr(SealNoticeSchema),
  sealModal: Schema.Boolean,

  codeModal: Schema.Boolean,

  guide: Schema.Boolean,

  sealBusy: Schema.Boolean,

  wakes: Schema.Int,
  editorDraft: Schema.NullOr(EditorDraftSchema),
  toast: Schema.NullOr(AppToastSchema),
  toastSeq: Schema.Int,
  nudges: Schema.Int,
})

export type AppModel = typeof AppModelSchema.Type

export const intentOf = (nodeId: NodeId, purpose: SearchPurpose): SearchIntent => ({
  nodeId,
  wantPath: purpose === "foresight",
  wantGhosts: purpose === "ghosts",
  wantHint: purpose === "hint",
})

export const isQuiet = (intent: SearchIntent): boolean => !intent.wantPath && !intent.wantGhosts && !intent.wantHint

const awaitingOpeningVerdict = (model: AppModel): boolean => {
  const { searching, timeline } = model

  return (
    timeline !== null &&
    model.saveToken === null &&
    timeline.levelKey === model.levelKey &&
    timeline.activeId === timeline.rootId &&
    activeNode(timeline).turn === 0 &&
    searching !== null &&
    isQuiet(searching) &&
    searching.nodeId === timeline.rootId &&
    model.insight[String(timeline.rootId)] === undefined
  )
}

export const maxQueuedMoves = 8

export const initialCue: StageCue = { seq: 0, kind: "snap", move: null, from: null }

export const AppDef = Html.component({
  name: "App",
  props: AppPropsSchema,
  model: AppModelSchema,
  message: Messages,
  queries: {
    initial: {
      query: InitialLevelSession,

      args: ({ model }: { readonly model: AppModel }) =>
        model.timeline === null || awaitingOpeningVerdict(model)
          ? { level: model.level, token: model.saveToken }
          : undefined,
      dropPrevious: true,
    },
  },

  restore: (model) =>
    UiStruct.evolve(model, {
      timeline: null,
      opening: null,
      busy: false,
      queued: [],
      insight: {},
      showInsight: false,
      ghosts: false,
      searching: null,
      redo: {},
      cue: initialCue,
      sealModal: false,
      codeModal: false,
      guide: false,

      sealBusy: false,
      toast: null,
    }),
})

export const editing = (model: AppModel) => Predicate.isTagged(model.route, "Editor")

export const onPlay = (model: AppModel) => Predicate.isTagged(model.route, "Play")

export const builtinIndex = (level: Level) =>
  isBuiltin(level) ? BuiltinLevels.findIndex((entry) => entry.id === level.id) : -1

export const nextLevel = (model: AppModel): Level | undefined => {
  const index = builtinIndex(model.level)

  return index < 0 ? undefined : BuiltinLevels[index + 1]
}

export const editorLevel = (model: AppModel): LevelDraft =>
  model.editorDraft !== null && model.editorDraft.levelKey === model.levelKey ? model.editorDraft.level : model.level

export const canRestart = (timeline: Timeline | null): boolean =>
  timeline !== null && (timeline.activeId !== timeline.rootId || activeNode(timeline).turn > 0)

export const pathAction = (model: AppModel, known: Insight | undefined): "hide" | "show" | "search" => {
  if (model.showInsight && known?.solvable === true) {
    return "hide"
  }

  return known === undefined || known.derived || !known.solvable ? "search" : "show"
}
