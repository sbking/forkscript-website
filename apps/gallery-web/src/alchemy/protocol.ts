import { Schema } from "effect"

export const WorkbenchNodeSchema = Schema.Struct({
  id: Schema.String,
  branchId: Schema.String,
  parentId: Schema.optionalKey(Schema.String),
  label: Schema.optionalKey(Schema.String),
  effect: Schema.String,
  status: Schema.Literals(["suspended", "completed", "running", "failed", "aborted"]),
  version: Schema.Int,
  createdAt: Schema.Finite,
  input: Schema.optionalKey(Schema.Json),
  outcome: Schema.optionalKey(Schema.Json),
  payload: Schema.optionalKey(Schema.Json),
  location: Schema.optionalKey(Schema.Struct({ line: Schema.Int, column: Schema.Int })),
  timing: Schema.optionalKey(
    Schema.Struct({
      wakeAt: Schema.optionalKey(Schema.Finite),
      at: Schema.optionalKey(Schema.Finite),
      after: Schema.optionalKey(Schema.Finite),
    })
  ),
  byteLength: Schema.Finite,
  fingerprint: Schema.String,
})

export type WorkbenchNode = typeof WorkbenchNodeSchema.Type

export const CapabilityEvent = Schema.Struct({
  kind: Schema.String,
  label: Schema.String,
  detail: Schema.String,
  atMs: Schema.Finite,
})

export const ReplySchema = Schema.Struct({
  rootId: Schema.NullOr(Schema.String),
  tree: Schema.Array(WorkbenchNodeSchema),
  outcome: Schema.optionalKey(Schema.Json),
  elapsedMs: Schema.optionalKey(Schema.Finite),
  serverNowMs: Schema.optionalKey(Schema.Finite),
  trace: Schema.optionalKey(Schema.Array(CapabilityEvent)),
})

export type Reply = typeof ReplySchema.Type

export const ActionSchema = Schema.Literals(["run", "resume", "fork", "fail", "abort", "webhook", "tree"])

export type Action = typeof ActionSchema.Type

export const RequestDataSchema = Schema.Struct({
  action: ActionSchema,
  id: Schema.String,
  body: Schema.Json,
  root: Schema.String,
})

export type RequestData = typeof RequestDataSchema.Type

export class ApiError extends Schema.TaggedError<ApiError, { readonly brand: unique symbol }>()("ApiError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Unknown),
  trace: Schema.optionalKey(Schema.Array(CapabilityEvent)),
}) {}
