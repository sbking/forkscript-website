import { SourceLocation } from "@forkscript-website/forkscript-runtime"
import { Schema } from "effect"

export class GuestExecutionError extends Schema.TaggedError<GuestExecutionError, { readonly brand: unique symbol }>()(
  "GuestExecutionError",
  {
    kind: Schema.String,
    message: Schema.String,
    modelLocation: Schema.optionalKey(SourceLocation),
  }
) {}
