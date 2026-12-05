/**
 * The server's `?save=` preview, in a Node process of its own (`services/ServerFlowVm.ts` starts it with a capped
 * heap): reads one request line from stdin, wakes the publicly supplied token in a fresh inline VM, and writes its
 * pause (audited from that pause in Audit Policy mode) as one JSON line to stdout, then exits.
 *
 * Two budgets hold inside the process, besides the heap cap the server starts it with:
 *
 * - Native memory (`NativeMemoryBudget.ts`): before the VM runs, every native buffer allocation is charged against the
 *   request's `maxNativeBytes`. One that would go over is refused before it allocates, and the process answers
 *   `LimitExceeded` for memory and exits.
 * - The reply: it is measured before it is written. One over the request's `maxReplyBytes` is never sent, and a small
 *   `LimitExceeded` that always fits goes in its place.
 *
 * A separate process shares nothing with the server, so a hostile continuation that gets past both still ends only
 * this process; the server kills it when it is late or the page request goes away.
 *
 * `vite build` emits this module next to the server entry as `dist/server/ssr-preview.worker.js`; in `vite dev` and
 * the tests, Node runs this source directly.
 */
import { Cause, Effect, Exit, Option, Schema } from "effect"

import { type FlowFailure, FlowVmError, type InitialState } from "../domain/Flow.ts"
import { makeInlineFlowVm } from "../services/InlineFlowVm.ts"
import {
  boundedReplyLine,
  limitExceededLine,
  type PreviewReply,
  PreviewReplyJson,
  PreviewRequestJson,
} from "../services/PreviewProtocol.ts"
import {
  installNativeMemoryBudget,
  type NativeMemoryBudget,
  type NativeMemoryLimitError,
} from "./NativeMemoryBudget.ts"

const encodeReply = Schema.encodeSync(PreviewReplyJson)
const decodeRequest = Schema.decodeUnknownEffect(PreviewRequestJson)

/**
 * Loads the web globals Node defines lazily and the VM reads in every preview. Each loads Node code the first time it
 * is read, and that code is external memory with no `ArrayBuffer` in it (measured on Node 26.13): `crypto` about
 * 200 KB, `performance` 64 KiB, and `Headers`, which forkscript's host-value conversion (`fromHost`) tests replies
 * against with `instanceof`, about 2.1 MB, since it loads undici and the core modules undici requires. Read here,
 * before the budget takes its first measurement, they are part of the baseline every check measures from, rather than
 * 2.4 MB the live total would gain partway through the guest's run with no allocation of the guest's to charge it to.
 */
const loadLazyGlobals = (): ReadonlyArray<unknown> => [globalThis.crypto, globalThis.performance, globalThis.Headers]

/** All of stdin, as text: the request is one JSON line. */
const readStdin = Effect.callback<string>((resume) => {
  const chunks: Array<Buffer> = []
  process.stdin.on("data", (chunk: Buffer) => chunks.push(chunk))
  process.stdin.once("end", () => resume(Effect.succeed(Buffer.concat(chunks).toString("utf8"))))
})

/**
 * The process's one-shot reply: a writer that sends one line and exits once it is flushed, dropping whatever comes
 * second. Each `main` run makes its own, so the module holds no state.
 */
const makeFinish = () => {
  let written = false
  return (budget: NativeMemoryBudget | undefined, line: () => string): void => {
    if (written) return
    written = true
    // The VM is done (or abandoned): the reply's own buffers are not the guest's to pay for.
    budget?.uninstall()
    // A pipe's writes are asynchronous on macOS: exit once the line is flushed, whatever the VM still holds open.
    process.stdout.write(line(), () => process.exit(0))
  }
}

/** The bounded refusal for a native allocation the budget refused: `bytes` is where it would have taken the process. */
const memoryLine = (error: NativeMemoryLimitError, maxReplyBytes: number) =>
  limitExceededLine("memory", error.used + error.requested, error.message, maxReplyBytes)

const replyOf = (exit: Exit.Exit<InitialState, FlowFailure>): PreviewReply =>
  Exit.isSuccess(exit)
    ? { _tag: "Previewed", state: exit.value }
    : {
        _tag: "Refused",
        error: Option.getOrElse(
          Cause.findErrorOption(exit.cause),
          () => new FlowVmError({ message: `The preview stopped: ${Cause.pretty(exit.cause)}` })
        ),
      }

const main = Effect.gen(function* () {
  // The breach handler and the VM's own end race to answer: whichever is first is the reply.
  const finish = makeFinish()
  const request = yield* readStdin.pipe(Effect.flatMap(decodeRequest), Effect.option)
  if (Option.isNone(request)) {
    // Without a well-formed request there is no budget to measure against; this refusal is a few hundred bytes.
    const refusal = encodeReply({
      _tag: "Refused",
      error: new FlowVmError({ message: "The preview request was malformed" }),
    })
    return finish(undefined, () => `${refusal}\n`)
  }
  const { audit, maxNativeBytes, maxReplyBytes, token, workflowId } = request.value
  loadLazyGlobals()
  // Installed before the VM is made: from here on, no native buffer is allocated without being charged first. A guest
  // that catches the refusal is stopped at its next slice.
  const budget = installNativeMemoryBudget(maxNativeBytes, (error) =>
    finish(budget, () => memoryLine(error, maxReplyBytes))
  )
  const exit = yield* Effect.exit(
    Effect.scoped(Effect.flatMap(makeInlineFlowVm, (vm) => vm.initial(workflowId, audit, Option.some(token))))
  )
  // A refused allocation explains whatever the VM made of it (most likely a failed wake), so it is the answer.
  const breach = budget.breach()
  finish(budget, () =>
    breach === undefined ? boundedReplyLine(replyOf(exit), maxReplyBytes) : memoryLine(breach, maxReplyBytes)
  )
})

await Effect.runPromise(main)
