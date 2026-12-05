import { Cause, Deferred, Effect, Exit, FiberMap, Match, Option, Predicate, Result, Schema } from "effect"
import type { Scope } from "effect"

export type WorkerSchema = Schema.ConstraintCodec<unknown>

export interface WorkerOperation {
  readonly payload: WorkerSchema
  readonly success: WorkerSchema
  readonly error?: WorkerSchema
}

export type WorkerOperations = Readonly<Record<string, WorkerOperation>>

export interface WorkerProtocol<Ops extends WorkerOperations> {
  readonly operations: Ops
}

export type WorkerOperationName<Ops extends WorkerOperations> = keyof Ops & string

export type WorkerPayload<Op extends WorkerOperation> = Op["payload"]["Type"]

export type WorkerSuccess<Op extends WorkerOperation> = Op["success"]["Type"]

export type WorkerFailure<Op extends WorkerOperation> = Op extends { readonly error: infer E extends WorkerSchema }
  ? E["Type"]
  : never

export type WorkerCall<Ops extends WorkerOperations> = {
  readonly [K in WorkerOperationName<Ops>]: { readonly operation: K; readonly payload: WorkerPayload<Ops[K]> }
}[WorkerOperationName<Ops>]

export const makeWorkerProtocol = <const Ops extends WorkerOperations>(operations: Ops): WorkerProtocol<Ops> => ({
  operations,
})

// oxlint-disable-next-line eslint/no-redeclare -- A Schema and its decoded type share one name across TypeScript's value and type namespaces.
export const WorkerChannelErrorReason = Schema.Literals([
  "SpawnFailed",
  "WorkerCrashed",
  "MessageError",
  "MalformedReply",
  "PostFailed",
  "Closed",
  "EncodeFailed",
  "Defect",
  "Cancelled",
])

export type WorkerChannelErrorReason = typeof WorkerChannelErrorReason.Type

export const terminalWorkerChannelReasons: ReadonlySet<WorkerChannelErrorReason> = new Set([
  "SpawnFailed",
  "WorkerCrashed",
  "MessageError",
  "MalformedReply",
  "PostFailed",
  "Closed",
])

export class WorkerChannelError extends Schema.TaggedError<WorkerChannelError, { readonly brand: unique symbol }>()(
  "WorkerChannelError",
  {
    channel: Schema.String,
    reason: WorkerChannelErrorReason,
    message: Schema.String,
  }
) {}

export const isTerminalWorkerChannelError = (error: WorkerChannelError): boolean =>
  terminalWorkerChannelReasons.has(error.reason)

const CallMessage = Schema.TaggedStruct("Call", { id: Schema.Int, operation: Schema.String, payload: Schema.Unknown })

const CancelMessage = Schema.TaggedStruct("Cancel", { id: Schema.Int })

const PageMessage = Schema.Union([CallMessage, CancelMessage])

const ReadyMessage = Schema.TaggedStruct("Ready", {})

const SuccessMessage = Schema.TaggedStruct("Success", { id: Schema.Int, value: Schema.Unknown })

const FailureMessage = Schema.TaggedStruct("Failure", { id: Schema.Int, error: Schema.Unknown })

const DefectMessage = Schema.TaggedStruct("Defect", { id: Schema.Int, message: Schema.String })

const CancelledMessage = Schema.TaggedStruct("Cancelled", { id: Schema.Int })

const ProtocolErrorMessage = Schema.TaggedStruct("ProtocolError", { message: Schema.String })

const WorkerMessage = Schema.Union([
  ReadyMessage,
  SuccessMessage,
  FailureMessage,
  DefectMessage,
  CancelledMessage,
  ProtocolErrorMessage,
])

type PageRequest = typeof PageMessage.Type

type CallRequest = typeof CallMessage.Type

type WorkerReply = typeof WorkerMessage.Type

type SuccessReply = typeof SuccessMessage.Type

type FailureReply = typeof FailureMessage.Type

export type PageWireMessage = typeof PageMessage.Encoded

