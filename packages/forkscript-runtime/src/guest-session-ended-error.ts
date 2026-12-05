import { Schema } from "effect"

export class GuestSessionEndedError extends Schema.TaggedError<
  GuestSessionEndedError,
  { readonly brand: unique symbol }
>()("GuestSessionEndedError", {
  reason: Schema.Literals(["returned", "failed", "closed"]),
  message: Schema.String,
}) {}
