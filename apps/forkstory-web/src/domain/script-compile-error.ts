import { Schema } from "effect"

export class ScriptCompileError extends Schema.TaggedError<ScriptCompileError, { readonly brand: unique symbol }>()(
  "ScriptCompileError",
  {
    message: Schema.String,
    line: Schema.NullOr(Schema.Int),
  }
) {}
