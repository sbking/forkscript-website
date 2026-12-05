/**
 * The transport to one kind of check worker: one lazily spawned worker at a time, the requests it is serving, and
 * an explicit terminal state.
 *
 * - Interrupting the only request a worker is serving retires it: the VM stops computing a superseded check, and
 *   the next request spawns a fresh worker. That is the one healthy way a connection ends.
 * - A worker that crashes (`error`), can't deliver a message (`messageerror`), answers something that isn't a
 *   `CheckerResponse`, or whose `postMessage` throws, fails the channel for good. Readiness, every request in
 *   flight and every later request fail with the same `CheckFailed`, instead of waiting on a worker that will
 *   never answer.
 * - Closing the Scope the channel was made in terminates the worker and fails the same way, so no caller outlives
 *   the service.
 */
import { Deferred, Effect, Exit, Option, Schema } from "effect"

import {
  type CheckerRequest,
  type CheckerResponse,
  decodeResponseOption,
  encodeRequest,
} from "../domain/CheckerProtocol.ts"
import { CheckFailed } from "../domain/StudioState.ts"

/** What the channel needs of a `Worker`, so tests can stand in for one. */
export interface WorkerPort {
  postMessage(message: unknown): void
  terminate(): void
  addEventListener(type: "message" | "messageerror" | "error", listener: (event: Event) => void): void
  removeEventListener(type: "message" | "messageerror" | "error", listener: (event: Event) => void): void
}

/** Spawning a check worker failed, for example under a Content Security Policy that forbids workers. */
export class WorkerUnavailable extends Schema.TaggedError<WorkerUnavailable, { readonly brand: unique symbol }>()(
  "WorkerUnavailable",
  {
    message: Schema.String,
  }
) {}

interface Connection {
  readonly worker: WorkerPort
  readonly pending: Map<number, (exit: Exit.Exit<CheckerResponse, CheckFailed>) => void>
  readonly ready: Deferred.Deferred<void, CheckFailed>
  readonly detach: () => void
}

type ChannelState =
  | { readonly _tag: "Idle" }
  | { readonly _tag: "Open"; readonly connection: Connection }
  /** Terminal: every request from now on fails with `failure`. */
  | { readonly _tag: "Failed"; readonly failure: CheckFailed }

export interface WorkerChannel {
  /** Sends a request with a fresh id and waits for the response with that id. */
  readonly call: (
    request: (id: number) => CheckerRequest
  ) => Effect.Effect<CheckerResponse, CheckFailed | WorkerUnavailable>
  /** Spawns the worker if it isn't running and waits until it reports `Ready`. */
  readonly warm: Effect.Effect<void, CheckFailed | WorkerUnavailable>
}

const failed = (message: string) => new CheckFailed({ message, line: null })

/** An `ErrorEvent`'s message, else the event's type. Read structurally: not every realm has `ErrorEvent`. */
const describe = (event: Event): string => {
  const message: unknown = Reflect.get(event, "message")
  return typeof message === "string" && message !== "" ? message : event.type
}

