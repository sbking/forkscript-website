import { Context, Deferred, Duration, Effect, Function as Fn, Layer, Option, Schema, Semaphore } from "effect"

import { FlowVmError, PreviewLimitError } from "../domain/flow.ts"
import type { InitialState, WorkflowId } from "../domain/flow.ts"
import type { SealToken } from "../domain/seal-token.ts"
import { FlowVm } from "./flow-vm.ts"
import type { FlowVmApi } from "./flow-vm.ts"
import {
  MinPreviewNativeBytes,
  MinPreviewReplyBytes,
  PreviewReplyJson,
  PreviewReplySchema,
  PreviewRequestJson,
} from "./preview-protocol.ts"
import type { PreviewRequest } from "./preview-protocol.ts"

const { spawn: spawnProcess } = process.getBuiltinModule("node:child_process")

const { fileURLToPath } = process.getBuiltinModule("node:url")

type ChildProcess = ReturnType<typeof spawnProcess>

type SpawnOptions = Parameters<typeof spawnProcess>[2]

export interface PreviewLimits {
  readonly timeout: Duration.Input

  readonly maxReplyBytes: number

  readonly maxOldSpaceSizeMb: number

  readonly maxNativeBytes: number

  readonly concurrency: number
}

export const DefaultPreviewLimits: PreviewLimits = {
  timeout: Duration.millis(2500),
  maxReplyBytes: 256 * 1024,
  maxOldSpaceSizeMb: 64,
  maxNativeBytes: 16 * 1024 * 1024,
  concurrency: 2,
}

