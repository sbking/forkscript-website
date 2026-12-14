import { Cause, Deferred, Duration, Effect, Exit, Fiber, Option, Queue, Scope, Semaphore } from "effect"

import type { VmError } from "./errors.ts"
// oxlint-disable-next-line anti-slop-effect/no-service-constructor-imports -- makeGuestRuntime is a synchronous adapter over the ForkScript VM with no Effect requirements of its own; the session's Scope owns the run it starts.
import { Host, makeGuestRuntime } from "./guest-runtime.ts"
import type { GuestBindings, Json } from "./guest-runtime.ts"
import { GuestSessionEndedError } from "./guest-session-ended-error.ts"

export interface GuestSessionOptions<Command extends Json> {
  readonly program: string
  readonly typescript?: boolean | undefined
  readonly openTimeout?: Duration.Input | undefined
  readonly exchangeTimeout?: Duration.Input | undefined
  readonly cancelDrainTimeout?: Duration.Input | undefined
  readonly bindings?: GuestBindings | undefined
  readonly continuationKey?: string | Uint8Array | undefined
  readonly timeout?: Duration.Input | undefined
  readonly maxOutputBytes?: number | undefined
  readonly closeCommand: Command
  readonly closeGrace?: Duration.Input | undefined
}

export interface GuestExchange<Command extends Json> {
  readonly exchange: (command: Command) => Effect.Effect<unknown, GuestSessionEndedError>
  readonly exchangeCancellable: (command: Command) => Effect.Effect<unknown, GuestSessionEndedError>
}

export interface GuestSession<Command extends Json> extends GuestExchange<Command> {
  readonly greeting: unknown
  readonly transaction: <A, E, R>(
    f: (exchange: GuestExchange<Command>) => Effect.Effect<A, E, R>
  ) => Effect.Effect<A, E, R>
  readonly result: Effect.Effect<unknown, VmError | GuestSessionEndedError>
  readonly isEnded: Effect.Effect<boolean>
  readonly close: Effect.Effect<void>
}

const DEFAULT_CLOSE_GRACE = Duration.seconds(2)

export const ExchangeReplySpan = "GuestSession.exchangeCancellable.reply"

const failureMessage = (cause: Cause.Cause<VmError>): string =>
  Option.match(Cause.findErrorOption(cause), {
    onNone: () => Cause.pretty(cause),
    onSome: (error) => error.message,
  })

const closedError = () => new GuestSessionEndedError({ reason: "closed", message: "The guest session was closed" })

const endedErrorOf = (exit: Exit.Exit<unknown, VmError>, closing: boolean): GuestSessionEndedError => {
  if (Exit.isSuccess(exit)) {
    return closing
      ? closedError()
      : new GuestSessionEndedError({ reason: "returned", message: "The guest program returned" })
  }

  if (Cause.hasInterruptsOnly(exit.cause)) {
    return closedError()
  }

  return new GuestSessionEndedError({
    reason: "failed",
    cause: exit.cause,
    message: `The guest program stopped: ${failureMessage(exit.cause)}`,
  })
}

