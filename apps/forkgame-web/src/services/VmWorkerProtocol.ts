/**
 * The message protocol between the page and the Forkgame VM's Web Worker (`worker/game.worker.ts`), and the page's
 * end of it.
 *
 * A connection has one terminal state. Once it ends (the worker crashed, posted something unreadable or outside the
 * protocol, a post threw, or the connection's Scope closed), readiness, every call in flight and every later call
 * fail with the same `GameVmError`: nothing ever waits on a worker that can no longer answer.
 *
 * A cancelled call can still succeed in the worker: its `cancel` may arrive after the call finished. A call that
 * acquires something there (an `Open` registers a session) names how to release it, and a late success to that call,
 * once cancelled, sends the release instead of being dropped, so no session outlives the page's interest in it.
 * The worker answers every cancelled call it interrupted, so the page forgets each cancelled call once answered.
 */
import { UiSchema } from "@effect/ui"
import { Deferred, Effect, Exit, Option, Schema } from "effect"

import { ForkGameError, GameVmError, Move, NodeId, SearchBounds, SessionId } from "../domain/GameState.ts"
import { Level } from "../domain/Level.ts"
import { SealToken } from "../domain/SealToken.ts"

/** One VM operation, as the page asks the worker for it. */
export const VmRequest = UiSchema.TaggedEnum({
  Ping: {},
  Open: { level: Level, token: Schema.NullOr(SealToken) },
  Step: { sessionId: SessionId, from: NodeId, move: Move },
  JumpTo: { sessionId: SessionId, id: NodeId },
  Foresight: { sessionId: SessionId, id: NodeId, bounds: Schema.NullOr(SearchBounds) },
  Seal: { sessionId: SessionId, id: NodeId },
  Peek: { level: Level, token: Schema.NullOr(SealToken) },
  Prove: { level: Level, bounds: Schema.NullOr(SearchBounds) },
  Close: { sessionId: SessionId },
})
export type VmRequest = typeof VmRequest.Type

/** What the page posts: a call, or the cancellation of one it no longer waits for. */
export const VmEnvelope = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("call"), id: Schema.Int, request: VmRequest }),
  Schema.Struct({ kind: Schema.Literal("cancel"), id: Schema.Int }),
])
export type VmEnvelope = typeof VmEnvelope.Type

/**
 * What the worker posts back: a call's value, which the page decodes with the operation's own Schema, or its typed
 * failure.
 */
export const VmReply = Schema.Union([
  Schema.Struct({ id: Schema.Int, ok: Schema.Literal(true), value: Schema.Unknown }),
  Schema.Struct({ id: Schema.Int, ok: Schema.Literal(false), error: ForkGameError }),
])
export type VmReply = typeof VmReply.Type

export const encodeEnvelope = Schema.encodeSync(VmEnvelope)
export const decodeEnvelope = Schema.decodeUnknownOption(VmEnvelope)
export const encodeReply = Schema.encodeSync(VmReply)
const decodeReply = Schema.decodeUnknownOption(VmReply)

/** The page's end of a worker connection. */
export interface VmWorkerConnection {
  /**
   * Calls one operation and decodes its value with `success`. Interrupting it cancels the call in the worker; if the
   * worker had already succeeded, `release` names the request that undoes the value, which the page then sends.
   */
  readonly call: <S extends Schema.Decoder<unknown>>(
    request: VmRequest,
    success: S,
    options?: CallOptions<S["Type"]>
  ) => Effect.Effect<S["Type"], ForkGameError>
  /** Fails with the error that ended the connection, once it has ended. Never succeeds. */
  readonly ended: Effect.Effect<never, GameVmError>
}

/** How a call releases what it acquired in the worker, should its success arrive after the page cancelled it. */
export interface CallOptions<A> {
  readonly release?: ((value: A) => VmRequest) | undefined
}

/**
 * Starts a worker with `spawn` and connects to it, for the caller's Scope: closing the Scope ends the connection,
 * removes its listeners and terminates the worker.
 */
