import { Schema } from "effect"

export const slice = {
  request: Schema.Int,
  key: Schema.String,
  source: Schema.String,
  maxDepth: Schema.Int,
  path: Schema.Array(Schema.Natural),
}
