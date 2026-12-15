import { UiSchema } from "@effect/ui"
import { Schema } from "effect"

import { RuleVariantSchema } from "./domain/sim.ts"
import { AppRoute } from "./routes.ts"

export const ExplainTopicSchema = Schema.Literals(["gate", "policy", "matrix", "params", "probe"])

export type ExplainTopic = typeof ExplainTopicSchema.Type

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  SelectedDomainTab: { value: Schema.String },
  EditedPolicyDraft: { source: Schema.String },
  RequestedRunPolicy: { source: Schema.String },
  RequestedAutoTunePolicy: { source: Schema.String },
  RequestedInjectLoopPolicy: { source: Schema.String },
  PickedPolicyRule: { variant: RuleVariantSchema },
  SelectedMatrixTab: { value: Schema.String },
  ClickedScenarioCell: { index: Schema.Int },
  ClickedCandidate: { value: Schema.Finite },
  ClickedApplyOptimal: {},
  RequestedOpenEngineDialog: {},
  RequestedCloseEngineDialog: {},
  ToggledVmEngine: { value: Schema.Array(Schema.String) },
  SelectedEngineExcerpt: { value: Schema.String },
  ClickedVerifyParity: {},
  ToggledExplainMode: {},
  SelectedGuideTopic: { topic: ExplainTopicSchema },
  DismissedExplain: {},
  ToggledSound: {},
  DetectedWorkerSupport: { supported: Schema.Boolean },
})

export type ConsoleMessage = typeof AppMessage.Type
