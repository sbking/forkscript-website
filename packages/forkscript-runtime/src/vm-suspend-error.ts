import { Schema } from "effect"

export class VmSuspendError extends Schema.TaggedError<VmSuspendError, { readonly brand: unique symbol }>()(
  "VmSuspendError",
  {
    message: Schema.String,
  }
) {}
