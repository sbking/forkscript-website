import { Schema } from "effect"

import { InvalidBookmarkError } from "./invalid-bookmark-error.ts"
import { ScriptCompileError } from "./script-compile-error.ts"
import { SessionNotFoundError } from "./session-not-found-error.ts"
import { StoryVmError } from "./story-vm-error.ts"

export const StoryFailureSchema = Schema.Union([
  StoryVmError,
  SessionNotFoundError,
  InvalidBookmarkError,
  ScriptCompileError,
])

export type StoryFailure = typeof StoryFailureSchema.Type
