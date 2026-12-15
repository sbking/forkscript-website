import { Schema } from "effect"

import { FlowFailureSchema, InitialStateSchema, WorkflowIdSchema } from "../domain/flow.ts"
import { SealTokenSchema } from "../domain/seal-token.ts"

export const MinPreviewReplyBytes = 256

export const MinPreviewNativeBytes = 1024 * 1024

export const PreviewRequestSchema = Schema.Struct({
  workflowId: WorkflowIdSchema,
  audit: Schema.Boolean,
  token: SealTokenSchema,
  maxReplyBytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(MinPreviewReplyBytes)),
  maxNativeBytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(MinPreviewNativeBytes)),
})

export type PreviewRequest = typeof PreviewRequestSchema.Type

export const PreviewRequestJson = Schema.fromJsonString(PreviewRequestSchema)

export const PreviewLimitReasonSchema = Schema.Literals(["reply-size", "memory"])

export type PreviewLimitReason = typeof PreviewLimitReasonSchema.Type

export const PreviewReplySchema = Schema.TaggedUnion({
  Previewed: { state: InitialStateSchema },
  Refused: { error: FlowFailureSchema },
  LimitExceeded: {
    reason: PreviewLimitReasonSchema,
    bytes: Schema.Int,
    message: Schema.String,
  },
})

export type PreviewReply = typeof PreviewReplySchema.Type

export const PreviewReplyJson = Schema.fromJsonString(PreviewReplySchema)

const encodeReply = Schema.encodeSync(PreviewReplyJson)

const byteLengthOf = (line: string): number => Buffer.byteLength(line, "utf-8")

export const limitExceededLine = (
  reason: PreviewLimitReason,
  bytes: number,
  message: string,
  maxReplyBytes: number
): string => {
  const fallback = bytes < 0 ? 0 : Number.MAX_SAFE_INTEGER
  const count = Number.isSafeInteger(bytes) ? bytes : fallback

  const lineOf = (text: string) =>
    `${encodeReply(PreviewReplySchema.cases.LimitExceeded.make({ reason, bytes: count, message: text }))}\n`

  let text = message
  let line = lineOf(text)

  while (byteLengthOf(line) > maxReplyBytes && text.length > 0) {
    const cut = Math.max(1, byteLengthOf(line) - maxReplyBytes)
    text = text.slice(0, Math.max(0, text.length - cut))
    line = lineOf(text)
  }

  return line
}

export const boundedReplyLine = (reply: PreviewReply, maxReplyBytes: number): string => {
  const line = `${encodeReply(reply)}\n`
  const bytes = byteLengthOf(line) - 1

  if (bytes + 1 <= maxReplyBytes) {
    return line
  }

  return limitExceededLine(
    "reply-size",
    bytes,
    `The save preview's answer (${bytes} bytes) is over its ${maxReplyBytes}-byte budget`,
    maxReplyBytes
  )
}
