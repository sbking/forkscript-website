import { Schema } from "effect"

export class VmSnapshotError extends Schema.TaggedError<VmSnapshotError, { readonly brand: unique symbol }>()(
  "VmSnapshotError",
  {
    message: Schema.String,
    stage: Schema.optionalKey(Schema.Literal("resume")),
    cause: Schema.optionalKey(Schema.Unknown),
  }
) {}