export type WorkerWireMessage = typeof WorkerMessage.Encoded

const encodePageMessage = Schema.encodeSync(PageMessage)

const decodePageMessage = Schema.decodeUnknownOption(PageMessage)

const encodeWorkerMessage = Schema.encodeSync(WorkerMessage)

const decodeWorkerMessage = Schema.decodeUnknownOption(WorkerMessage)

const issueOf = (exit: Exit.Failure<unknown, Schema.SchemaError>): string =>
  Option.match(Cause.findErrorOption(exit.cause), {
    onNone: () => Cause.pretty(exit.cause),
    onSome: (error) => error.message,
  })

const successDecoderOf = <Op extends WorkerOperation>(
  operation: Op
): ((reply: SuccessReply) => Exit.Exit<WorkerSuccess<Op>, Schema.SchemaError>) => {
  const decode = Schema.decodeUnknownExit(operation.success)

  return (reply: SuccessReply) => decode(reply.value)
}

const failureDecoderOf = <Op extends WorkerOperation>(
  operation: Op
): ((reply: FailureReply) => Exit.Exit<WorkerFailure<Op>, Schema.SchemaError>) => {
  const decode = Schema.decodeUnknownExit(operation.error ?? Schema.Never)

  return (reply) =>
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- SAFETY: WorkerFailure<Op> is the Type of the operation's declared error Schema, or never when it declares none, and Schema.Never decodes nothing.
    decode(reply.error) as Exit.Exit<WorkerFailure<Op>, Schema.SchemaError>
}

export interface WorkerPortEvent {
  readonly type: string
  readonly data?: unknown
  readonly message?: unknown
}

type WorkerPortEventType = "message" | "messageerror" | "error"

type WorkerPortListener = (event: WorkerPortEvent) => void

export interface WorkerPort {
  readonly postMessage: (message: PageWireMessage) => void
  readonly terminate: () => void
  readonly addEventListener: (type: WorkerPortEventType, listener: WorkerPortListener) => void
  readonly removeEventListener: (type: WorkerPortEventType, listener: WorkerPortListener) => void
}

export interface WorkerCallOptions<Ops extends WorkerOperations, K extends WorkerOperationName<Ops>> {
  readonly release?: ((value: WorkerSuccess<Ops[K]>) => WorkerCall<Ops>) | undefined
}

export interface WorkerChannel<Ops extends WorkerOperations> {
  readonly name: string
  readonly ready: Effect.Effect<void, WorkerChannelError>
  readonly call: <K extends WorkerOperationName<Ops>>(
    operation: K,
    payload: WorkerPayload<Ops[K]>,
    options?: WorkerCallOptions<Ops, K>
  ) => Effect.Effect<WorkerSuccess<Ops[K]>, WorkerFailure<Ops[K]> | WorkerChannelError>
  readonly ended: Effect.Effect<never, WorkerChannelError>
}

export interface WorkerChannelOptions {
  readonly name?: string | undefined
}

interface PendingCall {
  readonly succeed: (reply: SuccessReply) => Exit.Exit<void, Schema.SchemaError>
  readonly fail: (reply: FailureReply) => Exit.Exit<void, Schema.SchemaError>
  readonly abort: (failure: WorkerChannelError) => void
}

interface ReleaseCall {
  readonly operation: string
  readonly payload: unknown
}

interface AbandonedCall {
  readonly release: (reply: SuccessReply) => Exit.Exit<ReleaseCall, Schema.SchemaError>
}

const definitionOf = <Ops extends WorkerOperations, K extends WorkerOperationName<Ops>>(
  protocol: WorkerProtocol<Ops>,
  operation: K
): Ops[K] | undefined => (Object.hasOwn(protocol.operations, operation) ? protocol.operations[operation] : undefined)

const deliverPageMessage = (port: WorkerPort, message: PageRequest) => {
  port.postMessage(encodePageMessage(message))
}

const describeEvent = (event: WorkerPortEvent): string =>
  Predicate.isString(event.message) && event.message !== "" ? event.message : event.type

