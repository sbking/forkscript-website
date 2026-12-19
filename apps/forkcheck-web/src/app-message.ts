import { UiSchema } from "@effect/ui"
import { ExpansionNode, PrefixStats, SpineData } from "@forkscript-website/forkcheck-core"
import { Schema } from "effect"

import { CopyTarget, GuideSection } from "#domain/guide-content"
import { Strategy, StudioRun, Tab, TreeMode, Variant } from "#domain/studio-state"

import { AppRoute } from "./routes.ts"

export const Messages = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  SelectedModel: { id: Schema.String },
  SelectedVariant: { variant: Variant },
  SelectedView: { tab: Tab, code: Schema.Boolean, treeMode: Schema.optionalKey(TreeMode) },
  ToggledFindAll: {},
  SelectedStrategy: { strategy: Strategy },
  EditedSource: { source: Schema.String, run: Schema.optionalKey(Schema.Boolean) },
  ToggledLive: {},
  RequestedCheck: {},
  ResetSource: {},
  Checked: { request: Schema.Int, run: StudioRun },
  FailedCheck: { request: Schema.Int, message: Schema.String, line: Schema.NullOr(Schema.Int) },
  SelectedStep: { index: Schema.Int },
  MovedStep: { delta: Schema.Int },
  ToggledPlayback: {},
  PlaybackTick: { tick: Schema.Int },
  SelectedNode: { key: Schema.String },
  Inspected: { request: Schema.Int, key: Schema.String, spine: SpineData },
  ExpandedNode: { key: Schema.String },
  Expanded: { request: Schema.Int, key: Schema.String, nodes: Schema.Array(ExpansionNode) },
  Probed: { request: Schema.Int, stats: PrefixStats },
  FailedSlice: { request: Schema.Int, message: Schema.String },
  Zoomed: { scale: Schema.Finite, fit: Schema.optionalKey(Schema.Boolean) },
  RequestedLine: { line: Schema.Int },
  RequestedCopy: { target: CopyTarget },
  Copied: { target: CopyTarget, text: Schema.String },
  CopyFailed: { target: CopyTarget, message: Schema.String },
  ClearedCopy: {},
  SelectedGuide: { section: Schema.NullOr(GuideSection) },
  ToggledSound: {},
  LoadedSound: { enabled: Schema.Boolean },
})

export type AppMessage = typeof Messages.Type
