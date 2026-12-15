import { makeWorkerProtocol } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Schema } from "effect"

import { InvalidBookmarkError } from "#domain/invalid-bookmark-error"
import { ScriptCompileError } from "#domain/script-compile-error"
import { SessionNotFoundError } from "#domain/session-not-found-error"
import {
  StoryNodeSchema,
  StoryNodeIdSchema,
  StoryOpenedSchema,
  StoryProofSchema,
  StoryProofOptionsSchema,
  StorySealSchema,
  StoryPeekSchema,
} from "#domain/story-types"
import { StoryVmError } from "#domain/story-vm-error"

import { SealTokenSchema, SessionIdSchema, StoryIdSchema } from "../domain/seal-token.ts"

const Session = Schema.Struct({ sessionId: SessionIdSchema })

export const StoryVmProtocol = makeWorkerProtocol({
  OpenStory: {
    payload: Schema.Struct({
      story: StoryIdSchema,
      source: Schema.NullOr(Schema.String),
      token: Schema.NullOr(SealTokenSchema),
    }),
    success: StoryOpenedSchema,
    error: Schema.Union([StoryVmError, InvalidBookmarkError, ScriptCompileError]),
  },
  PeekStory: {
    payload: Schema.Struct({ story: StoryIdSchema, token: Schema.NullOr(SealTokenSchema) }),
    success: StoryPeekSchema,
    error: Schema.Union([StoryVmError, InvalidBookmarkError]),
  },
  ChooseStory: {
    payload: Schema.Struct({ sessionId: SessionIdSchema, from: StoryNodeIdSchema, choice: Schema.Int }),
    success: StoryNodeSchema,
    error: Schema.Union([StoryVmError, SessionNotFoundError]),
  },
  PathStory: {
    payload: Schema.Struct({ sessionId: SessionIdSchema, from: StoryNodeIdSchema, choices: Schema.Array(Schema.Int) }),
    success: Schema.Array(StoryNodeSchema),
    error: Schema.Union([StoryVmError, SessionNotFoundError]),
  },
  SealStory: {
    payload: Schema.Struct({ sessionId: SessionIdSchema, node: StoryNodeIdSchema }),
    success: StorySealSchema,
    error: Schema.Union([StoryVmError, SessionNotFoundError]),
  },
  ProveStory: {
    payload: Schema.Struct({
      story: StoryIdSchema,
      source: Schema.NullOr(Schema.String),
      ...StoryProofOptionsSchema.fields,
    }),
    success: StoryProofSchema,
    error: Schema.Union([StoryVmError, ScriptCompileError]),
  },
  CloseSession: { payload: Session, success: Schema.Null },
})

export type StoryVmOperations = typeof StoryVmProtocol.operations
