import { UiSchema } from "@effect/ui"
import { Schema } from "effect"

import { AppRoute } from "./routes.ts"

export const ExplainTopicSchema = Schema.Literals(["verdict", "code", "wall", "controls", "timeline"])

export type ExplainTopic = typeof ExplainTopicSchema.Type

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  ClickedDemosLink: {},
  SelectedTapeTab: { value: Schema.String },
  ToggledSound: {},
  RequestedOpenEngineDialog: {},
  RequestedCloseEngineDialog: {},
  OpenedGuide: { topic: Schema.NullOr(ExplainTopicSchema) },
  ClosedGuide: {},
  ToggledEditLiveSwitch: { checked: Schema.Boolean },
  ClickedApplyFix: {},
  ClickedCompare: {},
  ClickedRebreakPr: {},
  ClickedHintToggle: {},
  RequestedRunEditor: { source: Schema.String },
  RequestedResetEditor: {},
  SelectedCamera: { cameraId: Schema.String },
  SelectedSchedule: { scheduleKey: Schema.String },
  ClickedFirstStep: {},
  ClickedPreviousStep: {},
  ClickedNextStep: {},
  ClickedLastStep: {},
  ClickedPlay: {},
  ClickedPause: {},
  MovedScrubber: { value: Schema.String },
  ClickedStepColumn: { tick: Schema.Int },
  Ticked: {},
})

export type Message = typeof AppMessage.Type
