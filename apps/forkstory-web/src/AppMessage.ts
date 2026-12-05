import { UiSchema } from "@effect/ui"
import { Schema } from "effect"

import { StoryNode, StoryNodeId, StoryOpened, StoryProof } from "#domain/GlassLedger"
import { SealToken, SessionId, StoryId } from "#domain/SealToken"

import { ExplainId } from "./components/Explain.ts"
import { AppRoute } from "./routes.ts"

/**
 * What the bookmark dialog shows about the last seal: which story's continuation it is, what was sealed, its
 * envelope, and its links.
 */
export const BookmarkNotice = Schema.Struct({
  story: StoryId,
  token: SealToken,
  title: Schema.String,
  magic: Schema.String,
  bytes: Schema.Int,
  href: Schema.String,
  previewHref: Schema.String,
  copied: Schema.Boolean,
})
export type BookmarkNotice = typeof BookmarkNotice.Type

/** A compile or VM error under the story editor, on its line when the compiler named one. */
export const ScriptProblem = Schema.Struct({ message: Schema.String, line: Schema.NullOr(Schema.Int) })
export type ScriptProblem = typeof ScriptProblem.Type

/** Which preset draft is active in Verify mode. */
export const DraftPreset = Schema.Literals(["clean", "broken"])
export type DraftPreset = typeof DraftPreset.Type

/**
 * Forkstory's messages, one fact each.
 */
export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  ChangedHash: { hash: Schema.String },
  ChangedViewport: { narrow: Schema.Boolean },
  CompletedReadHash: { hash: Schema.String },
  SelectedStoryTab: { value: Schema.String },
  SelectedModeTab: { value: Schema.String },
  ClickedDemosLink: {},
  ClickedBookmarkRibbon: {},
  ToggledSource: {},
  ClickedRestartStory: {},
  // Explain-This
  ToggledExplainAll: {},
  ToggledExplainPopover: { id: ExplainId },
  ClosedExplain: {},
  PressedEscape: {},
  // Story Read & Verify
  RequestedChoice: { choice: Schema.Int },
  PickedPassage: { id: StoryNodeId },
  ClickedJumpToEnding: { ending: Schema.String },
  SelectedEnding: { ending: Schema.String },
  SelectedDraftPreset: { preset: DraftPreset },
  UpdatedEditorSource: { source: Schema.String },
  RequestedProveScript: { source: Schema.String },
  ReplacedEditorSource: { source: Schema.String },
  // Bookmark dialog
  RequestedCloseBookmark: {},
  RequestedCopyBookmark: {},
  RequestedWakeBookmark: { text: Schema.String },
  // VM & platform results
  SucceededOpenStory: {
    request: Schema.Int,
    story: StoryId,
    opened: StoryOpened,
    source: Schema.NullOr(Schema.String),
    token: Schema.NullOr(SealToken),
    edited: Schema.Boolean,
    path: Schema.Array(Schema.Int),
  },
  FailedOpenStory: { request: Schema.Int, message: Schema.String },
  SucceededChooseStory: { sessionId: SessionId, nodes: Schema.Array(StoryNode) },
  FailedChooseStory: { sessionId: SessionId, message: Schema.String, lost: Schema.Boolean },
  SucceededSealStory: { sessionId: SessionId, story: StoryId, token: SealToken, title: Schema.String },
  FailedSealStory: { sessionId: SessionId, message: Schema.String, lost: Schema.Boolean },
  SucceededProveStory: {
    request: Schema.Int,
    story: StoryId,
    source: Schema.NullOr(Schema.String),
    proof: StoryProof,
  },
  FailedProveStory: { request: Schema.Int, problem: ScriptProblem },
  CompletedPublishBookmark: { notice: BookmarkNotice, hash: Schema.String },
  CompletedCopyBookmark: { story: StoryId, href: Schema.String, copied: Schema.Boolean, sealed: Schema.Boolean },
  CompletedWaitBeforeDismissal: { seq: Schema.Int },
})
export type AppMessage = typeof AppMessage.Type
