import { Schema } from "effect"

export class InvalidBookmarkError extends Schema.TaggedError<InvalidBookmarkError, { readonly brand: unique symbol }>()(
  "InvalidBookmarkError",
  {
    message: Schema.String,
  }
) {}
