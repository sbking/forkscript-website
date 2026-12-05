import { Schema } from "effect"

export class MissingModelExportError extends Schema.TaggedError<
  MissingModelExportError,
  { readonly brand: unique symbol }
>()("MissingModelExportError", {
  message: Schema.String,
}) {}
