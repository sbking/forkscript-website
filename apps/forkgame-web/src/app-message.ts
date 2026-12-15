import { UiSchema } from "@effect/ui"
import { Schema } from "effect"

import {
  ForesightReportSchema,
  MoveSchema,
  NodeIdSchema,
  OpenedSessionSchema,
  SessionIdSchema,
  TimelineNodeSchema,
} from "#domain/game-state"
import { LevelSchema, LevelDraftSchema } from "#domain/level"
import { SealTokenSchema } from "#domain/seal-token"
import { PlayerPreferencesSchema } from "#services/preferences"

import { AppRoutes } from "./routes.ts"

export const SearchPurposeSchema = Schema.Literals(["foresight", "hint", "ghosts", "auto"])

export type SearchPurpose = typeof SearchPurposeSchema.Type

export const SearchIntentSchema = Schema.Struct({
  nodeId: NodeIdSchema,
  wantPath: Schema.Boolean,
  wantGhosts: Schema.Boolean,
  wantHint: Schema.Boolean,
})

export type SearchIntent = typeof SearchIntentSchema.Type

export const Messages = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoutes },
  ChangedSaveHash: { hash: Schema.String },
  RequestedMove: { move: MoveSchema },
  RequestedUndo: {},
  RequestedRedo: {},
  RequestedRestart: {},
  RequestedForesight: {},
  RequestedHint: {},
  ToggledGhosts: {},
  RequestedSeal: {},
  ToggledSound: {},
  ToggledEditor: {},
  RequestedNextLevel: {},
  RequestedLevel: { index: Schema.Int },
  RequestedCustomLevel: {},
  ClickedBanner: {},
  RequestedOpenSealModal: {},
  RequestedOpenCodeModal: {},
  RequestedCloseCodeModal: {},
  ToggledGuide: {},
  ClosedGuide: {},
  ClickedDemosLink: {},
  PickedTimelineNode: { id: NodeIdSchema },
  EditedLevel: { level: LevelDraftSchema },
  RequestedPlayEditor: { level: LevelDraftSchema },
  RequestedCloseEditor: {},
  RequestedCloseSealModal: {},
  RequestedCopySealLink: {},
  RequestedWakeSeal: { text: Schema.String },
  CompletedLoadPreferences: { preferences: PlayerPreferencesSchema },
  CompletedReadSaveLink: { hash: Schema.String },
  SucceededOpenSession: { request: Schema.Int, session: OpenedSessionSchema },
  FailedOpenSession: { request: Schema.Int, message: Schema.String },
  SucceededStepMove: { sessionId: SessionIdSchema, from: NodeIdSchema, move: MoveSchema, node: TimelineNodeSchema },
  FailedStepMove: { sessionId: SessionIdSchema, message: Schema.String },
  SucceededJumpToNode: { sessionId: SessionIdSchema, node: TimelineNodeSchema },
  FailedJumpToNode: { sessionId: SessionIdSchema, message: Schema.String },
  SucceededRunForesight: {
    sessionId: SessionIdSchema,
    nodeId: NodeIdSchema,
    purpose: SearchPurposeSchema,
    report: ForesightReportSchema,
  },
  FailedRunForesight: { sessionId: SessionIdSchema, nodeId: NodeIdSchema, message: Schema.String },
  SucceededSealSave: {
    sessionId: SessionIdSchema,
    token: SealTokenSchema,
    hash: Schema.String,
    href: Schema.String,
    turn: Schema.Int,
  },
  CompletedWriteSealLink: { href: Schema.String, copied: Schema.Boolean },
  FailedSealSave: { sessionId: SessionIdSchema, message: Schema.String },
  SucceededWakeSave: { request: Schema.Int, session: OpenedSessionSchema, level: LevelSchema, token: SealTokenSchema },
  FailedWakeSave: { request: Schema.Int, message: Schema.String },
  CompletedCopySaveLink: { copied: Schema.Boolean },
  CompletedWaitBeforeDismissal: { seq: Schema.Int },
})

export type AppMessage = typeof Messages.Type