export const makeWorkerChannel = <Ops extends WorkerOperations>(
  protocol: WorkerProtocol<Ops>,
  spawn: () => WorkerPort,
  options?: WorkerChannelOptions
): Effect.Effect<WorkerChannel<Ops>, WorkerChannelError, Scope.Scope> =>
  Effect.gen(function* connectWorkerChannel() {
    const name = options?.name ?? "worker"
    const ready: Deferred.Deferred<void, WorkerChannelError> = Deferred.makeUnsafe()
    const ended = Deferred.makeUnsafe<never, WorkerChannelError>()
    const pending = new Map<number, PendingCall>()
    const abandoned = new Map<number, AbandonedCall>()
    const listening = new Set<() => void>()
    let terminal: WorkerChannelError | undefined
    let lastCallId = 0
    let workerPort: WorkerPort | undefined

    const nextCallId = (): number => {
      lastCallId += 1

      return lastCallId
    }

    const detachListeners = () => {
      for (const remove of listening) {
        remove()
      }

      listening.clear()
    }

    const channelError = (reason: WorkerChannelErrorReason, message: string) =>
      new WorkerChannelError({ channel: name, reason, message })

    const end = (reason: WorkerChannelErrorReason, message: string): WorkerChannelError => {
      if (terminal !== undefined) {
        return terminal
      }

      const failure = channelError(reason, message)
      terminal = failure
      const waiting = [...pending.values()]
      pending.clear()
      abandoned.clear()
      Deferred.doneUnsafe(ready, Exit.fail(failure))
      Deferred.doneUnsafe(ended, Exit.fail(failure))

      for (const waitingCall of waiting) {
        waitingCall.abort(failure)
      }

      detachListeners()
      workerPort?.terminate()

      return failure
    }

    const post = (message: PageRequest): Option.Option<WorkerChannelError> => {
      if (terminal !== undefined) {
        return Option.some(terminal)
      }

      const posted = Result.try({
        try: () => {
          if (workerPort !== undefined) {
            deliverPageMessage(workerPort, message)
          }
        },
        catch: String,
      })

      return Result.isSuccess(posted)
        ? Option.none()
        : Option.some(end("PostFailed", `Couldn't post to the ${name} worker: ${posted.failure}`))
    }

    const endOutsideProtocol = (exit: Exit.Failure<unknown, Schema.SchemaError>) => {
      end("MalformedReply", `The ${name} worker answered outside its protocol: ${issueOf(exit)}`)
    }

    const settle = (id: number, settled: Exit.Exit<void, Schema.SchemaError>): void => {
      if (Exit.isSuccess(settled)) {
        pending.delete(id)

        return
      }

      endOutsideProtocol(settled)
    }

    const send = (release: ReleaseCall) => {
      const operation: WorkerOperation | undefined = Object.hasOwn(protocol.operations, release.operation)
        ? protocol.operations[release.operation]
        : undefined

      if (operation === undefined) {
        return
      }

      const payload = Schema.encodeExit(operation.payload)(release.payload)

      if (Exit.isSuccess(payload)) {
        post(CallMessage.make({ id: nextCallId(), operation: release.operation, payload: payload.value }))
      }
    }

    const releaseLateSuccess = (reply: SuccessReply) => {
      const cancelled = abandoned.get(reply.id)

      if (cancelled === undefined) {
        return
      }

      abandoned.delete(reply.id)
      const release = cancelled.release(reply)

      if (Exit.isFailure(release)) {
        endOutsideProtocol(release)

        return
      }

      send(release.value)
    }

    const receiveSuccess = (reply: SuccessReply) => {
      const pendingCall = pending.get(reply.id)

      if (pendingCall === undefined) {
        releaseLateSuccess(reply)

        return
      }

      settle(reply.id, pendingCall.succeed(reply))
    }

    const receiveFailure = (reply: FailureReply) => {
      const pendingCall = pending.get(reply.id)

      if (pendingCall === undefined) {
        abandoned.delete(reply.id)

        return
      }

      settle(reply.id, pendingCall.fail(reply))
    }

    const abortCall = (id: number, failure: WorkerChannelError) => {
      const pendingCall = pending.get(id)

      if (pendingCall === undefined) {
        abandoned.delete(id)

        return
      }

      pending.delete(id)
      pendingCall.abort(failure)
    }

    const receive = (reply: WorkerReply): void => {
      Match.valueTags(reply, {
        Ready: () => {
          Deferred.doneUnsafe(ready, Exit.void)
        },
        ProtocolError: ({ message }) => {
          end("MalformedReply", `The ${name} worker couldn't read a call: ${message}`)
        },
        Success: receiveSuccess,
        Failure: receiveFailure,
        Defect: ({ id, message }) => {
          abortCall(id, channelError("Defect", `The ${name} worker's handler failed: ${message}`))
        },
        Cancelled: ({ id }) => {
          abortCall(id, channelError("Cancelled", `The ${name} worker cancelled the call`))
        },
      })
    }

    const onMessage = (event: WorkerPortEvent) => {
      if (terminal !== undefined) {
        return
      }

      Option.match(decodeWorkerMessage(event.data), {
        onNone: () => {
          end("MalformedReply", `The ${name} worker answered outside its protocol`)
        },
        onSome: receive,
      })
    }

    const onMessageError = () => {
      end("MessageError", `The ${name} worker posted a message the page couldn't read`)
    }

    const onError = (event: WorkerPortEvent) => {
      end("WorkerCrashed", `The ${name} worker failed: ${describeEvent(event)}`)
    }

    const spawnFailed = (cause: unknown) =>
      channelError("SpawnFailed", `The ${name} worker didn't start: ${String(cause)}`)

    const listen = (port: WorkerPort, type: WorkerPortEventType, listener: WorkerPortListener) =>
      Effect.acquireRelease(
        Effect.try({
          try: () => {
            port.addEventListener(type, listener)

            const remove = () => {
              port.removeEventListener(type, listener)
            }

            listening.add(remove)

            return remove
          },
          catch: spawnFailed,
        }),
        (remove) =>
          Effect.sync(() => {
            if (listening.delete(remove)) {
              remove()
            }
          })
      )

    const spawned = yield* Effect.acquireRelease(
      Effect.try({
        try: () => {
          const port = spawn()
          workerPort = port

          return port
        },
        catch: spawnFailed,
      }),
      () =>
        Effect.sync(() => {
          end("Closed", `The ${name} worker closed`)
        })
    )

    yield* Effect.all(
      [
        listen(spawned, "message", onMessage),
        listen(spawned, "messageerror", onMessageError),
        listen(spawned, "error", onError),
      ],
      { discard: true }
    ).pipe(
      Effect.tapError((failure) =>
        Effect.sync(() => {
          end(failure.reason, failure.message)
        })
      )
    )

    const call = <K extends WorkerOperationName<Ops>>(
      operation: K,
      payload: WorkerPayload<Ops[K]>,
      callOptions?: WorkerCallOptions<Ops, K>
    ): Effect.Effect<WorkerSuccess<Ops[K]>, WorkerFailure<Ops[K]> | WorkerChannelError> => {
      const answer: Effect.Effect<WorkerSuccess<Ops[K]>, WorkerFailure<Ops[K]> | WorkerChannelError> = Effect.andThen(
        Deferred.await(ready),
        Effect.uninterruptibleMask((restore) =>
          Effect.suspend(() => {
            if (terminal !== undefined) {
              return Effect.fail(terminal)
            }

            const definition = definitionOf(protocol, operation)

            if (definition === undefined) {
              return Effect.fail(
                channelError("EncodeFailed", `The ${name} worker's protocol has no operation ${operation}`)
              )
            }

            const encoded = Schema.encodeExit(definition.payload)(payload)

            if (Exit.isFailure(encoded)) {
              return Effect.fail(
                channelError("EncodeFailed", `Couldn't encode a ${operation} call: ${issueOf(encoded)}`)
              )
            }

            const id = nextCallId()
            const decodeSuccess = successDecoderOf(definition)
            const decodeFailure = failureDecoderOf(definition)

            const deferred: Deferred.Deferred<
              WorkerSuccess<Ops[K]>,
              WorkerFailure<Ops[K]> | WorkerChannelError
            > = Deferred.makeUnsafe()

            pending.set(id, {
              succeed: (reply) =>
                Exit.map(decodeSuccess(reply), (value) => {
                  Deferred.doneUnsafe(deferred, Exit.succeed(value))
                }),
              fail: (reply) =>
                Exit.map(decodeFailure(reply), (failure) => {
                  Deferred.doneUnsafe(deferred, Exit.fail(failure))
                }),
              abort: (failure) => {
                Deferred.doneUnsafe(deferred, Exit.fail(failure))
              },
            })

            const postFailure = post(CallMessage.make({ id, operation, payload: encoded.value }))

            if (Option.isSome(postFailure)) {
              return Effect.fail(postFailure.value)
            }

            const release = callOptions?.release

            return restore(Deferred.await(deferred)).pipe(
              Effect.onInterrupt(() =>
                Effect.sync(() => {
                  if (!pending.delete(id)) {
                    return
                  }

                  if (release !== undefined) {
                    abandoned.set(id, { release: (reply) => Exit.map(decodeSuccess(reply), release) })
                  }

                  post(CancelMessage.make({ id }))
                })
              )
            )
          })
        )
      )

      return answer.pipe(Effect.withSpan("WorkerChannel.call", { attributes: { channel: name, operation } }))
    }

    const awaitReady: Effect.Effect<void, WorkerChannelError> = Effect.andThen(
      Deferred.await(ready),
      Effect.suspend(() => (terminal === undefined ? Effect.void : Effect.fail(terminal)))
    )

    return {
      name,
      ready: awaitReady,
      call,
      ended: Deferred.await(ended),
    } satisfies WorkerChannel<Ops>
  })

