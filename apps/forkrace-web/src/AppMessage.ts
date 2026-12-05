/**
 * Everything that can happen on the console, each a past-tense fact. It lives apart from `App.ts` so the console's
 * view functions that send these messages don't import the root component.
 */
import { UiSchema } from "@effect/ui"
import { Schema } from "effect"

import { AppRoute } from "./routes.ts"

export const ExplainTopic = Schema.Literals(["verdict", "code", "wall", "controls", "timeline"])
export type ExplainTopic = typeof ExplainTopic.Type

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  // The broadcast bar.
  ClickedDemosLink: {},
  SelectedTapeTab: { value: Schema.String },
  RequestedOpenEngineDialog: {},
  RequestedCloseEngineDialog: {},
  // Contextual guidance ("Explain This").
  ToggledExplainGuide: {},
  ToggledExplainTopic: { topic: ExplainTopic },
  ClosedExplain: {},
  // The PR desk.
  ToggledEditLiveSwitch: { checked: Schema.Boolean },
  ClickedApplyFix: {},
  ClickedRebreakPr: {},
  ClickedReplay: {},
  ClickedHintToggle: {},
  RequestedRunEditor: { source: Schema.String },
  RequestedResetEditor: {},
  // The multiviewer wall.
  ClickedCamera: { index: Schema.Int },
  // The packet bus.
  ClickedScheduleVariant: { index: Schema.Int },
  ClickedFirstStep: {},
  ClickedPreviousStep: {},
  ClickedNextStep: {},
  ClickedLastStep: {},
  ClickedPlay: {},
  ClickedPause: {},
  MovedScrubber: { value: Schema.String },
  ClickedStepColumn: { tick: Schema.Int },
  // The replay clock, while a replay plays.
  Ticked: {},
})
export type AppMessage = typeof AppMessage.Type
