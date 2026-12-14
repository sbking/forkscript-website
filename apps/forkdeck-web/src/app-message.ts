import { UiSchema } from "@effect/ui"
import { Schema } from "effect"

import { ExplainTopicSchema } from "#components/explain-content"
import { PuzzleIdSchema } from "#domain/puzzles"
import { PileNameSchema } from "#domain/table"
import { NodeIdSchema, OpenedSessionSchema, SessionIdSchema, SolveReportSchema, TurnNodeSchema } from "#domain/turn"

import { AppRoutes } from "./routes.ts"

export const Messages = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoutes },

  ClickedDemosLink: {},
  RequestedPuzzle: { puzzleId: PuzzleIdSchema },
  ToggledModeGroup: { value: Schema.Array(Schema.String) },
  ToggledObjectiveGroup: { value: Schema.Array(Schema.String) },
  SelectedFolioTab: { value: Schema.String },
  HoveredCard: { uid: Schema.String },
  LeftCard: { uid: Schema.String },
  FocusedCard: { uid: Schema.String },
  BlurredCard: { uid: Schema.String },
  RequestedPlayCard: { uid: Schema.String },
  RequestedEndTurn: {},
  PickedBead: { id: NodeIdSchema },
  RequestedUndo: {},
  RequestedStepNext: {},
  ToggledAutoPlay: {},
  RequestedResetTurn: {},
  RequestedProveLethal: {},
  PickedLine: { index: Schema.Int },
  RequestedOpenRules: {},
  RequestedCloseRules: {},
  RequestedOpenTip: { tip: Schema.String },
  RequestedCloseTip: { tip: Schema.String },
  ToggledTip: { tip: Schema.String },
  ToggledExplainAll: {},
  ToggledExplainTopic: { topic: ExplainTopicSchema },
  ClosedExplain: {},
  ClickedPile: { pile: PileNameSchema },
  SucceededOpenSession: { request: Schema.Int, session: OpenedSessionSchema },
  FailedOpenSession: { request: Schema.Int, message: Schema.String },
  SucceededStepCard: { sessionId: SessionIdSchema, node: TurnNodeSchema },
  FailedStepCard: { sessionId: SessionIdSchema, message: Schema.String },
  SucceededSolveNode: { sessionId: SessionIdSchema, key: Schema.String, report: SolveReportSchema },
  FailedSolveNode: { sessionId: SessionIdSchema, key: Schema.String, message: Schema.String },
  CompletedWaitBeforeAutoStep: { seq: Schema.Int },

  SettledInitialState: {},
  ToggledSound: {},
  LoadedSoundPreference: { enabled: Schema.Boolean },
})

export type AppMessage = typeof Messages.Type
