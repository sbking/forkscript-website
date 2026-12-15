import { Schema } from "effect"

export class PreviewLimitError extends Schema.TaggedError<PreviewLimitError, { readonly brand: unique symbol }>()(
  "PreviewLimitError",
  {
    limit: Schema.Literals(["timeout", "reply-bytes", "memory", "crashed"]),
    message: Schema.String,
  }
) {}
