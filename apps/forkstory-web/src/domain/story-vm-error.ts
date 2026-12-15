import { Schema } from "effect"

export class StoryVmError extends Schema.TaggedError<StoryVmError, { readonly brand: unique symbol }>()(
  "StoryVmError",
  {
    message: Schema.String,
  }
) {}