const startSession = Effect.fnUntraced(function* startSession<Command extends Json>(
  scope: Scope.Closeable,
  options: GuestSessionOptions<Command>
) {
  const requests = yield* Queue.unbounded<Command>()
  const replies = yield* Queue.unbounded<unknown, GuestSessionEndedError>()
  const done = yield* Deferred.make<unknown, VmError | GuestSessionEndedError>()
  const permit = yield* Semaphore.make(1)
  const state = { cancelRequested: false, closing: false, greeted: false }
  let terminal: GuestSessionEndedError | undefined

  const runtime = makeGuestRuntime({
    typescript: options.typescript,
    continuationKey: options.continuationKey,
    timeout: options.timeout,
    maxOutputBytes: options.maxOutputBytes,
    globals: () => ({
      exchange: Host.fn(
        ([reply]: readonly unknown[]) => Queue.offer(replies, reply).pipe(Effect.andThen(Queue.take(requests))),
        { type: "async" }
      ),
      cancelled: Host.fn(() => state.cancelRequested),
    }),
  })

  const endSessionWhenDriverExits = (exit: Exit.Exit<unknown, VmError>): void => {
    const ended = terminal ?? endedErrorOf(exit, state.closing)

    const settled: Exit.Exit<unknown, VmError | GuestSessionEndedError> =
      terminal !== undefined || (Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)) ? Exit.fail(ended) : exit

    terminal = ended
    Deferred.doneUnsafe(done, settled)

    Queue.failCauseUnsafe(replies, Cause.fail(ended))
    Queue.shutdownUnsafe(requests)
  }

  const driver = yield* Effect.forkIn(runtime.execute(options.program, { bindings: options.bindings }), scope)
  driver.addObserver(endSessionWhenDriverExits)
  yield* Scope.addFinalizer(
    scope,
    Effect.gen(function* askGreetedProgramToReturn() {
      if (!state.greeted || terminal !== undefined) {
        return
      }

      state.closing = true
      state.cancelRequested = true
      yield* Queue.offer(requests, options.closeCommand)
      yield* Deferred.await(done).pipe(Effect.exit, Effect.timeoutOption(options.closeGrace ?? DEFAULT_CLOSE_GRACE))
    })
  )

  const waitFor = (
    reply: Effect.Effect<unknown, GuestSessionEndedError>,
    stage: NonNullable<GuestSessionEndedError["stage"]>,
    timeout: Duration.Input | undefined
  ) =>
    timeout === undefined
      ? reply
      : reply.pipe(
          Effect.timeout(timeout),
          Effect.catchTag("TimeoutError", (cause) =>
            Effect.uninterruptible(
              Effect.gen(function* stopUnresponsiveGuest() {
                terminal ??= new GuestSessionEndedError({
                  reason: "failed",
                  stage,
                  cause,
                  message: `Guest session ${stage} timed out`,
                })
                yield* Scope.close(scope, Exit.fail(terminal))

                return yield* terminal
              })
            )
          )
        )

  const greeting = yield* waitFor(Queue.take(replies), "open", options.openTimeout)
  state.greeted = true

  const send = (command: Command) =>
    Effect.suspend(() => {
      if (terminal !== undefined) {
        return Effect.fail(terminal)
      }

      if (state.closing) {
        return Effect.fail(closedError())
      }

      state.cancelRequested = false

      return Queue.offer(requests, command)
    })

  const exchange = (command: Command) =>
    Effect.uninterruptible(
      send(command).pipe(Effect.andThen(waitFor(Queue.take(replies), "exchange", options.exchangeTimeout)))
    )

  const exchangeCancellable = (command: Command) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* awaitCancellableReply() {
        yield* send(command)
        const reader = yield* Effect.forkChild(Queue.take(replies))
        const reply = Fiber.join(reader)

        return yield* restore(
          waitFor(reply, "exchange", options.exchangeTimeout).pipe(Effect.withSpan(ExchangeReplySpan))
        ).pipe(
          Effect.onInterrupt(() => {
            state.cancelRequested = true

            return Effect.ignore(waitFor(reply, "cancelDrain", options.cancelDrainTimeout ?? DEFAULT_CLOSE_GRACE))
          })
        )
      })
    )

  const unlocked: GuestExchange<Command> = { exchange, exchangeCancellable }

  return {
    greeting,
    exchange: (command) => permit.withPermits(1)(exchange(command)),
    exchangeCancellable: (command) => permit.withPermits(1)(exchangeCancellable(command)),
    transaction: (f) => permit.withPermits(1)(Effect.suspend(() => f(unlocked))),
    result: Deferred.await(done),
    isEnded: Deferred.isDone(done),
    close: Scope.close(scope, Exit.void),
  } satisfies GuestSession<Command>
})

export const makeGuestSession = <Command extends Json>(
  options: GuestSessionOptions<Command>
): Effect.Effect<GuestSession<Command>, GuestSessionEndedError, Scope.Scope> =>
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* openSessionScope() {
      const scope = yield* Scope.fork(yield* Effect.scope)

      return yield* restore(startSession(scope, options)).pipe(
        Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause)))
      )
    })
  )
