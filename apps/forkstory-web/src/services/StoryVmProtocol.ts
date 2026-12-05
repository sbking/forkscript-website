/**
 * The stories' VM across a Web Worker boundary: one `WorkerChannel` operation per `StoryVmApi` method, each with the
 * Schemas of its payload, its answer and its typed failure.
 */
import { makeWorkerProtocol } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Schema } from "effect"

import { InvalidBookmarkError, ScriptCompileError, SessionNotFoundError, StoryVmError } from "../domain/Errors.ts"
import {
  StoryNode,
  StoryNodeId,
  StoryOpened,
  StoryProof,
  StoryProofOptions,
  StorySeal,
  StoryView,
} from "../domain/GlassLedger.ts"
import { SealToken, SessionId, StoryId } from "../domain/SealToken.ts"

const Session = Schema.Struct({ sessionId: SessionId })

export const StoryVmProtocol = makeWorkerProtocol({
  OpenStory: {
    payload: Schema.Struct({
      story: StoryId,
      source: Schema.NullOr(Schema.String),
      token: Schema.NullOr(SealToken),
    }),
    success: StoryOpened,
    error: Schema.Union([StoryVmError, InvalidBookmarkError, ScriptCompileError]),
  },
  PeekStory: {
    payload: Schema.Struct({ story: StoryId, token: Schema.NullOr(SealToken) }),
    success: StoryView,
    error: Schema.Union([StoryVmError, InvalidBookmarkError]),
  },
  ChooseStory: {
    payload: Schema.Struct({ sessionId: SessionId, from: StoryNodeId, choice: Schema.Int }),
    success: StoryNode,
    error: Schema.Union([StoryVmError, SessionNotFoundError]),
  },
  PathStory: {
    payload: Schema.Struct({ sessionId: SessionId, from: StoryNodeId, choices: Schema.Array(Schema.Int) }),
    success: Schema.Array(StoryNode),
    error: Schema.Union([StoryVmError, SessionNotFoundError]),
  },
  SealStory: {
    payload: Schema.Struct({ sessionId: SessionId, node: StoryNodeId }),
    success: StorySeal,
    error: Schema.Union([StoryVmError, SessionNotFoundError]),
  },
  ProveStory: {
    payload: Schema.Struct({
      story: StoryId,
      source: Schema.NullOr(Schema.String),
      ...StoryProofOptions.fields,
    }),
    success: StoryProof,
    error: Schema.Union([StoryVmError, ScriptCompileError]),
  },
  CloseSession: { payload: Session, success: Schema.Null },
})
export type StoryVmOperations = typeof StoryVmProtocol.operations
