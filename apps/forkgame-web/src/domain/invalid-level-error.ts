import { Schema } from "effect"

export class InvalidLevelError extends Schema.TaggedError<InvalidLevelError, { readonly brand: unique symbol }>()(
  "InvalidLevelError",
  {
    message: Schema.String,
  }
) {}
