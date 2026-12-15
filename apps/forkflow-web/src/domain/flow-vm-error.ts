import { Schema } from "effect"

export class FlowVmError extends Schema.TaggedError<FlowVmError, { readonly brand: unique symbol }>()("FlowVmError", {
  message: Schema.String,
}) {}
