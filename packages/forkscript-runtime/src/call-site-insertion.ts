import { Schema } from "effect"

export class CallSiteInsertion extends Schema.Class<CallSiteInsertion, { readonly brand: unique symbol }>(
  "@forkscript-website/forkscript-runtime/CallSiteInsertion"
)({
  line: Schema.Int,
  column: Schema.Int,
  length: Schema.Int,
}) {}
