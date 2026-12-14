import { UiSchema } from "@effect/ui"
import { Schema } from "effect"

import { CodeFailureSchema } from "#components/code-drawer"
import { SheetIdSchema } from "#domain/sheet"
import { SolveReportSchema } from "#domain/solve"

export const PlaybackSpeed = Schema.Literals(["1x", "2x"])

export const WorkspaceExplainTopic = Schema.Literals(["overview", "seed", "plate", "replay", "constraints", "summary"])

export const ReplayKey = Schema.Literals(["ArrowLeft", "ArrowRight", " ", "Escape", "?"])

export const SheetWorkspaceMessage = UiSchema.TaggedEnum({
  SelectedSheetTabs: { value: Schema.String },
  SelectedInspectorTabs: { value: Schema.String },
  ClickedHome: {},
  ToggledSound: {},
  ToggledWall: { cell: Schema.Int },
  ClearedWalls: {},
  ClickedDemosLink: {},
  ClickedPreviousSeed: {},
  ClickedNextSeed: {},
  ClickedRandomSeed: {},
  TypedSeed: { value: Schema.String },
  ChangedSeedInput: { value: Schema.String },
  CommittedSeedInput: {},
  CompletedDrawSeed: { seed: Schema.Int },
  ToggledConstraintSwitch: { key: Schema.String, checked: Schema.Boolean },
  ScrubbedReplay: { index: Schema.Int },
  ClickedPreviousStep: {},
  ClickedNextStep: {},
  ClickedFinalStep: {},
  ClickedTogglePlay: {},
  PressedReplayKey: { key: ReplayKey },
  ToggledSpeedGroup: { value: Schema.Array(Schema.String) },
  ToggledHeatmapSwitch: { checked: Schema.Boolean },
  ToggledGhostsSwitch: { checked: Schema.Boolean },
  TickedPlayback: {},
  PickedBacktrack: { step: Schema.Int },
  EditedCodeEditor: { source: Schema.String },
  RequestedRunCodeEditor: {},
  RequestedResetCodeEditor: {},
  SucceededRunSolve: { request: Schema.Int, report: SolveReportSchema },
  FailedRunSolve: { request: Schema.Int, failure: CodeFailureSchema },
  ToggledExplainOverlay: {},
  ClosedExplainOverlay: {},
  OpenedExplainTopic: { topic: WorkspaceExplainTopic },
  ClosedExplainTopic: { topic: WorkspaceExplainTopic },
  RequestedSheetWebMcp: { sheet: SheetIdSchema, seed: Schema.Int },
})
