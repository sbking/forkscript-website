import { Schema } from "effect"

export class VmSnapshotError extends Schema.TaggedError<VmSnapshotError, { readonly brand: unique symbol }>()(
  "VmSnapshotError",
  {
    message: Schema.String,
  }
) {}
