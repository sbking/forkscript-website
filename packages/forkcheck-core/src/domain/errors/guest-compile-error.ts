import { SourceLocation } from "@forkscript-website/forkscript-runtime"
import { Schema } from "effect"

export class GuestCompileError extends Schema.TaggedError<GuestCompileError, { readonly brand: unique symbol }>()(
  "GuestCompileError",
  {
    kind: Schema.String,
    message: Schema.String,
    modelLocation: Schema.optionalKey(SourceLocation),
  }
) {}
