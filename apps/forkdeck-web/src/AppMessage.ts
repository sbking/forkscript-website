import { UiSchema } from "@effect/ui"
import { Schema } from "effect"

import { ExplainTopic } from "#components/Explain"
import { PuzzleId } from "#domain/Puzzles"
import { PileName } from "#domain/Table"
import { NodeId, OpenedSession, SessionId, SolveReport, TurnNode } from "#domain/Turn"

import { AppRoute } from "./routes.ts"

/**
 * ForkDeck's messages, one fact each.
 *
 * A request with several causes (a button and a key) is named for the request they share: `RequestedStepNext`,
 * `RequestedPuzzle`. A kit child's event is named for the event and the child: `ToggledModeGroup`,
 * `SelectedFolioTab`, `RequestedOpenTip`.
 *
 * A VM result carries what it answers (the session, or the open `request`), so a result that arrives after the page
 * moved on is recognised as stale and changes nothing.
 */
export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  /** A plain click on the way back to the gallery of all ten demos: another document, not a route of this app. */
  ClickedDemosLink: {},
  RequestedPuzzle: { puzzleId: PuzzleId },
  ToggledModeGroup: { value: Schema.Array(Schema.String) },
  ToggledObjectiveGroup: { value: Schema.Array(Schema.String) },
  SelectedFolioTab: { value: Schema.String },
  RequestedPlayCard: { uid: Schema.String },
  RequestedEndTurn: {},
  PickedBead: { id: NodeId },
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
  ToggledExplainTopic: { topic: ExplainTopic },
  ClosedExplain: {},
  ClickedPile: { pile: PileName },
  InspectedPile: { pile: PileName },
  CompletedScrollToFolio: {},
  SucceededOpenSession: { request: Schema.Int, session: OpenedSession },
  FailedOpenSession: { request: Schema.Int, message: Schema.String },
  SucceededStepCard: { sessionId: SessionId, node: TurnNode },
  FailedStepCard: { sessionId: SessionId, message: Schema.String },
  SucceededSolveNode: { sessionId: SessionId, key: Schema.String, report: SolveReport },
  FailedSolveNode: { sessionId: SessionId, key: Schema.String, message: Schema.String },
  CompletedWaitBeforeAutoStep: { seq: Schema.Int },
  /** The table's `InitialPuzzleState` query has a result (or an error) for its current args. */
  SettledInitialState: {},
  ToggledSound: {},
  LoadedSoundPreference: { enabled: Schema.Boolean },
})
export type AppMessage = typeof AppMessage.Type
