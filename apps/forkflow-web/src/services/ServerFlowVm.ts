import { type ChildProcess, spawn as spawnProcess, type SpawnOptions } from "node:child_process"
import { fileURLToPath } from "node:url"

/**
 * The VM the server render runs: server-only, since it starts Node processes (`FlowVm.ts` stays browser-safe and
 * never imports this module).
 *
 * The server's previews come in two kinds. A workflow's own first pause (no `?save=`) wakes a root this server sealed
 * itself, so it runs inline as before. A `?save=` preview wakes a continuation anyone could have sealed and put in a
 * link, so it runs in a Node child process of its own (`worker/ssr-preview.worker.ts`) with a capped heap and a native
 * memory budget it enforces before each allocation, at most `concurrency` at a time, under a hard deadline and a cap
 * on the reply's size. A process shares no memory with the server, so a preview that exhausts its heap, or reaches
 * for more native memory than its budget, takes down only itself.
 *
 * Each preview holds its turn from before its process starts until after the process has exited: whatever ends the
 * preview (its reply, a limit, a crash, or the page request going away) kills the process and waits for its exit
 * before the next preview may start. The process's `error` listener is attached when it is spawned and stays until
 * that exit, so no race between a deadline, a disconnect and a failing process can surface as an unhandled `error`.
 */
import { Duration, Effect, Layer, Option, Schema, Semaphore } from "effect"

import { FlowVmError, type InitialState, PreviewLimitError, type WorkflowId } from "../domain/Flow.ts"
import type { SealToken } from "../domain/SealToken.ts"
import { FlowVm, type FlowVmApi } from "./FlowVm.ts"
import { makeInlineFlowVm } from "./InlineFlowVm.ts"
import {
  MinPreviewNativeBytes,
  MinPreviewReplyBytes,
  PreviewReplyJson,
  type PreviewRequest,
  PreviewRequestJson,
} from "./PreviewProtocol.ts"

/** What one `?save=` preview may take. */
export interface PreviewLimits {
  /** From starting the process to its reply. */
  readonly timeout: Duration.Input
  /** The reply line's size in UTF-8 bytes: the process refuses to send more, and the server kills one that does. */
  readonly maxReplyBytes: number
  /** The process's V8 old-space cap (`--max-old-space-size`). */
  readonly maxOldSpaceSizeMb: number
  /**
   * The process's `ArrayBuffer` and external memory, outside the V8 heap: an allocation that would take it past this
   * is refused before it is made (`worker/NativeMemoryBudget.ts`). About 9 MiB of it is in use before the guest runs.
   */
  readonly maxNativeBytes: number
  /** Previews running at once; the rest wait for a turn. */
  readonly concurrency: number
}

export const DefaultPreviewLimits: PreviewLimits = {
  timeout: Duration.millis(2500),
  maxReplyBytes: 256 * 1024,
  maxOldSpaceSizeMb: 64,
  maxNativeBytes: 16 * 1024 * 1024,
  concurrency: 2,
}

/** Starts a preview process: `node:child_process`'s `spawn`, or a wrapper around it that watches the processes. */
export type SpawnPreview = (command: string, args: ReadonlyArray<string>, options: SpawnOptions) => ChildProcess

export interface ServerFlowVmOptions extends Partial<PreviewLimits> {
  /** The preview process's module; `previewWorkerUrl` by default. */
  readonly workerUrl?: URL
  readonly spawn?: SpawnPreview
}

/**
 * The preview process's module: emitted beside the built server entry, or its TypeScript source in `vite dev` and
 * the tests. A variable, not a literal, so no bundler rewrites the `new URL(...)` below.
 */
const workerFile = import.meta.env?.PROD === true ? "./ssr-preview.worker.js" : "../worker/ssr-preview.worker.ts"
export const previewWorkerUrl: URL = new URL(workerFile, import.meta.url)

const decodeReply = Schema.decodeUnknownEffect(PreviewReplyJson)
const encodeRequest = Schema.encodeSync(PreviewRequestJson)

const limitError = (limit: PreviewLimitError["limit"], message: string) => new PreviewLimitError({ limit, message })

/** The reply line the process wrote, or the limit or crash that stopped it. */
type Outcome =
  | { readonly _tag: "Line"; readonly json: string }
  | { readonly _tag: "Stopped"; readonly error: PreviewLimitError }

/** V8's last words when the heap runs out; a native stack trace of several kilobytes follows them. */
const heapExhausted = /heap out of memory|Reached heap limit/i
/** How much of one stderr chunk is kept for the next, so the words above are found across a chunk boundary. */
const stderrCarry = 64

/** One preview process, watched from its spawn until it has exited. */
interface Watched {
  readonly child: ChildProcess
  /** Settles once: the reply line, or why there is none. Never rejects. */
  readonly outcome: Promise<Outcome>
  /** Resolves once the process has exited and its pipes have closed, or it never started. Never rejects. */
  readonly exited: Promise<void>
  /** Removes every listener `watch` attached; only after `exited`. */
  readonly detach: () => void
}

/**
 * Attaches every listener the preview needs the moment the process is spawned: the reply's bytes, counted as they
 * arrive (past `maxReplyBytes` the process is killed and nothing more is kept), stderr scanned for a heap exhaustion
 * (and otherwise dropped), and the process's `error`, `close` and pipe errors.
 */
