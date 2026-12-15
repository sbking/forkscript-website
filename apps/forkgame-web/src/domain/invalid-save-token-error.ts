import { Schema } from "effect"

export class InvalidSaveTokenError extends Schema.TaggedError<
  InvalidSaveTokenError,
  { readonly brand: unique symbol }
>()("InvalidSaveTokenError", {
  message: Schema.String,
}) {}
