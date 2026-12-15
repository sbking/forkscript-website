import { Schema } from "effect"

export class ClipboardError extends Schema.TaggedError<ClipboardError, { readonly brand: unique symbol }>()(
  "ClipboardError",
  {
    message: Schema.String,
  }
) {}
