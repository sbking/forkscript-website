/**
 * What crosses between the server and its `?save=` preview process (`worker/ssr-preview.worker.ts`): the request as
 * one JSON line on the process's stdin, and its one reply as one JSON line on its stdout. The process measures its
 * reply before writing it and sends a small `LimitExceeded` instead of one over `maxReplyBytes`; the server counts
 * the bytes as they arrive as well, and kills a process that sends more.
 *
 * `maxNativeBytes` holds the process's memory outside its V8 heap (which the server caps separately, with
 * `--max-old-space-size`, 64 MiB by default), in a process of its own that shares nothing with the server:
 *
 * - Every native backing store the guest can make (each `ArrayBuffer`, `SharedArrayBuffer`, typed array, `Buffer` and
 *   `TextEncoder` allocator and copy, `worker/NativeMemoryBudget.ts`) is charged before it is allocated, and refused,
 *   never made, unless both the bytes charged so far and the live total, `process.memoryUsage().external`, stay within
 *   `maxNativeBytes` with it added.
 * - The live total counts every `ArrayBuffer` and the process's other external memory, the runtime's own included:
 *   Node and the VM hold about 9 MB of it before the guest runs. The runtime's own allocations have no allocator to
 *   guard: they are counted at the next charge, and the live total is checked at every slice the VM yields as well.
 *
 * Either way, the first time the budget is breached the process stops the guest and sends `LimitExceeded` for memory.
 */
import { Schema } from "effect"

import { FlowFailure, InitialState, WorkflowId } from "../domain/Flow.ts"
import { SealToken } from "../domain/SealToken.ts"

/**
 * The smallest reply budget a request may carry: room for any `LimitExceeded` the process can send in place of an
 * answer (under 100 bytes with its message cut to nothing), so that refusal always fits.
 */
export const MinPreviewReplyBytes = 256

/**
 * The smallest native-memory budget a request may carry. A preview process holds about 9 MB of external memory
 * (`ArrayBuffer`s included) before its guest allocates anything, so a budget this small refuses every preview; it only
 * rules out budgets that are not budgets at all.
 */
export const MinPreviewNativeBytes = 1024 * 1024

/**
 * Wake `token` in `workflowId` and report its pause, audited from there when `audit`, in at most `maxReplyBytes`, with
 * the process's native buffers held to `maxNativeBytes`.
 */
export const PreviewRequest = Schema.Struct({
  workflowId: WorkflowId,
  audit: Schema.Boolean,
  token: SealToken,
  maxReplyBytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(MinPreviewReplyBytes)),
  maxNativeBytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(MinPreviewNativeBytes)),
})
export type PreviewRequest = typeof PreviewRequest.Type

export const PreviewRequestJson = Schema.fromJsonString(PreviewRequest)

/** Why the process sent `LimitExceeded`: its answer was over `maxReplyBytes`, or its guest over `maxNativeBytes`. */
export const PreviewLimitReason = Schema.Literals(["reply-size", "memory"])
export type PreviewLimitReason = typeof PreviewLimitReason.Type

export const PreviewReply = Schema.Union([
  Schema.TaggedStruct("Previewed", { state: InitialState }),
  Schema.TaggedStruct("Refused", { error: FlowFailure }),
  /** The process stopped at a budget and sent this in place of an answer; `bytes` is how far over it would have gone. */
  Schema.TaggedStruct("LimitExceeded", {
    reason: PreviewLimitReason,
    bytes: Schema.Int,
    message: Schema.String,
  }),
])
export type PreviewReply = typeof PreviewReply.Type

/** The reply as the process writes it: one JSON string. */
export const PreviewReplyJson = Schema.fromJsonString(PreviewReply)

const encodeReply = Schema.encodeSync(PreviewReplyJson)

/** The UTF-8 bytes of `line`, measured without encoding it. */
const byteLengthOf = (line: string): number => Buffer.byteLength(line, "utf8")

/**
 * A `LimitExceeded` reply as a line of at most `maxReplyBytes` UTF-8 bytes (newline included). The message is cut
 * as far as it must be: with no message at all the line is under 100 bytes (`bytes` has at most 16 digits), so for
 * any budget of at least `MinPreviewReplyBytes` the refusal always fits.
 */
export const limitExceededLine = (
  reason: PreviewLimitReason,
  bytes: number,
  message: string,
  maxReplyBytes: number
): string => {
  // An allocation's size may be any number a guest asked for: past the safe integers it is reported as their limit.
  const count = Number.isSafeInteger(bytes) ? bytes : bytes < 0 ? 0 : Number.MAX_SAFE_INTEGER
  const lineOf = (text: string) => `${encodeReply({ _tag: "LimitExceeded", reason, bytes: count, message: text })}\n`
  let text = message
  let line = lineOf(text)
  while (byteLengthOf(line) > maxReplyBytes && text.length > 0) {
    // Drop at least the overflow (one code unit is at least one byte), then measure again.
    const cut = Math.max(1, byteLengthOf(line) - maxReplyBytes)
    text = text.slice(0, Math.max(0, text.length - cut))
    line = lineOf(text)
  }
  return line
}

/** `reply` as the line that goes on the wire, or a bounded `LimitExceeded` in its place when it is over `maxReplyBytes`. */
export const boundedReplyLine = (reply: PreviewReply, maxReplyBytes: number): string => {
  const line = `${encodeReply(reply)}\n`
  const bytes = byteLengthOf(line) - 1
  if (bytes + 1 <= maxReplyBytes) return line
  return limitExceededLine(
    "reply-size",
    bytes,
    `The save preview's answer (${bytes} bytes) is over its ${maxReplyBytes}-byte budget`,
    maxReplyBytes
  )
}
