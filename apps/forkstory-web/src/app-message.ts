import { UiSchema } from "@effect/ui"
import { Schema } from "effect"

import { SealTokenSchema, SessionIdSchema, StoryIdSchema } from "#domain/seal-token"
import { StoryNodeSchema, StoryNodeIdSchema, StoryOpenedSchema, StoryProofSchema } from "#domain/story-types"

import { AppRouteSchema } from "./routes.ts"

export const ExplainIdSchema = Schema.Literals(["code", "stage", "state", "branches", "verify", "editor"])

export type ExplainId = typeof ExplainIdSchema.Type

export const BookmarkNoticeSchema = Schema.Struct({
  story: StoryIdSchema,
  token: SealTokenSchema,
  title: Schema.String,
  magic: Schema.String,
  bytes: Schema.Int,
  href: Schema.String,
  previewHref: Schema.String,
  copied: Schema.Boolean,
})

export type BookmarkNotice = typeof BookmarkNoticeSchema.Type

export const ScriptProblemSchema = Schema.Struct({ message: Schema.String, line: Schema.NullOr(Schema.Int) })

export type ScriptProblem = typeof ScriptProblemSchema.Type

export const DraftPresetSchema = Schema.Literals(["clean", "broken"])

export type DraftPreset = typeof DraftPresetSchema.Type

export const AppMessageSchema = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRouteSchema },
  ChangedHash: { hash: Schema.String },
  ChangedViewport: { narrow: Schema.Boolean },
  CompletedReadHash: { hash: Schema.String },
  SelectedStoryTab: { value: Schema.String },
  SelectedModeTab: { value: Schema.String },
  ClickedDemosLink: {},
  ClickedBookmarkRibbon: {},
  ToggledSound: {},
  ToggledHandler: {},
  ToggledSource: {},
  ClickedRestartStory: {},
  ToggledExplainAll: {},
  ToggledExplainPopover: { id: ExplainIdSchema },
  ClosedExplain: {},
  PressedEscape: {},
  RequestedChoice: { choice: Schema.Int },
  PickedPassage: { id: StoryNodeIdSchema },
  ClickedJumpToEnding: { ending: Schema.String },
  SelectedEnding: { ending: Schema.String },
  SelectedDraftPreset: { preset: DraftPresetSchema },
  UpdatedEditorSource: { source: Schema.String },
  RequestedProveScript: { source: Schema.String },
  ReplacedEditorSource: { source: Schema.String },
  RequestedCloseBookmark: {},
  RequestedCopyBookmark: {},
  RequestedWakeBookmark: { text: Schema.String },
  SucceededOpenStory: {
    request: Schema.Int,
    story: StoryIdSchema,
    opened: StoryOpenedSchema,
    source: Schema.NullOr(Schema.String),
    token: Schema.NullOr(SealTokenSchema),
    edited: Schema.Boolean,
    path: Schema.Array(Schema.Int),
  },
  FailedOpenStory: { request: Schema.Int, message: Schema.String },
  SucceededChooseStory: { sessionId: SessionIdSchema, nodes: Schema.Array(StoryNodeSchema) },
  FailedChooseStory: { sessionId: SessionIdSchema, message: Schema.String, lost: Schema.Boolean },
  SucceededSealStory: {
    sessionId: SessionIdSchema,
    story: StoryIdSchema,
    token: SealTokenSchema,
    title: Schema.String,
  },
  FailedSealStory: { sessionId: SessionIdSchema, message: Schema.String, lost: Schema.Boolean },
  SucceededProveStory: {
    request: Schema.Int,
    story: StoryIdSchema,
    source: Schema.NullOr(Schema.String),
    proof: StoryProofSchema,
  },
  FailedProveStory: { request: Schema.Int, problem: ScriptProblemSchema },
  CompletedPublishBookmark: { notice: BookmarkNoticeSchema, hash: Schema.String },
  CompletedCopyBookmark: { story: StoryIdSchema, href: Schema.String, copied: Schema.Boolean, sealed: Schema.Boolean },
  CompletedWaitBeforeDismissal: { seq: Schema.Int },
})

export type AppMessage = typeof AppMessageSchema.Type
