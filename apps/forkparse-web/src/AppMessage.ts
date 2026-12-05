/**
 * Everything that can happen on the page, each a past-tense fact. It lives apart from `App.ts` so the plates that
 * send these messages don't import the root component.
 */
import { UiSchema } from "@effect/ui"
import { Schema } from "effect"

import { AppRoute } from "./routes.ts"

export const ExplainTopic = Schema.Literals([
  "specimen",
  "visual",
  "scaling",
  "telemetry",
  "readings",
  "editor",
  "code",
])
export type ExplainTopic = typeof ExplainTopic.Type

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  // The masthead, global Explain guide, inline popovers, and the How it works dialog.
  SelectedSpecimenTab: { value: Schema.String },
  SelectedPlateTab: { value: Schema.String },
  ToggledExplainGuide: {},
  ToggledExplainTopic: { topic: ExplainTopic },
  ClosedExplain: {},
  RequestedOpenEngineDialog: {},
  RequestedCloseEngineDialog: {},
  // The input bar every specimen has: a sentence, an expression or a subject string.
  UpdatedDraft: { text: Schema.String },
  SubmittedDraft: {},
  // 01 Telescope and 02 Time Flies.
  ClickedAppendPhrase: { phrase: Schema.String },
  ClickedResetSentence: {},
  ClickedPresetSentence: { sentence: Schema.String },
  // The readings.
  ClickedReading: { index: Schema.Int },
  ClickedPreviousReading: {},
  ClickedNextReading: {},
  ClickedCompareReadings: {},
  ClickedShowBrackets: {},
  // 03 Precedence.
  ToggledGrammarVariant: { value: Schema.Array(Schema.String) },
  // 04 ReDoS.
  ToggledRegexPreset: { value: Schema.Array(Schema.String) },
  ToggledSubjectLength: { value: Schema.Array(Schema.String) },
  ClickedFixRegex: {},
  MovedStepScrubber: { value: Schema.String },
  // The Live Grammar plate's editor.
  RequestedRunEditor: { source: Schema.String },
  RequestedResetEditor: {},
  AgentEditedSource: { source: Schema.String },
})
export type AppMessage = typeof AppMessage.Type
