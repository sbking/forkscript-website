import { UiSchema } from "@effect/ui"
import { Schema } from "effect"

import { ForesightReport, Move, NodeId, OpenedSession, SessionId, TimelineNode } from "#domain/GameState"
import { Level, LevelShape } from "#domain/Level"
import { SealToken } from "#domain/SealToken"

import { AppRoute } from "./routes.ts"
import { PlayerPreferences } from "./services/Preferences.ts"

/** Which pane or concept an inline `?` explainer popover describes. */
export const ExplainTopic = Schema.Literals(["board", "readout", "foresight", "powers", "timeline"])
export type ExplainTopic = typeof ExplainTopic.Type

/**
 * Why a Foresight search runs: to show its path, to take its first move, to draw its sampled futures, or (`auto`) to
 * fill in a freshly opened turn's verdict quietly, without a sound or revealing the path.
 */
export const SearchPurpose = Schema.Literals(["foresight", "hint", "ghosts", "auto"])
export type SearchPurpose = typeof SearchPurpose.Type

/**
 * A running search and everything asked of it so far: the winning path (F), the ghost swarm (G), a hint (H). One
 * search answers all of them; none of them is the quiet opening search.
 */
export const SearchIntent = Schema.Struct({
  nodeId: NodeId,
  wantPath: Schema.Boolean,
  wantGhosts: Schema.Boolean,
  wantHint: Schema.Boolean,
})
export type SearchIntent = typeof SearchIntent.Type

/**
 * Forkgame's messages, one fact each.
 *
 * Most player requests have several causes: a key, a button in the panel and sometimes a child's event (the board's
 * tap is a move, the seal dialog's seal is a seal). Each is named for the request they share: `RequestedMove`,
 * `RequestedUndo`, `ToggledGhosts`. A child's event is named for the event and the child: `PickedTimelineNode`,
 * `RequestedPlayEditor`.
 *
 * A VM result carries the identity of what it answers, the session (`sessionId`) or the open or wake request
 * (`request`), so a result that arrives after the page moved on is recognised as stale and changes nothing.
 */
export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  ChangedSaveHash: { hash: Schema.String },
  RequestedMove: { move: Move },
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
  ToggledExplainGuide: {},
  ToggledExplainTopic: { topic: ExplainTopic },
  ClosedExplain: {},
  ClickedDemosLink: {},
  PickedTimelineNode: { id: NodeId },
  EditedLevel: { level: LevelShape },
  RequestedPlayEditor: { level: LevelShape },
  RequestedCloseEditor: {},
  RequestedCloseSealModal: {},
  RequestedCopySealLink: {},
  RequestedWakeSeal: { text: Schema.String },
  CompletedLoadPreferences: { preferences: PlayerPreferences },
  CompletedReadSaveLink: { hash: Schema.String },
  SucceededOpenSession: { request: Schema.Int, session: OpenedSession },
  FailedOpenSession: { request: Schema.Int, message: Schema.String },
  SucceededStepMove: { sessionId: SessionId, from: NodeId, move: Move, node: TimelineNode },
  FailedStepMove: { sessionId: SessionId, message: Schema.String },
  SucceededJumpToNode: { sessionId: SessionId, node: TimelineNode },
  FailedJumpToNode: { sessionId: SessionId, message: Schema.String },
  SucceededRunForesight: {
    sessionId: SessionId,
    nodeId: NodeId,
    purpose: SearchPurpose,
    report: ForesightReport,
  },
  FailedRunForesight: { sessionId: SessionId, nodeId: NodeId, message: Schema.String },
  SucceededSealSave: {
    sessionId: SessionId,
    token: SealToken,
    hash: Schema.String,
    href: Schema.String,
    turn: Schema.Int,
  },
  CompletedWriteSealLink: { href: Schema.String, copied: Schema.Boolean },
  FailedSealSave: { sessionId: SessionId, message: Schema.String },
  SucceededWakeSave: { request: Schema.Int, session: OpenedSession, level: Level, token: SealToken },
  FailedWakeSave: { request: Schema.Int, message: Schema.String },
  CompletedCopySaveLink: { copied: Schema.Boolean },
  CompletedWaitBeforeDismissal: { seq: Schema.Int },
})
export type AppMessage = typeof AppMessage.Type
