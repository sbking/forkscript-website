import { Cause, Effect, Exit, Option, Schema } from "effect"

import { FlowVmError } from "../domain/flow.ts"
import type { FlowFailure, InitialState } from "../domain/flow.ts"
import { FlowVm } from "../services/flow-vm.ts"
import {
  boundedReplyLine,
  limitExceededLine,
  PreviewReplyJson,
  PreviewReplySchema,
  PreviewRequestJson,
} from "../services/preview-protocol.ts"
import type { PreviewReply } from "../services/preview-protocol.ts"
import { installNativeMemoryBudget } from "./native-memory-budget.ts"
import type { NativeMemoryBudget, NativeMemoryLimitError } from "./native-memory-budget.ts"

const encodeReply = Schema.encodeSync(PreviewReplyJson)

const decodeRequest = Schema.decodeUnknownEffect(PreviewRequestJson)

const loadLazyGlobals = (): readonly unknown[] => [globalThis.crypto, globalThis.performance, globalThis.Headers]

const readStdin = Effect.callback<string>((resume) => {
  const chunks: Buffer[] = []
  process.stdin.on("data", (chunk: Buffer) => {
    chunks.push(chunk)
  })
  process.stdin.once("end", () => {
    resume(Effect.succeed(Buffer.concat(chunks).toString("utf-8")))
  })
})

const makeFinish = () => {
  let written = false

  return (budget: NativeMemoryBudget | undefined, line: () => string): void => {
    if (written) {
      return
    }

    written = true

    budget?.uninstall()

    process.stdout.write(line(), () => process.exit(0))
  }
}

const memoryLine = (error: NativeMemoryLimitError, maxReplyBytes: number) =>
  limitExceededLine("memory", error.used + error.requested, error.message, maxReplyBytes)

const replyOf = (exit: Exit.Exit<InitialState, FlowFailure>): PreviewReply =>
  Exit.isSuccess(exit)
    ? PreviewReplySchema.cases.Previewed.make({ state: exit.value })
    : PreviewReplySchema.cases.Refused.make({
        error: Option.getOrElse(
          Cause.findErrorOption(exit.cause),
          () => new FlowVmError({ message: `The preview stopped: ${Cause.pretty(exit.cause)}` })
        ),
      })

const main = Effect.gen(function* runMain() {
  const finish = makeFinish()
  const request = yield* readStdin.pipe(Effect.flatMap(decodeRequest), Effect.option)

  if (Option.isNone(request)) {
    const refusal = encodeReply(
      PreviewReplySchema.cases.Refused.make({
        error: new FlowVmError({ message: "The preview request was malformed" }),
      })
    )

    finish(undefined, () => `${refusal}\n`)

    return
  }

  const { audit, maxNativeBytes, maxReplyBytes, token, workflowId } = request.value
  loadLazyGlobals()

  const budget = installNativeMemoryBudget(maxNativeBytes, (breachError) => {
    finish(budget, () => memoryLine(breachError, maxReplyBytes))
  })

  const exit = yield* Effect.exit(
    FlowVm.pipe(
      Effect.flatMap((vm) => vm.initial(workflowId, audit, Option.some(token))),
      Effect.provide(FlowVm.layerInline)
    )
  )

  const breach = budget.breach()
  finish(budget, () =>
    breach === undefined ? boundedReplyLine(replyOf(exit), maxReplyBytes) : memoryLine(breach, maxReplyBytes)
  )
})

await Effect.runPromise(main)
