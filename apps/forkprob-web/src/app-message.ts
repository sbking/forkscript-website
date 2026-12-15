import { UiSchema } from "@effect/ui"
import { Schema } from "effect"

import { DemoIdSchema } from "#domain/demos"

import { AppRoute } from "./routes.ts"

export const BayesSliderSchema = Schema.Literals(["prevalence", "sensitivity", "falsePositive", "hostBias"])

export type BayesSlider = typeof BayesSliderSchema.Type

export const ExplainTopicSchema = Schema.Literals(["solver", "telemetry", "primary", "evidence", "trace", "model"])

export type ExplainTopic = typeof ExplainTopicSchema.Type

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  ClickedDemosLink: {},
  ToggledSound: {},
  SelectedDemoTab: { value: Schema.String },
  ToggledEngineSwitch: { value: Schema.Array(Schema.String) },
  SelectedPlateTab: { value: Schema.String },
  ClickedOpenFailure: {},
  ClickedTile: { row: Schema.Int, col: Schema.Int },
  ClickedGuessWord: { word: Schema.String },
  UpdatedGuess: { text: Schema.String },
  SubmittedGuess: {},
  ClickedResetClues: {},
  ClickedClearClues: {},
  SelectedSecretWord: { word: Schema.String },
  ClickedRandomSecretWord: {},
  ToggledSecretVisibility: {},
  ClickedCell: { x: Schema.Int, y: Schema.Int },
  ClickedStepSubmarine: {},
  ClickedClearPings: {},
  MovedNoiseSlider: { value: Schema.String },
  ToggledRevealSub: { checked: Schema.Boolean },
  ToggledBayesKind: { value: Schema.Array(Schema.String) },
  MovedBayesSlider: { field: BayesSliderSchema, value: Schema.String },
  ToggledPositives: { value: Schema.Array(Schema.String) },
  ToggledDoors: { value: Schema.Array(Schema.String) },
  ToggledPick: { value: Schema.Array(Schema.String) },
  ClickedFlipWinner: { index: Schema.Int },
  ClickedMargin: { index: Schema.Int },
  ClickedAddMatch: {},
  ClickedResetMatches: {},
  ClickedTreeNode: { id: Schema.Int },
  RequestedRunEditor: { source: Schema.String },
  RequestedResetEditor: {},
  RequestedModelSource: { demo: DemoIdSchema, source: Schema.NullOr(Schema.String) },
  RequestedOpenEngineDialog: {},
  RequestedCloseEngineDialog: {},
  ToggledExplainGuide: {},
  ToggledExplainTopic: { topic: ExplainTopicSchema },
  ClosedExplain: {},
})

export type Message = typeof AppMessage.Type