export const connectVmWorker = Effect.fnUntraced(function* (spawn: () => Worker) {
  const pending = new Map<number, Deferred.Deferred<unknown, ForkGameError>>()
  /** Cancelled calls whose late success must be released, by call id, until the worker answers them. */
  const abandoned = new Map<number, (value: unknown) => void>()
  const ended = Deferred.makeUnsafe<never, GameVmError>()
  let terminal: GameVmError | undefined
  let next = 0

  /** Enters the terminal state, once: fails every waiting caller, and with them every later one. */
  const end = (message: string): GameVmError => {
    if (terminal !== undefined) return terminal
    const error = new GameVmError({ message })
    terminal = error
    Deferred.doneUnsafe(ended, Exit.fail(error))
    for (const deferred of pending.values()) Deferred.doneUnsafe(deferred, Exit.fail(error))
    pending.clear()
    abandoned.clear()
    return error
  }

  const worker = yield* Effect.acquireRelease(
    Effect.try({
      try: spawn,
      catch: (cause) => new GameVmError({ message: `The VM worker didn't start: ${String(cause)}` }),
    }),
    (worker) =>
      Effect.sync(() => {
        end("The VM worker closed")
        worker.terminate()
      })
  )

  const onMessage = (event: MessageEvent<unknown>) =>
    Option.match(decodeReply(event.data), {
      onNone: () => void end("The VM worker answered outside its protocol"),
      onSome: (reply) => {
        const deferred = pending.get(reply.id)
        if (deferred === undefined) {
          // A reply to a call the page cancelled: nobody waits for it, but a late success may need releasing.
          const release = abandoned.get(reply.id)
          abandoned.delete(reply.id)
          if (release !== undefined && reply.ok) release(reply.value)
          return
        }
        pending.delete(reply.id)
        Deferred.doneUnsafe(deferred, reply.ok ? Exit.succeed(reply.value) : Exit.fail(reply.error))
      },
    })
  const onError = (event: ErrorEvent) => void end(`The VM worker failed: ${event.message || "an uncaught error"}`)
  const onMessageError = () => void end("The VM worker posted a message the page couldn't read")
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      worker.addEventListener("message", onMessage)
      worker.addEventListener("error", onError)
      worker.addEventListener("messageerror", onMessageError)
    }),
    () =>
      Effect.sync(() => {
        end("The VM worker closed")
        worker.removeEventListener("message", onMessage)
        worker.removeEventListener("error", onError)
        worker.removeEventListener("messageerror", onMessageError)
      })
  )

  /** Posts an envelope; a post that throws (an unclonable value, a dead port) ends the connection. */
  const post = (envelope: VmEnvelope): GameVmError | undefined => {
    if (terminal !== undefined) return terminal
    try {
      worker.postMessage(encodeEnvelope(envelope))
      return undefined
    } catch (cause) {
      return end(`Couldn't post to the VM worker: ${String(cause)}`)
    }
  }

  /** Sends a request nobody waits for: its reply finds no pending call and is dropped. */
  const fireAndForget = (request: VmRequest) => void post({ kind: "call", id: ++next, request })

  /** What a late success to a cancelled call does: decode it, and send its release. An undecodable value is let go. */
  const releaser = <S extends Schema.Decoder<unknown>>(success: S, release: (value: S["Type"]) => VmRequest) => {
    const decode = Schema.decodeUnknownOption(success)
    return (value: unknown): void =>
      Option.match(decode(value), {
        onNone: () => {},
        onSome: (decoded) => fireAndForget(release(decoded)),
      })
  }

  const call = <S extends Schema.Decoder<unknown>>(
    request: VmRequest,
    success: S,
    options?: CallOptions<S["Type"]>
  ): Effect.Effect<S["Type"], ForkGameError> =>
    Effect.uninterruptibleMask((restore) =>
      Effect.suspend(() => {
        if (terminal !== undefined) return Effect.fail(terminal)
        const id = ++next
        const deferred = Deferred.makeUnsafe<unknown, ForkGameError>()
        pending.set(id, deferred)
        const failed = post({ kind: "call", id, request })
        if (failed !== undefined) return Effect.fail(failed)
        return restore(Deferred.await(deferred)).pipe(
          Effect.onInterrupt(() =>
            Effect.sync(() => {
              if (!pending.delete(id)) return
              if (options?.release !== undefined) abandoned.set(id, releaser(success, options.release))
              post({ kind: "cancel", id })
            })
          ),
          Effect.flatMap((value) =>
            Schema.decodeUnknownEffect(success)(value).pipe(
              // A value outside the operation's Schema means the two ends disagree: nothing later can be trusted.
              Effect.mapError((error) => end(`The VM worker answered outside its protocol: ${error.message}`))
            )
          )
        )
      })
    )

  return { call, ended: Deferred.await(ended) } satisfies VmWorkerConnection
})
