/**
 * Everything that can happen on the page, each a past-tense fact. It lives apart from `App.ts` so the figures that
 * send these messages don't import the root component.
 */
import { UiSchema } from "@effect/ui"
import { Schema } from "effect"

import { DemoId } from "#domain/Demos"

import { AppRoute } from "./routes.ts"

/** The Bayes sliders, by the field each one moves. */
export const BayesSlider = Schema.Literals(["prevalence", "sensitivity", "falsePositive", "hostBias"])
export type BayesSlider = typeof BayesSlider.Type

/** Every major pane and concept that carries an inline `?` explainer popover. */
export const ExplainTopic = Schema.Literals(["solver", "telemetry", "primary", "evidence", "trace", "model"])
export type ExplainTopic = typeof ExplainTopic.Type

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  // The way back to the gallery of all ten demos.
  ClickedDemosLink: {},
  // The masthead.
  SelectedDemoTab: { value: Schema.String },
  ToggledEngineSwitch: { value: Schema.Array(Schema.String) },
  SelectedPlateTab: { value: Schema.String },
  // The telemetry's link from a failed run to the Edit Model plate, where the failure is pinned to its line.
  ClickedOpenFailure: {},
  // 01 Wordle.
  ClickedTile: { row: Schema.Int, col: Schema.Int },
  ClickedGuessWord: { word: Schema.String },
  UpdatedGuess: { text: Schema.String },
  SubmittedGuess: {},
  ClickedResetClues: {},
  ClickedClearClues: {},
  SelectedSecretWord: { word: Schema.String },
  ClickedRandomSecretWord: {},
  ToggledSecretVisibility: {},
  // 02 Sonar.
  ClickedCell: { x: Schema.Int, y: Schema.Int },
  ClickedStepSubmarine: {},
  ClickedClearPings: {},
  MovedNoiseSlider: { value: Schema.String },
  ToggledRevealSub: { checked: Schema.Boolean },
  // 03 Bayes & Monty Hall.
  ToggledBayesKind: { value: Schema.Array(Schema.String) },
  MovedBayesSlider: { field: BayesSlider, value: Schema.String },
  ToggledPositives: { value: Schema.Array(Schema.String) },
  ToggledDoors: { value: Schema.Array(Schema.String) },
  ToggledPick: { value: Schema.Array(Schema.String) },
  // 04 TrueSkill.
  ClickedFlipWinner: { index: Schema.Int },
  ClickedMargin: { index: Schema.Int },
  ClickedAddMatch: {},
  ClickedResetMatches: {},
  // The companion plates.
  ClickedTreeNode: { id: Schema.Int },
  RequestedRunEditor: { source: Schema.String },
  RequestedResetEditor: {},
  RequestedModelSource: { demo: DemoId, source: Schema.NullOr(Schema.String) },
  RequestedOpenEngineDialog: {},
  RequestedCloseEngineDialog: {},
  // Contextual "Explain This" guidance.
  ToggledExplainGuide: {},
  ToggledExplainTopic: { topic: ExplainTopic },
  ClosedExplain: {},
})
export type AppMessage = typeof AppMessage.Type
