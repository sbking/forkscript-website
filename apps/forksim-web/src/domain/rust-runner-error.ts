import { Schema } from "effect"

export const RustRunnerFailureSchema = Schema.Literals([
  "Unavailable",
  "SpawnFailed",
  "ExitedAbnormally",
  "MalformedOutput",
  "Hung",
])

export type RustRunnerFailure = typeof RustRunnerFailureSchema.Type

export class RustRunnerError extends Schema.TaggedError<RustRunnerError, { readonly brand: unique symbol }>()(
  "RustRunnerError",
  { reason: RustRunnerFailureSchema, message: Schema.String }
) {}
