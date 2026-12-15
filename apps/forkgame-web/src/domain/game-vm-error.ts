import { Schema } from "effect"

export class GameVmError extends Schema.TaggedError<GameVmError, { readonly brand: unique symbol }>()("GameVmError", {
  message: Schema.String,
}) {}