type WorkerEndpointListener = (event: WorkerPortEvent) => void

export interface WorkerEndpointPort {
  readonly postMessage: (message: WorkerWireMessage) => void
  readonly addEventListener: (type: "message", listener: WorkerEndpointListener) => void
  readonly removeEventListener: (type: "message", listener: WorkerEndpointListener) => void
}

export type WorkerHandlers<Ops extends WorkerOperations, R = never> = {
  readonly [K in WorkerOperationName<Ops>]: (
    payload: WorkerPayload<Ops[K]>
  ) => Effect.Effect<WorkerSuccess<Ops[K]>, WorkerFailure<Ops[K]>, R>
}

export interface WorkerEndpointOptions {
  readonly port?: WorkerEndpointPort | undefined
}

const isWorkerEndpointPort = (scope: typeof globalThis): scope is typeof globalThis & WorkerEndpointPort =>
  "postMessage" in scope &&
  Predicate.isFunction(scope.postMessage) &&
  "addEventListener" in scope &&
  Predicate.isFunction(scope.addEventListener) &&
  "removeEventListener" in scope &&
  Predicate.isFunction(scope.removeEventListener)

const dedicatedWorkerPort: Effect.Effect<WorkerEndpointPort> = Effect.suspend(() => {
  const scope = globalThis

  return isWorkerEndpointPort(scope)
    ? Effect.succeed(scope)
    : Effect.die(new TypeError("attachWorkerEndpoint needs a port outside a dedicated worker"))
})

