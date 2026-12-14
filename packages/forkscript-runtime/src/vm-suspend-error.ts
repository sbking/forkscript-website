import { Schema } from "effect"

export class VmSuspendError extends Schema.TaggedError<VmSuspendError, { readonly brand: unique symbol }>()(
  "VmSuspendError",
  {
    message: Schema.String,
    stage: Schema.optionalKey(Schema.Literal("suspend")),
    running: Schema.optionalKey(Schema.Array(Schema.Struct({ key: Schema.String, path: Schema.String }))),
    cause: Schema.optionalKey(Schema.Unknown),
  }
) {}
