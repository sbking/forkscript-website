import { Effect, Predicate, Schema } from "effect"

import { ApiReplySchema, SimRequestSchema } from "#domain/sim"
import type { SimRequest } from "#domain/sim"

class ApiUnreachable extends Schema.TaggedError<ApiUnreachable, { readonly brand: unique symbol }>()("ApiUnreachable", {
  message: Schema.String,
  submitted: Schema.Boolean,
  status: Schema.NullOr(Schema.Int),
}) {}

export type SendRequest = (url: string, init: RequestInit) => Promise<Response>

const encodeRequest = Schema.encodeEffect(Schema.fromJsonString(SimRequestSchema))

const decodeReply = Schema.decodeEffect(Schema.fromJsonString(ApiReplySchema))

const replyLost = (cause: Error | string, status: number | null = null) =>
  new ApiUnreachable({ message: String(cause), submitted: true, status })

export const runApi = Effect.fn("SimEngine.runApi")(function* runApi(
  send: SendRequest,
  url: string,
  request: SimRequest
) {
  const body = yield* encodeRequest(request).pipe(
    Effect.mapError((failure) => new ApiUnreachable({ message: failure.message, submitted: false, status: null }))
  )

  const response = yield* Effect.tryPromise({
    try: (signal) => send(url, { method: "POST", headers: { "content-type": "application/json" }, body, signal }),
    catch: (cause) => replyLost(String(cause)),
  })

  if (!response.ok) {
    return yield* replyLost(`HTTP ${response.status}`, response.status)
  }

  const text = yield* Effect.tryPromise({ try: () => response.text(), catch: (cause) => replyLost(String(cause)) })
  const reply = yield* decodeReply(text).pipe(Effect.mapError((failure) => replyLost(failure.message)))

  return Predicate.isTagged(reply, "SimRan") ? reply.run : yield* reply
})
