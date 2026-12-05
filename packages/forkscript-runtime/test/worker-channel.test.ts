import { assert, describe, it } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, Predicate, Schema, Scope } from "effect"

import {
  attachWorkerEndpoint,
  isTerminalWorkerChannelError,
  makeWorkerChannel,
  makeWorkerProtocol,
} from "../src/worker-channel.ts"
import type {
  PageWireMessage,
  WorkerChannelError,
  WorkerChannelErrorReason,
  WorkerEndpointPort,
  WorkerHandlers,
  WorkerPort,
  WorkerPortEvent,
  WorkerWireMessage,
} from "../src/worker-channel.ts"
import { failureOf } from "./failure-of.ts"

class SessionError extends Schema.TaggedError<SessionError, { readonly brand: unique symbol }>()("SessionError", {
  message: Schema.String,
}) {}

const Session = Schema.Struct({ sessionId: Schema.Int })

const Protocol = makeWorkerProtocol({
  Echo: { payload: Schema.Struct({ text: Schema.NonEmptyString }), success: Schema.String },
  Fail: { payload: Schema.Null, success: Schema.Null, error: SessionError },
  Die: { payload: Schema.Null, success: Schema.Null },
  Hang: { payload: Schema.Null, success: Schema.Null },
  Open: { payload: Schema.Struct({ name: Schema.String }), success: Session },
  Close: { payload: Session, success: Schema.Null },
})

type Ops = typeof Protocol.operations

const CallRequest = Schema.TaggedStruct("Call", { id: Schema.Int, operation: Schema.String, payload: Schema.Unknown })

const CancelRequest = Schema.TaggedStruct("Cancel", { id: Schema.Int })

const ReadyReply = Schema.TaggedStruct("Ready", {})

const SuccessReply = Schema.TaggedStruct("Success", { id: Schema.Int, value: Schema.Unknown })

const CancelledReply = Schema.TaggedStruct("Cancelled", { id: Schema.Int })

interface ForeignMessage {
  readonly hello: string
}

type UnreadableCall = Omit<typeof CancelRequest.Type, "id"> & { readonly id: string }

type WireData = ForeignMessage | PageWireMessage | UnreadableCall | WorkerWireMessage

interface EventFields {
  readonly data?: WireData
  readonly message?: string
}

const event = (type: string, fields: EventFields = {}): Event => Object.assign(new Event(type), fields)

interface FakeWorker extends WorkerPort {
  readonly posted: PageWireMessage[]
  readonly answered: WorkerWireMessage[]
  readonly held: WorkerWireMessage[]
  readonly inside: EventTarget
  readonly outside: EventTarget
  readonly scope: WorkerEndpointPort
  readonly send: (data: WireData) => void
  readonly flush: () => void
  readonly crash: (message: string) => void
  terminated: boolean
  throwOnPost: boolean
  hold: boolean
}

const makeFakeWorker = (): FakeWorker => {
  const inside = new EventTarget()
  const outside = new EventTarget()

  const send = (data: WireData) => {
    outside.dispatchEvent(event("message", { data }))
  }

  const fake: FakeWorker = {
    posted: [],
    answered: [],
    held: [],
    inside,
    outside,
    terminated: false,
    throwOnPost: false,
    hold: false,
    scope: {
      postMessage: (message) => {
        const data = structuredClone(message)
        fake.answered.push(data)

        if (fake.hold) {
          fake.held.push(data)

          return
        }

        queueMicrotask(() => {
          send(data)
        })
      },
      addEventListener: (type, listener) => {
        inside.addEventListener(type, listener)
      },
      removeEventListener: (type, listener) => {
        inside.removeEventListener(type, listener)
      },
    },
    postMessage: (message) => {
      if (fake.throwOnPost) {
        throw new Error("DataCloneError: could not be cloned")
      }

      const data = structuredClone(message)
      fake.posted.push(data)

      queueMicrotask(() => {
        inside.dispatchEvent(event("message", { data }))
      })
    },
    terminate: () => {
      fake.terminated = true
    },
    addEventListener: (type, listener) => {
      outside.addEventListener(type, listener)
    },
    removeEventListener: (type, listener) => {
      outside.removeEventListener(type, listener)
    },
    send,
    flush: () => {
      fake.hold = false

      for (const data of fake.held.splice(0)) {
        send(data)
      }
    },
    crash: (message) => {
      outside.dispatchEvent(event("error", { message }))
    },
  }

  return fake
}

