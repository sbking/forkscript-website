/**
 * Everything that can happen in the lab, each a past-tense fact. It lives apart from `App.ts` so the bays that send
 * these messages don't import the root component.
 */
import { UiSchema } from "@effect/ui"
import { Schema } from "effect"

import { RuleVariant } from "./domain/Sim.ts"
import { AppRoute } from "./routes.ts"

export const ExplainTopic = Schema.Literals(["gate", "policy", "matrix", "params", "probe"])
export type ExplainTopic = typeof ExplainTopic.Type

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  // The domain tabs.
  SelectedDomainTab: { value: Schema.String },
  // Policy Rule: the editor's events, and the phone's action strip.
  EditedPolicyDraft: { source: Schema.String },
  RequestedRunPolicy: { source: Schema.String },
  RequestedAutoTunePolicy: { source: Schema.String },
  RequestedInjectLoopPolicy: { source: Schema.String },
  PickedPolicyRule: { variant: RuleVariant },
  // 50 Scenarios | Auto-Tune.
  SelectedMatrixTab: { value: Schema.String },
  ClickedScenarioCell: { index: Schema.Int },
  ClickedCandidate: { value: Schema.Number },
  ClickedApplyOptimal: {},
  // Inspect Engine.
  RequestedOpenEngineDialog: {},
  RequestedCloseEngineDialog: {},
  ToggledVmEngine: { value: Schema.Array(Schema.String) },
  SelectedEngineExcerpt: { value: Schema.String },
  ClickedVerifyParity: {},
  // Explain This: global X-ray guide and inline anchored popovers.
  ToggledExplainMode: {},
  OpenedExplainPopover: { topic: ExplainTopic },
  DismissedExplain: {},
  // Once the page is live: whether this browser has `Worker` for a background sandbox.
  DetectedWorkerSupport: { supported: Schema.Boolean },
})
export type AppMessage = typeof AppMessage.Type
