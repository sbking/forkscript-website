import { UiSchema } from "@effect/ui"
import { Schema } from "effect"

import { AppRoute } from "./routes.ts"

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  SelectedSpecimenTab: { value: Schema.String },
  SelectedPlateTab: { value: Schema.String },
  ToggledSound: {},
  RequestedOpenEngineDialog: {},
  RequestedCloseEngineDialog: {},
  UpdatedDraft: { text: Schema.String },
  SubmittedDraft: {},
  ClickedAppendPhrase: { phrase: Schema.String },
  ClickedResetSentence: {},
  ClickedPresetSentence: { sentence: Schema.String },
  ClickedReading: { index: Schema.Int },
  ClickedPreviousReading: {},
  ClickedNextReading: {},
  ClickedCompareReadings: {},
  ClickedShowBrackets: {},
  ToggledGrammarVariant: { value: Schema.Array(Schema.String) },
  ToggledRegexPreset: { value: Schema.Array(Schema.String) },
  ToggledSubjectLength: { value: Schema.Array(Schema.String) },
  ClickedFixRegex: {},
  MovedStepScrubber: { value: Schema.String },
  RequestedRunEditor: { source: Schema.String },
  RequestedResetEditor: {},
  AgentEditedSource: { source: Schema.String },
})

export type AtlasMessage = typeof AppMessage.Type