const firstPostedId = (fake: FakeWorker): number => {
  const [first] = fake.posted

  assert.isDefined(first, "nothing was posted")

  return first.id
}

const until = (done: () => boolean) =>
  Effect.gen(function* waitUntil() {
    for (let turn = 0; turn < 1000 && !done(); turn += 1) {
      yield* Effect.yieldNow
    }

    assert.isTrue(done(), "the condition never held")
  })

const handlers = (overrides: Partial<WorkerHandlers<Ops>> = {}): WorkerHandlers<Ops> => ({
  Echo: ({ text }) => Effect.succeed(`${text}!`),
  Fail: () => Effect.fail(new SessionError({ message: "no such session" })),
  Die: () => Effect.die(new Error("boom")),
  Hang: () => Effect.never,
  Open: () => Effect.succeed({ sessionId: 1 }),
  Close: () => Effect.succeed(null),
  ...overrides,
})

const connected = (overrides: Partial<WorkerHandlers<Ops>> = {}) =>
  Effect.gen(function* connectFakeWorker() {
    const fake = makeFakeWorker()
    const channel = yield* makeWorkerChannel(Protocol, () => fake, { name: "test" })

    yield* attachWorkerEndpoint(Protocol, handlers(overrides), { port: fake.scope })
    yield* channel.ready

    return { fake, channel }
  })

const expectChannelError = (
  error: SessionError | WorkerChannelError,
  reason: WorkerChannelErrorReason
): WorkerChannelError => {
  if (!Predicate.isTagged(error, "WorkerChannelError")) {
    assert.fail(`expected a WorkerChannelError, got ${error._tag}`)
  }

  assert.strictEqual(error.reason, reason)

  return error
}

