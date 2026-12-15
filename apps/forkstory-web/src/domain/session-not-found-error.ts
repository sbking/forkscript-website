import { Schema } from "effect"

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