/** Makes a channel whose worker and waiters belong to the current Scope. */
export const makeWorkerChannel = Effect.fnUntraced(function* (name: string, spawn: () => WorkerPort) {
  let state: ChannelState = { _tag: "Idle" }
  let nextId = 0

  /** Ends a connection: stops the worker, drops its listeners, and settles everyone waiting on it with `exit`. */
  const end = (connection: Connection, failure: CheckFailed | null) => {
    connection.detach()
    connection.worker.terminate()
    const waiters = [...connection.pending.values()]
    connection.pending.clear()
    const reason = failure ?? failed(`The ${name} worker was retired`)
    Deferred.doneUnsafe(connection.ready, Exit.fail(reason))
    for (const settle of waiters) settle(Exit.fail(reason))
  }

  /** The terminal failure: the connection, if any, ends with it, and so does every later request. */
  const fail = (failure: CheckFailed) => {
    const current = state
    if (current._tag === "Failed") return
    state = { _tag: "Failed", failure }
    if (current._tag === "Open") end(current.connection, failure)
  }

  /** A healthy end: the only request was interrupted, so the next one starts a fresh worker. */
  const retire = (connection: Connection) => {
    if (state._tag !== "Open" || state.connection !== connection) return
    state = { _tag: "Idle" }
    end(connection, null)
  }

  const connect = (): Connection => {
    const worker = spawn()
    const ready = Deferred.makeUnsafe<void, CheckFailed>()
    const pending = new Map<number, (exit: Exit.Exit<CheckerResponse, CheckFailed>) => void>()
    const onMessage = (event: Event) => {
      const response = decodeResponseOption(Reflect.get(event, "data"))
      if (Option.isNone(response)) return fail(failed(`The ${name} worker sent a malformed reply`))
      const reply = response.value
      if (reply._tag === "Ready") return void Deferred.doneUnsafe(ready, Exit.void)
      const settle = pending.get(reply.id)
      // An answer to a request whose caller was interrupted has no one waiting for it.
      if (settle === undefined) return
      pending.delete(reply.id)
      settle(Exit.succeed(reply))
    }
    const onMessageError = () => fail(failed(`The ${name} worker couldn't deliver a message`))
    const onError = (event: Event) => fail(failed(`The ${name} worker failed: ${describe(event)}`))
    worker.addEventListener("message", onMessage)
    worker.addEventListener("messageerror", onMessageError)
    worker.addEventListener("error", onError)
    const detach = () => {
      worker.removeEventListener("message", onMessage)
      worker.removeEventListener("messageerror", onMessageError)
      worker.removeEventListener("error", onError)
    }
    return { worker, pending, ready, detach }
  }

  /** The open connection, a new one, or the terminal failure. */
  const open = Effect.suspend((): Effect.Effect<Connection, CheckFailed | WorkerUnavailable> => {
    switch (state._tag) {
      case "Failed":
        return Effect.fail(state.failure)
      case "Open":
        return Effect.succeed(state.connection)
      case "Idle":
        return Effect.try({
          try: () => {
            const connection = connect()
            state = { _tag: "Open", connection }
            return connection
          },
          catch: (cause) => new WorkerUnavailable({ message: String(cause) }),
        })
    }
  })

  yield* Effect.addFinalizer(() => Effect.sync(() => fail(failed(`The ${name} worker shut down`))))

  const call = Effect.fn(`WorkerChannel.call`, { attributes: { channel: name } })(function* (
    request: (id: number) => CheckerRequest
  ) {
    const connection = yield* open
    return yield* Effect.callback<CheckerResponse, CheckFailed>((resume) => {
      const id = ++nextId
      connection.pending.set(id, (exit) => resume(exit))
      try {
        connection.worker.postMessage(encodeRequest(request(id)))
      } catch (cause) {
        fail(failed(`Couldn't send a request to the ${name} worker: ${String(cause)}`))
        return
      }
      return Effect.sync(() => {
        if (!connection.pending.delete(id)) return
        // Nothing else waits on this worker: stop the superseded run rather than let it finish.
        if (connection.pending.size === 0) retire(connection)
      })
    })
  })

  // A worker retired before it was ready (its only request was interrupted) isn't a failure: wait on the next one.
  const awaitReady: Effect.Effect<void, CheckFailed | WorkerUnavailable> = Effect.flatMap(open, (connection) =>
    Deferred.await(connection.ready).pipe(
      Effect.catch((failure) => (state._tag === "Failed" ? Effect.fail(failure) : Effect.suspend(() => awaitReady)))
    )
  )
  const warm = awaitReady.pipe(Effect.withSpan("WorkerChannel.warm", { attributes: { channel: name } }))

  return { call, warm } satisfies WorkerChannel
})