const isServedOperation = <Ops extends WorkerOperations, R>(
  protocol: WorkerProtocol<Ops>,
  handlers: WorkerHandlers<Ops, R>,
  operation: string
): operation is WorkerOperationName<Ops> =>
  Object.hasOwn(protocol.operations, operation) && Object.hasOwn(handlers, operation)

export const attachWorkerEndpoint = <Ops extends WorkerOperations, R = never>(
  protocol: WorkerProtocol<Ops>,
  handlers: WorkerHandlers<Ops, R>,
  options?: WorkerEndpointOptions
): Effect.Effect<void, never, R | Scope.Scope> =>
  Effect.gen(function* serveWorkerEndpoint() {
    const port = options?.port ?? (yield* dedicatedWorkerPort)
    const run = yield* FiberMap.makeRuntime<R, number>()
    const interrupters = new Map<number, () => void>()

    const postReply = (reply: WorkerReply) =>
      Result.try({
        try: () => {
          port.postMessage(encodeWorkerMessage(reply))
        },
        catch: String,
      })

    const postAnswer = (id: number, answer: WorkerReply) => {
      const posted = postReply(answer)

      if (Result.isFailure(posted) && !Predicate.isTagged(answer, "Defect")) {
        postReply(DefectMessage.make({ id, message: posted.failure }))
      }
    }

    const answer = <K extends WorkerOperationName<Ops>>(
      id: number,
      definition: Ops[K],
      exit: Exit.Exit<WorkerSuccess<Ops[K]>, WorkerFailure<Ops[K]>>
    ) => {
      interrupters.delete(id)

      if (Exit.isSuccess(exit)) {
        const value = Schema.encodeExit(definition.success)(exit.value)

        postAnswer(
          id,
          Exit.isSuccess(value)
            ? SuccessMessage.make({ id, value: value.value })
            : DefectMessage.make({ id, message: `Couldn't encode the answer: ${issueOf(value)}` })
        )

        return
      }

      if (Cause.hasInterruptsOnly(exit.cause)) {
        postAnswer(id, CancelledMessage.make({ id }))

        return
      }

      const failure = Cause.findErrorOption(exit.cause)

      if (Option.isNone(failure)) {
        postAnswer(id, DefectMessage.make({ id, message: Cause.pretty(exit.cause) }))

        return
      }

      const encodedFailure = Schema.encodeUnknownExit(definition.error ?? Schema.Never)(failure.value)

      postAnswer(
        id,
        Exit.isSuccess(encodedFailure)
          ? FailureMessage.make({ id, error: encodedFailure.value })
          : DefectMessage.make({ id, message: `Couldn't encode the failure: ${issueOf(encodedFailure)}` })
      )
    }

    const serve = <K extends WorkerOperationName<Ops>>(request: CallRequest, operation: K, definition: Ops[K]) => {
      const payload = Schema.decodeUnknownExit(definition.payload)(request.payload)

      if (Exit.isFailure(payload)) {
        postAnswer(
          request.id,
          DefectMessage.make({ id: request.id, message: `Couldn't decode the payload: ${issueOf(payload)}` })
        )

        return
      }

      const handler = handlers[operation]

      const fiber = run(
        request.id,
        Effect.suspend(() => handler(payload.value))
      )

      interrupters.set(request.id, () => {
        fiber.interruptUnsafe()
      })

      fiber.addObserver((exit) => {
        answer(request.id, definition, exit)
      })
    }

    const accept = (request: CallRequest) => {
      const { operation } = request

      if (isServedOperation(protocol, handlers, operation)) {
        const definition = definitionOf(protocol, operation)

        if (definition !== undefined) {
          serve(request, operation, definition)

          return
        }
      }

      postAnswer(request.id, DefectMessage.make({ id: request.id, message: `No operation ${request.operation}` }))
    }

    const onMessage = (event: WorkerPortEvent) => {
      Option.match(decodePageMessage(event.data), {
        onNone: () => {
          postReply(ProtocolErrorMessage.make({ message: "a message outside the protocol" }))
        },
        onSome: (request) => {
          Match.valueTags(request, {
            Cancel: ({ id }) => {
              interrupters.get(id)?.()
            },
            Call: accept,
          })
        },
      })
    }

    yield* Effect.acquireRelease(
      Effect.sync(() => {
        port.addEventListener("message", onMessage)
      }),
      () =>
        Effect.sync(() => {
          port.removeEventListener("message", onMessage)
        })
    )

    postReply(ReadyMessage.make({}))
  })