describe("WorkerChannel", () => {
  it.effect("round-trips values, typed failures and defects, and goes on after a defect", () =>
    Effect.gen(function* roundTrips() {
      const { channel } = yield* connected()

      assert.strictEqual(yield* channel.call("Echo", { text: "hi" }), "hi!")

      const failure = yield* failureOf(channel.call("Fail", null))

      assert.instanceOf(failure, SessionError)
      assert.strictEqual(failure.message, "no such session")

      const defect = expectChannelError(yield* failureOf(channel.call("Die", null)), "Defect")

      assert.isFalse(isTerminalWorkerChannelError(defect))
      assert.match(defect.message, /boom/u)
      assert.strictEqual(yield* channel.call("Echo", { text: "still here" }), "still here!")
    })
  )

  it.effect("holds calls until the worker is ready", () =>
    Effect.gen(function* holdsCallsUntilReady() {
      const fake = makeFakeWorker()
      const channel = yield* makeWorkerChannel(Protocol, () => fake)
      const call = yield* Effect.forkChild(channel.call("Echo", { text: "early" }))

      yield* Effect.yieldNow

      assert.lengthOf(fake.posted, 0)

      yield* attachWorkerEndpoint(Protocol, handlers(), { port: fake.scope })

      assert.strictEqual(yield* Fiber.join(call), "early!")
    })
  )

  it.effect("a crash fails the call in flight, every later call, readiness and `ended`, with one error", () =>
    Effect.gen(function* crashFailsEverything() {
      const { channel, fake } = yield* connected()
      const inFlight = yield* Effect.forkChild(channel.call("Hang", null))

      yield* until(() => fake.posted.length === 1)
      fake.crash("boom")

      const failure = expectChannelError(yield* failureOf(Fiber.join(inFlight)), "WorkerCrashed")

      assert.strictEqual(failure.message, "The test worker failed: boom")
      assert.isTrue(isTerminalWorkerChannelError(failure))
      assert.strictEqual(yield* failureOf(channel.call("Echo", { text: "later" })), failure)
      assert.strictEqual(yield* failureOf(channel.ready), failure)
      assert.strictEqual(yield* failureOf(channel.ended), failure)
      assert.lengthOf(fake.posted, 1)
      assert.isTrue(fake.terminated)
    })
  )

  it.effect("a crash before the worker is ready fails readiness and the calls waiting on it", () =>
    Effect.gen(function* crashBeforeReady() {
      const fake = makeFakeWorker()
      const channel = yield* makeWorkerChannel(Protocol, () => fake)
      const waiting = yield* Effect.forkChild(channel.call("Echo", { text: "never sent" }))

      yield* Effect.yieldNow
      fake.crash("")

      const failure = expectChannelError(yield* failureOf(Fiber.join(waiting)), "WorkerCrashed")

      assert.strictEqual(failure.message, "The worker worker failed: error")
      assert.strictEqual(yield* failureOf(channel.ready), failure)
      assert.lengthOf(fake.posted, 0)
    })
  )

  it.effect("a message the page can't read ends the channel", () =>
    Effect.gen(function* unreadableMessage() {
      const { channel, fake } = yield* connected()
      const inFlight = yield* Effect.forkChild(channel.call("Hang", null))

      yield* until(() => fake.posted.length === 1)
      fake.outside.dispatchEvent(event("messageerror"))

      const failure = expectChannelError(yield* failureOf(Fiber.join(inFlight)), "MessageError")

      assert.strictEqual(yield* failureOf(channel.call("Echo", { text: "later" })), failure)
    })
  )

  it.effect("a reply outside the protocol ends the channel", () =>
    Effect.gen(function* foreignReply() {
      const { channel, fake } = yield* connected()
      const inFlight = yield* Effect.forkChild(channel.call("Hang", null))

      yield* until(() => fake.posted.length === 1)
      fake.send({ hello: "world" })

      const failure = expectChannelError(yield* failureOf(Fiber.join(inFlight)), "MalformedReply")

      assert.strictEqual(failure.message, "The test worker answered outside its protocol")
      assert.strictEqual(yield* failureOf(channel.call("Echo", { text: "later" })), failure)
      assert.isTrue(fake.terminated)
    })
  )

  it.effect("a value its operation's Schema rejects ends the channel", () =>
    Effect.gen(function* rejectedValue() {
      const fake = makeFakeWorker()
      const channel = yield* makeWorkerChannel(Protocol, () => fake)

      fake.send(ReadyReply.make({}))

      const call = yield* Effect.forkChild(channel.call("Echo", { text: "hi" }))

      yield* until(() => fake.posted.length === 1)
      fake.send(SuccessReply.make({ id: firstPostedId(fake), value: 42 }))

      const failure = expectChannelError(yield* failureOf(Fiber.join(call)), "MalformedReply")

      assert.match(failure.message, /^The worker worker answered outside its protocol: /u)
      assert.strictEqual(yield* failureOf(channel.call("Echo", { text: "later" })), failure)
    })
  )

  it.effect("a call the worker can't read fails the channel instead of hanging", () =>
    Effect.gen(function* unreadableCall() {
      const { channel, fake } = yield* connected()
      const inFlight = yield* Effect.forkChild(channel.call("Hang", null))

      yield* until(() => fake.posted.length === 1)

      const unreadable: UnreadableCall = { ...CancelRequest.make({ id: 1 }), id: "not a number" }

      fake.inside.dispatchEvent(event("message", { data: unreadable }))

      const failure = expectChannelError(yield* failureOf(Fiber.join(inFlight)), "MalformedReply")

      assert.match(failure.message, /couldn't read a call/u)
    })
  )

  it.effect("a post that throws ends the channel", () =>
    Effect.gen(function* throwingPost() {
      const { channel, fake } = yield* connected()

      fake.throwOnPost = true

      const failure = expectChannelError(yield* failureOf(channel.call("Echo", { text: "hi" })), "PostFailed")

      assert.match(failure.message, /^Couldn't post to the test worker: .*could not be cloned/u)
      fake.throwOnPost = false
      assert.strictEqual(yield* failureOf(channel.call("Echo", { text: "later" })), failure)
      assert.lengthOf(fake.posted, 0)
      assert.isTrue(fake.terminated)
    })
  )

  it.effect("a payload its Schema can't encode fails only that call", () =>
    Effect.gen(function* unencodablePayload() {
      const { channel, fake } = yield* connected()
      const failure = yield* failureOf(channel.call("Echo", { text: "" }))

      expectChannelError(failure, "EncodeFailed")
      assert.lengthOf(fake.posted, 0)
      assert.strictEqual(yield* channel.call("Echo", { text: "ok" }), "ok!")
    })
  )

  it.effect("closing the Scope fails the call in flight and every later call, and terminates the worker", () =>
    Effect.gen(function* closingScope() {
      const fake = makeFakeWorker()
      const scope = yield* Scope.make()
      const channel = yield* makeWorkerChannel(Protocol, () => fake, { name: "test" }).pipe(Scope.provide(scope))

      yield* attachWorkerEndpoint(Protocol, handlers(), { port: fake.scope })

      const inFlight = yield* Effect.forkChild(channel.call("Hang", null))

      yield* until(() => fake.posted.length === 1)
      yield* Scope.close(scope, Exit.void)

      const failure = expectChannelError(yield* failureOf(Fiber.join(inFlight)), "Closed")

      assert.strictEqual(yield* failureOf(channel.call("Echo", { text: "later" })), failure)
      assert.isTrue(fake.terminated)
      fake.send(SuccessReply.make({ id: 1, value: null }))
    })
  )

  it.effect("fails to start with SpawnFailed when the worker can't be constructed", () =>
    Effect.gen(function* spawnFailure() {
      const failure = yield* failureOf(
        makeWorkerChannel(Protocol, () => {
          throw new Error("Workers are forbidden")
        })
      )

      expectChannelError(failure, "SpawnFailed")
      assert.match(failure.message, /Workers are forbidden/u)
    })
  )

  it.effect("a listener that fails to attach removes the earlier ones and terminates the worker at once", () =>
    Effect.gen(function* listenerFailure() {
      const attached = new Set<string>()
      let terminations = 0

      const port: WorkerPort = {
        postMessage: () => {},
        terminate: () => {
          terminations += 1
        },
        addEventListener: (type) => {
          if (attached.size === 1) {
            throw new Error("listeners are forbidden")
          }

          attached.add(type)
        },
        removeEventListener: (type) => {
          attached.delete(type)
        },
      }

      const scope = yield* Scope.make()

      const failure = yield* failureOf(
        makeWorkerChannel(Protocol, () => port, { name: "test" }).pipe(Scope.provide(scope))
      )

      expectChannelError(failure, "SpawnFailed")
      assert.match(failure.message, /listeners are forbidden/u)
      assert.strictEqual(attached.size, 0)
      assert.strictEqual(terminations, 1)

      yield* Scope.close(scope, Exit.void)

      assert.strictEqual(attached.size, 0)
      assert.strictEqual(terminations, 1)
    })
  )

  it.effect("interrupting a call cancels it in the worker, which interrupts its fiber and says so", () =>
    Effect.gen(function* interruptingCall() {
      const started = yield* Deferred.make<null>()
      const interrupted = yield* Deferred.make<null>()

      const { channel, fake } = yield* connected({
        Hang: () =>
          Deferred.succeed(started, null).pipe(
            Effect.andThen(Effect.never),
            Effect.onInterrupt(() => Deferred.succeed(interrupted, null))
          ),
      })

      const call = yield* Effect.forkChild(channel.call("Hang", null))

      yield* Deferred.await(started)
      yield* Fiber.interrupt(call)
      yield* Deferred.await(interrupted)

      const id = firstPostedId(fake)

      assert.deepStrictEqual(fake.posted[1], CancelRequest.make({ id }))

      yield* until(() => fake.answered.some((message) => Predicate.isTagged(message, "Cancelled")))

      assert.deepStrictEqual(fake.answered.at(-1), CancelledReply.make({ id }))
      assert.strictEqual(yield* channel.call("Echo", { text: "next" }), "next!")
    })
  )

  it.effect("a success that arrives after its call was cancelled sends the call's release", () =>
    Effect.gen(function* lateSuccessRelease() {
      const closed: number[] = []

      const { channel, fake } = yield* connected({
        Close: ({ sessionId }) =>
          Effect.sync(() => {
            closed.push(sessionId)
          }).pipe(Effect.as(null)),
      })

      fake.hold = true

      const open = yield* Effect.forkChild(
        channel.call(
          "Open",
          { name: "level 1" },
          {
            release: ({ sessionId }) => ({ operation: "Close", payload: { sessionId } }),
          }
        )
      )

      yield* until(() => fake.held.length === 1)
      yield* Fiber.interrupt(open)

      assert.isTrue(Predicate.isTagged(fake.posted.at(-1), "Cancel"))

      fake.flush()

      yield* until(() => closed.length === 1)

      assert.deepStrictEqual(closed, [1])
      assert.deepStrictEqual(
        fake.posted.at(-1),
        CallRequest.make({ id: firstPostedId(fake) + 1, operation: "Close", payload: { sessionId: 1 } })
      )
    })
  )

  it.effect("a late success to a cancelled call without a release is dropped", () =>
    Effect.gen(function* lateSuccessDropped() {
      const { channel, fake } = yield* connected()

      fake.hold = true

      const open = yield* Effect.forkChild(channel.call("Open", { name: "level 1" }))

      yield* until(() => fake.held.length === 1)
      yield* Fiber.interrupt(open)
      fake.flush()

      yield* until(() => fake.answered.length === 2)

      assert.deepStrictEqual(
        fake.posted.map((message) => message._tag),
        ["Call", "Cancel"]
      )
      assert.strictEqual(yield* channel.call("Echo", { text: "next" }), "next!")
    })
  )

  it.effect("closing the endpoint's Scope answers its calls in flight as cancelled", () =>
    Effect.gen(function* closingEndpoint() {
      const fake = makeFakeWorker()
      const channel = yield* makeWorkerChannel(Protocol, () => fake)
      const endpoint = yield* Scope.make()

      yield* attachWorkerEndpoint(Protocol, handlers(), { port: fake.scope }).pipe(Scope.provide(endpoint))

      const call = yield* Effect.forkChild(channel.call("Hang", null))

      yield* until(() => fake.posted.length === 1)
      yield* Effect.yieldNow
      yield* Scope.close(endpoint, Exit.void)

      const failure = expectChannelError(yield* failureOf(Fiber.join(call)), "Cancelled")

      assert.isFalse(isTerminalWorkerChannelError(failure))
    })
  )

  it.effect("the endpoint reads its port structurally", () =>
    Effect.gen(function* structuralPort() {
      const seen: string[] = []

      const port: WorkerEndpointPort = {
        postMessage: (message) => {
          seen.push(message._tag)
        },
        addEventListener: (_type, listener: (event: WorkerPortEvent) => void) => {
          listener({
            type: "message",
            data: CallRequest.make({ id: 1, operation: "Echo", payload: { text: "a" } }),
          })
        },
        removeEventListener: () => {},
      }

      yield* attachWorkerEndpoint(Protocol, handlers(), { port })
      yield* until(() => seen.length === 2)

      assert.sameMembers(seen, ["Success", "Ready"])
    })
  )
})