export type SpawnPreview = (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess

export interface ServerFlowVmOptions extends Partial<PreviewLimits> {
  readonly workerUrl?: URL
  readonly spawn?: SpawnPreview
}

const workerFile = import.meta.env?.PROD ? "./ssr-preview.worker.js" : "../worker/ssr-preview.worker.ts"

export const previewWorkerUrl: URL = new URL(workerFile, import.meta.url)

const decodeReply = Schema.decodeEffect(PreviewReplyJson)

const encodeRequest = Schema.encodeSync(PreviewRequestJson)

const limitError = (limit: PreviewLimitError["limit"], message: string) => new PreviewLimitError({ limit, message })

const heapExhausted = /heap out of memory|Reached heap limit/iu

const stderrCarry = 64

interface Watched {
  readonly child: ChildProcess

  readonly outcome: Deferred.Deferred<string, PreviewLimitError>

  readonly exited: Deferred.Deferred<void>

  readonly detach: () => void
}

const watch = (child: ChildProcess, maxReplyBytes: number): Watched => {
  const outcome = Deferred.makeUnsafe<string, PreviewLimitError>()
  const exited: Deferred.Deferred<void> = Deferred.makeUnsafe()

  const stopped = (limit: PreviewLimitError["limit"], message: string) => {
    Deferred.doneUnsafe(outcome, Effect.fail(limitError(limit, message)))
  }

  const chunks: Buffer[] = []
  let received = 0
  let carry = ""
  let outOfMemory = false

  const onData = (chunk: Buffer) => {
    if (Deferred.isDoneUnsafe(outcome)) {
      return
    }

    received += chunk.byteLength

    if (received > maxReplyBytes) {
      chunks.length = 0
      stopped("reply-bytes", `The save preview sent more than its ${maxReplyBytes}-byte budget`)
      child.kill("SIGKILL")

      return
    }

    chunks.push(chunk)
  }

  const onStderr = (chunk: Buffer) => {
    if (outOfMemory) {
      return
    }

    const text = carry + chunk.toString("utf-8")
    outOfMemory = heapExhausted.test(text)
    carry = text.slice(-stderrCarry)
  }

  const onError = (error: Error) => {
    stopped("crashed", `The save preview process failed: ${error.message}`)

    if (child.pid === undefined) {
      Deferred.doneUnsafe(exited, Effect.void)
    }
  }

  const onClose = (code: number | null, signal: NodeJS.Signals | null) => {
    if (code === 0 && received > 0) {
      Deferred.doneUnsafe(outcome, Effect.succeed(Buffer.concat(chunks).toString("utf-8")))
    } else if (outOfMemory) {
      stopped("memory", "The save preview ran out of its memory budget")
    } else {
      stopped(
        "crashed",
        `The save preview process ${signal === null ? `exited with code ${code}` : `was killed by ${signal}`} before answering`
      )
    }

    Deferred.doneUnsafe(exited, Effect.void)
  }

  child.on("error", onError)
  child.on("close", onClose)
  child.stdin?.on("error", Fn.constVoid)
  child.stdout?.on("error", Fn.constVoid)
  child.stderr?.on("error", Fn.constVoid)
  child.stdout?.on("data", onData)
  child.stderr?.on("data", onStderr)

  const detach = () => {
    child.off("error", onError)
    child.off("close", onClose)
    child.stdin?.off("error", Fn.constVoid)
    child.stdout?.off("error", Fn.constVoid)
    child.stderr?.off("error", Fn.constVoid)
    child.stdout?.off("data", onData)
    child.stderr?.off("data", onStderr)
  }

  return { child, outcome, exited, detach }
}

export const makeServerFlowVm = (options?: ServerFlowVmOptions) =>
  Effect.gen(function* runMakeServerFlowVm() {
    const inline = Context.get(yield* Layer.build(FlowVm.layerInline), FlowVm)

    const limits: PreviewLimits = {
      timeout: options?.timeout ?? DefaultPreviewLimits.timeout,
      maxReplyBytes: options?.maxReplyBytes ?? DefaultPreviewLimits.maxReplyBytes,
      maxOldSpaceSizeMb: options?.maxOldSpaceSizeMb ?? DefaultPreviewLimits.maxOldSpaceSizeMb,
      maxNativeBytes: options?.maxNativeBytes ?? DefaultPreviewLimits.maxNativeBytes,
      concurrency: options?.concurrency ?? DefaultPreviewLimits.concurrency,
    }

    if (!Number.isInteger(limits.maxReplyBytes) || limits.maxReplyBytes < MinPreviewReplyBytes) {
      return yield* Effect.die(new RangeError(`maxReplyBytes must be an integer of at least ${MinPreviewReplyBytes}`))
    }

    if (!Number.isInteger(limits.maxNativeBytes) || limits.maxNativeBytes < MinPreviewNativeBytes) {
      return yield* Effect.die(new RangeError(`maxNativeBytes must be an integer of at least ${MinPreviewNativeBytes}`))
    }

    const workerPath = fileURLToPath(options?.workerUrl ?? previewWorkerUrl)
    const spawn: SpawnPreview = options?.spawn ?? spawnProcess
    const turns = yield* Semaphore.make(limits.concurrency)
    const timeoutText = `${Duration.toMillis(limits.timeout) / 1000} s`

    const startProcess = (request: PreviewRequest) =>
      Effect.acquireRelease(
        Effect.try({
          try: () => {
            const line = `${encodeRequest(request)}\n`

            const child = spawn(process.execPath, [`--max-old-space-size=${limits.maxOldSpaceSizeMb}`, workerPath], {
              stdio: ["pipe", "pipe", "pipe"],
              windowsHide: true,
            })

            const watched = watch(child, limits.maxReplyBytes)
            child.stdin?.end(line)

            return watched
          },
          catch: (cause) => limitError("crashed", `The save preview process didn't start: ${String(cause)}`),
        }),
        (watched) =>
          Effect.suspend(() => {
            const { child } = watched

            if (child.exitCode === null && child.signalCode === null) {
              child.kill("SIGKILL")
            }

            return Deferred.await(watched.exited)
          }).pipe(Effect.andThen(Effect.sync(watched.detach)))
      )

    const preview = (workflowId: WorkflowId, audit: boolean, token: SealToken) =>
      Effect.gen(function* runPreview() {
        const watched = yield* startProcess({
          workflowId,
          audit,
          token,
          maxReplyBytes: limits.maxReplyBytes,
          maxNativeBytes: limits.maxNativeBytes,
        })

        const json = yield* Deferred.await(watched.outcome)

        const reply = yield* decodeReply(json).pipe(
          Effect.mapError(
            (error) =>
              new FlowVmError({ message: `The preview process answered outside its protocol: ${error.message}` })
          )
        )

        return yield* PreviewReplySchema.match(reply, {
          Previewed: ({ state }) => Effect.succeed(state satisfies InitialState),
          Refused: ({ error: failure }) => Effect.fail(failure),
          LimitExceeded: ({ reason, message }) =>
            Effect.fail(limitError(reason === "memory" ? "memory" : "reply-bytes", message)),
        })
      }).pipe(
        Effect.timeoutOrElse({
          duration: limits.timeout,
          orElse: () => Effect.fail(limitError("timeout", `The save preview took longer than ${timeoutText}`)),
        }),

        Effect.scoped,
        turns.withPermits(1),
        Effect.withSpan("FlowVm.server.preview", { attributes: { workflowId, audit } })
      )

    return {
      ...inline,
      initial: (workflowId, audit, token) =>
        Option.isNone(token) ? inline.initial(workflowId, audit, token) : preview(workflowId, audit, token.value),
    } satisfies FlowVmApi
  })

export const layerServer: Layer.Layer<FlowVm> = Layer.effect(FlowVm, makeServerFlowVm())

export const layerServerWith = (options: ServerFlowVmOptions): Layer.Layer<FlowVm> =>
  Layer.effect(FlowVm, makeServerFlowVm(options))
