import { Schema } from "effect"

/** The ForkScript VM failed, or answered outside the story's protocol. */
export class StoryVmError extends Schema.TaggedError<StoryVmError, { readonly brand: unique symbol }>()(
  "StoryVmError",
  {
    message: Schema.String,
  }
) {}

/** The session was closed, or never existed in this VM. */
export class SessionNotFoundError extends Schema.TaggedError<SessionNotFoundError, { readonly brand: unique symbol }>()(
  "SessionNotFoundError",
  {
    sessionId: Schema.String,
    message: Schema.String,
  }
) {
  static readonly of = (sessionId: string) =>
    new SessionNotFoundError({ sessionId, message: `No story session ${sessionId}: it was closed, or never opened` })
}

/** A bookmark isn't a sealed continuation this page can wake: damaged, sealed elsewhere, or for another story. */
export class InvalidBookmarkError extends Schema.TaggedError<InvalidBookmarkError, { readonly brand: unique symbol }>()(
  "InvalidBookmarkError",
  {
    message: Schema.String,
  }
) {}

/** The reader's edit of the story doesn't compile, or doesn't declare `function glassLedger(story)`. */
export class ScriptCompileError extends Schema.TaggedError<ScriptCompileError, { readonly brand: unique symbol }>()(
  "ScriptCompileError",
  {
    message: Schema.String,
    line: Schema.NullOr(Schema.Int),
  }
) {}

/** Every failure a story operation reports. */
export const StoryFailure = Schema.Union([StoryVmError, SessionNotFoundError, InvalidBookmarkError, ScriptCompileError])
export type StoryFailure = typeof StoryFailure.Type
