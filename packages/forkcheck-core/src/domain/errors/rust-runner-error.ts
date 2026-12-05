import { Schema } from "effect"

export class RustRunnerError extends Schema.TaggedError<RustRunnerError, { readonly brand: unique symbol }>()(
  "RustRunnerError",
  {
    reason: Schema.Literals(["MissingBinary", "Unavailable", "SpawnFailed", "ExitedAbnormally", "MalformedOutput"]),
    message: Schema.String,
  }
) {}