const watch = (child: ChildProcess, maxReplyBytes: number): Watched => {
  let settle!: (outcome: Outcome) => void
  let confirmExit!: () => void
  let settled = false
  const outcome = new Promise<Outcome>((resolve) => {
    settle = (value) => {
      if (settled) return
      settled = true
      resolve(value)
    }
  })
  const exited = new Promise<void>((resolve) => {
    confirmExit = resolve
  })
  const stopped = (limit: PreviewLimitError["limit"], message: string) =>
    settle({ _tag: "Stopped", error: limitError(limit, message) })

  const chunks: Array<Buffer> = []
  let received = 0
  let carry = ""
  let outOfMemory = false

  const onData = (chunk: Buffer) => {
    if (settled) return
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
    if (outOfMemory) return
    const text = carry + chunk.toString("utf8")
    outOfMemory = heapExhausted.test(text)
    carry = text.slice(-stderrCarry)
  }
  // A pipe fails when the process dies under it (EPIPE on the request, say): the process's own exit reports that.
  const onPipeError = () => {}
  const onError = (error: Error) => {
    stopped("crashed", `The save preview process failed: ${error.message}`)
    // A process that never started has no exit to wait for.
    if (child.pid === undefined) confirmExit()
  }
  const onClose = (code: number | null, signal: NodeJS.Signals | null) => {
    if (code === 0 && received > 0) {
      settle({ _tag: "Line", json: Buffer.concat(chunks).toString("utf8") })
    } else if (outOfMemory) {
      stopped("memory", "The save preview ran out of its memory budget")
    } else {
      stopped(
        "crashed",
        `The save preview process ${signal === null ? `exited with code ${code}` : `was killed by ${signal}`} before answering`
      )
    }
    confirmExit()
  }

  child.on("error", onError)
  child.on("close", onClose)
  child.stdin?.on("error", onPipeError)
  child.stdout?.on("error", onPipeError)
  child.stderr?.on("error", onPipeError)
  child.stdout?.on("data", onData)
  child.stderr?.on("data", onStderr)

  const detach = () => {
    child.off("error", onError)
    child.off("close", onClose)
    child.stdin?.off("error", onPipeError)
    child.stdout?.off("error", onPipeError)
    child.stderr?.off("error", onPipeError)
    child.stdout?.off("data", onData)
    child.stderr?.off("data", onStderr)
  }
  return { child, outcome, exited, detach }
}

/**
 * The server's VM, for the Layer's Scope: the inline VM, with `initial` for a `?save=` token moved into bounded child
 * processes. Every other operation is the inline VM's (the server opens no sessions).
 */
export const makeServerFlowVm = (options?: ServerFlowVmOptions) =>
  Effect.gen(function* () {
    const inline = yield* makeInlineFlowVm
    const limits: PreviewLimits = {
      timeout: options?.timeout ?? DefaultPreviewLimits.timeout,
      maxReplyBytes: options?.maxReplyBytes ?? DefaultPreviewLimits.maxReplyBytes,
      maxOldSpaceSizeMb: options?.maxOldSpaceSizeMb ?? DefaultPreviewLimits.maxOldSpaceSizeMb,
      maxNativeBytes: options?.maxNativeBytes ?? DefaultPreviewLimits.maxNativeBytes,
      concurrency: options?.concurrency ?? DefaultPreviewLimits.concurrency,
    }
    // Limits the request couldn't carry would fail every preview as a crash: a misconfigured server is a defect.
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

    /**
     * The process, in the preview's Scope. Closing the Scope (on a reply, a failure, the deadline or an interruption)
     * kills a process still running and waits for its exit before the listeners come off.
     */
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
          Effect.promise(() => {
            const { child } = watched
            if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL")
            return watched.exited
          }).pipe(Effect.andThen(Effect.sync(watched.detach)))
      )

    const preview = (workflowId: WorkflowId, audit: boolean, token: SealToken) =>
      Effect.gen(function* () {
        const watched = yield* startProcess({
          workflowId,
          audit,
          token,
          maxReplyBytes: limits.maxReplyBytes,
          maxNativeBytes: limits.maxNativeBytes,
        })
        const outcome = yield* Effect.promise(() => watched.outcome)
        if (outcome._tag === "Stopped") return yield* outcome.error
        const reply = yield* decodeReply(outcome.json).pipe(
          Effect.mapError(
            (error) =>
              new FlowVmError({ message: `The preview process answered outside its protocol: ${error.message}` })
          )
        )
        switch (reply._tag) {
          case "Previewed":
            return reply.state satisfies InitialState
          case "Refused":
            return yield* Effect.fail(reply.error)
          case "LimitExceeded":
            return yield* limitError(reply.reason === "memory" ? "memory" : "reply-bytes", reply.message)
        }
      }).pipe(
        Effect.timeoutOrElse({
          duration: limits.timeout,
          orElse: () => Effect.fail(limitError("timeout", `The save preview took longer than ${timeoutText}`)),
        }),
        // The Scope closes (the process killed and exited) before the turn is given back.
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

/**
 * The server render's VM (`entry.server.ts`): trusted built-in first pauses inline, `?save=` previews in bounded
 * child processes. Server-only; the browser and the tests of the page use `FlowVm.layerInline` or `FlowVm.layerWorker`.
 */
export const layerServer: Layer.Layer<FlowVm> = Layer.effect(FlowVm, makeServerFlowVm())

/** `layerServer` with other limits or a watched `spawn`, for tests that push a preview past one. */
export const layerServerWith = (options: ServerFlowVmOptions): Layer.Layer<FlowVm> =>
  Layer.effect(FlowVm, makeServerFlowVm(options))
