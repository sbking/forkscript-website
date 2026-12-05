/**
 * The page's end of the VM worker, against a scripted fake worker: every way a worker can stop answering ends the
 * connection once, failing whoever waits and whoever calls later, and a worker that fails to start is terminated
 * before the inline VM takes over.
 */
import { assert, describe, it } from "@effect/vitest"
import { Effect, Exit, Fiber, Layer, Option, Schema } from "effect"

import { previewBoard } from "#domain/Board"
import { GameVmError, NodeId, OpenedSession, SessionId } from "#domain/GameState"
import { BuiltinLevels } from "#domain/Level"

import { ForkGameVm } from "../src/services/ForkGameVm.ts"
import { connectVmWorker, decodeEnvelope, encodeReply, VmRequest } from "../src/services/VmWorkerProtocol.ts"
import { makeWorkerGameVm } from "../src/services/WorkerGameVm.ts"

type Envelope = Option.Option.Value<ReturnType<typeof decodeEnvelope>>

/** A Worker the test scripts: it records what the page posts and answers through `reply`, `crash` and friends. */
class FakeWorker extends EventTarget {
  readonly posted: Array<Envelope> = []
  terminated = false
  throwOnPost = false
  readonly answer: (worker: FakeWorker, envelope: Envelope) => void
  constructor(answer: (worker: FakeWorker, envelope: Envelope) => void = () => {}) {
    super()
    this.answer = answer
  }
  postMessage(data: unknown) {
    if (this.throwOnPost) throw new DOMException("could not be cloned", "DataCloneError")
    const envelope = Option.getOrThrow(decodeEnvelope(data))
    this.posted.push(envelope)
    this.answer(this, envelope)
  }
  terminate() {
    this.terminated = true
  }
  reply(id: number, value: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data: encodeReply({ id, ok: true, value }) }))
  }
  replyError(id: number, message: string) {
    this.dispatchEvent(
      new MessageEvent("message", { data: encodeReply({ id, ok: false, error: new GameVmError({ message }) }) })
    )
  }
  send(data: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data }))
  }
  crash(message: string) {
    this.dispatchEvent(Object.assign(new Event("error"), { message }))
  }
}

/** Answers every ping with "ready", asynchronously, as a worker does. */
const pingPong = (worker: FakeWorker, envelope: Envelope) => {
  if (envelope.kind === "call" && envelope.request._tag === "Ping")
    queueMicrotask(() => worker.reply(envelope.id, "ready"))
}

const asWorker = (fake: FakeWorker) => fake as unknown as Worker

/** Lets forked calls run until the fake has seen `count` posts. */
const untilPosted = (fake: FakeWorker, count: number) =>
  Effect.gen(function* () {
    for (let turn = 0; turn < 1_000 && fake.posted.length < count; turn++) yield* Effect.yieldNow
    assert.strictEqual(fake.posted.length, count)
  })

/** Runs `f` with the VM a layer builds, inside that layer's lifetime. */
const withVm = <A, E, R>(layer: Layer.Layer<ForkGameVm>, f: (vm: ForkGameVm["Service"]) => Effect.Effect<A, E, R>) =>
  Effect.provide(
    Effect.gen(function* () {
      return yield* f(yield* ForkGameVm)
    }),
    layer
  )

const Ready = Schema.Literal("ready")

/** A session the worker opened: what an `Open` answers with. */
const openedSession = (id: string): OpenedSession => ({
  sessionId: SessionId.make(id),
  root: {
    id: NodeId.make(0),
    parentId: null,
    move: null,
    turn: 0,
    board: previewBoard(BuiltinLevels[0]!),
    status: "playing",
    reason: null,
    moves: null,
    live: true,
  },
})
const encodeOpened = Schema.encodeSync(OpenedSession)
const peek = VmRequest.Peek({ level: BuiltinLevels[0]!, token: null })

describe("VM worker connection", () => {
  it.effect("decodes each reply with its operation's Schema", () =>
    Effect.gen(function* () {
      const fake = new FakeWorker(pingPong)
      const { call } = yield* connectVmWorker(() => asWorker(fake))
      assert.strictEqual(yield* call(VmRequest.Ping(), Ready), "ready")
      assert.deepStrictEqual(
        fake.posted.map((envelope) => envelope.kind),
        ["call"]
      )
    }).pipe(Effect.scoped)
  )

  it.effect("a crash fails the call in flight, every later call, and `ended`, with the same error", () =>
    Effect.gen(function* () {
      const fake = new FakeWorker()
      const { call, ended } = yield* connectVmWorker(() => asWorker(fake))
      const inFlight = yield* Effect.forkChild(call(peek, Schema.Unknown))
      yield* untilPosted(fake, 1)
      fake.crash("boom")
      const failure = yield* Effect.flip(Fiber.join(inFlight))
      assert.strictEqual(failure._tag, "GameVmError")
      assert.strictEqual(failure.message, "The VM worker failed: boom")
      const later = yield* Effect.flip(call(VmRequest.Ping(), Ready))
      assert.strictEqual(later, failure)
      assert.strictEqual(yield* Effect.flip(ended), failure)
      // The later call never reached the dead worker.
      assert.strictEqual(fake.posted.length, 1)
    }).pipe(Effect.scoped)
  )

  it.effect("a reply outside the protocol, or one its operation can't decode, ends the connection", () =>
    Effect.gen(function* () {
      const garbled = new FakeWorker()
      const first = yield* connectVmWorker(() => asWorker(garbled))
      const waiting = yield* Effect.forkChild(first.call(peek, Schema.Unknown))
      yield* untilPosted(garbled, 1)
      garbled.send({ hello: "world" })
      assert.strictEqual(
        (yield* Effect.flip(Fiber.join(waiting))).message,
        "The VM worker answered outside its protocol"
      )
      assert.strictEqual((yield* Effect.flip(first.call(VmRequest.Ping(), Ready)))._tag, "GameVmError")

      const mistyped = new FakeWorker((worker, envelope) => queueMicrotask(() => worker.reply(envelope.id, 42)))
      const second = yield* connectVmWorker(() => asWorker(mistyped))
      const error = yield* Effect.flip(second.call(VmRequest.Ping(), Ready))
      assert.match(error.message, /^The VM worker answered outside its protocol: /)
      assert.strictEqual(yield* Effect.flip(second.call(VmRequest.Ping(), Ready)), error)
    }).pipe(Effect.scoped)
  )

  it.effect("an unreadable message, or a post that throws, ends the connection", () =>
    Effect.gen(function* () {
      const unreadable = new FakeWorker()
      const first = yield* connectVmWorker(() => asWorker(unreadable))
      unreadable.dispatchEvent(new Event("messageerror"))
      assert.strictEqual(
        (yield* Effect.flip(first.call(VmRequest.Ping(), Ready))).message,
        "The VM worker posted a message the page couldn't read"
      )

      const unpostable = new FakeWorker()
      const second = yield* connectVmWorker(() => asWorker(unpostable))
      unpostable.throwOnPost = true
      const error = yield* Effect.flip(second.call(VmRequest.Ping(), Ready))
      assert.match(error.message, /^Couldn't post to the VM worker: /)
      unpostable.throwOnPost = false
      assert.strictEqual(yield* Effect.flip(second.call(VmRequest.Ping(), Ready)), error)
      assert.strictEqual(unpostable.posted.length, 0)
    }).pipe(Effect.scoped)
  )

  it.effect("interrupting a call cancels it in the worker, and a late reply to it is ignored", () =>
    Effect.gen(function* () {
      const fake = new FakeWorker()
      const { call } = yield* connectVmWorker(() => asWorker(fake))
      const fiber = yield* Effect.forkChild(call(peek, Schema.Unknown))
      yield* untilPosted(fake, 1)
      yield* Fiber.interrupt(fiber)
      assert.deepStrictEqual(
        fake.posted.map((envelope) => envelope.kind),
        ["call", "cancel"]
      )
      fake.reply(1, "too late")
      // The connection is still healthy.
      const next = yield* Effect.forkChild(call(VmRequest.Ping(), Ready))
      yield* untilPosted(fake, 3)
      fake.reply(2, "ready")
      assert.strictEqual(yield* Fiber.join(next), "ready")
    }).pipe(Effect.scoped)
  )

  it.effect("a cancelled open whose answer arrives anyway closes the session it opened", () =>
    Effect.gen(function* () {
      yield* withWorkerGlobal
      const fake = new FakeWorker(pingPong)
      const vm = yield* makeWorkerGameVm(() => asWorker(fake))
      // Picking levels quickly: the open is cancelled just as the worker registers its session.
      const opening = yield* Effect.forkChild(vm.openSession(BuiltinLevels[0]!, Option.none()))
      yield* untilPosted(fake, 2)
      yield* Fiber.interrupt(opening)
      assert.deepStrictEqual(
        fake.posted.map((envelope) => envelope.kind),
        ["call", "call", "cancel"]
      )
      // The worker had already answered: its late success carries the session's id, which the page closes.
      const late = openedSession("s-late")
      fake.reply(2, encodeOpened(late))
      assert.deepStrictEqual(fake.posted[3], {
        kind: "call",
        id: 3,
        request: VmRequest.Close({ sessionId: late.sessionId }),
      })
      // A second answer to the same call releases nothing more, and the close's own answer is dropped.
      fake.reply(2, encodeOpened(late))
      fake.reply(3, null)
      assert.strictEqual(fake.posted.length, 4)

      // An open the worker interrupted in time answers with its cancellation: nothing to close, nothing remembered.
      const cancelled = yield* Effect.forkChild(vm.openSession(BuiltinLevels[0]!, Option.none()))
      yield* untilPosted(fake, 5)
      yield* Fiber.interrupt(cancelled)
      assert.deepStrictEqual(
        fake.posted.slice(4).map((envelope) => envelope.kind),
        ["call", "cancel"]
      )
      fake.replyError(4, "Cancelled by the page")
      fake.reply(4, encodeOpened(openedSession("s-never")))
      assert.strictEqual(fake.posted.length, 6)

      // A call that acquires nothing ignores its late success, as before.
      const peeking = yield* Effect.forkChild(vm.peekSession(BuiltinLevels[0]!, Option.none()))
      yield* untilPosted(fake, 7)
      yield* Fiber.interrupt(peeking)
      fake.reply(5, encodeOpened(openedSession("s-peek")).root)
      assert.deepStrictEqual(
        fake.posted.slice(6).map((envelope) => envelope.kind),
        ["call", "cancel"]
      )
    }).pipe(Effect.scoped)
  )

  it.effect("closing the Scope terminates the worker and fails the calls still waiting", () =>
    Effect.gen(function* () {
      const fake = new FakeWorker()
      const waiting = yield* Effect.scoped(
        Effect.gen(function* () {
          const { call } = yield* connectVmWorker(() => asWorker(fake))
          const fiber = yield* Effect.forkDetach(call(peek, Schema.Unknown))
          yield* untilPosted(fake, 1)
          return fiber
        })
      )
      assert.isTrue(fake.terminated)
      const exit = yield* Fiber.await(waiting)
      assert.isTrue(Exit.isFailure(exit))
    })
  )
})

/** Installs a global `Worker` for the test, as a browser has, and removes it after. */
const withWorkerGlobal = Effect.acquireRelease(
  Effect.sync(() => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, "Worker")
    Object.defineProperty(globalThis, "Worker", { value: FakeWorker, configurable: true, writable: true })
    return previous
  }),
  (previous) =>
    Effect.sync(() => {
      if (previous === undefined) delete (globalThis as { Worker?: unknown }).Worker
      else Object.defineProperty(globalThis, "Worker", previous)
    })
)

describe("ForkGameVm.layerWorker", () => {
  it.live("a worker that crashes while starting is terminated, and the inline VM takes over", () =>
    Effect.gen(function* () {
      yield* withWorkerGlobal
      const fake = new FakeWorker((worker) => queueMicrotask(() => worker.crash("no VM here")))
      yield* withVm(
        ForkGameVm.layerWorker(() => asWorker(fake)),
        (vm) =>
          Effect.gen(function* () {
            assert.isTrue(fake.terminated, "the failed worker was terminated before the fallback started")
            const { root, sessionId } = yield* vm.openSession(BuiltinLevels[0]!, Option.none())
            assert.strictEqual((yield* vm.step(sessionId, root.id, "S")).turn, 1)
            yield* vm.closeSession(sessionId)
          })
      )
    }).pipe(Effect.scoped)
  )

  it.live("a worker that can't be constructed falls back to the inline VM", () =>
    Effect.gen(function* () {
      yield* withWorkerGlobal
      const blocked = ForkGameVm.layerWorker(() => {
        throw new Error("blocked by CSP")
      })
      const peeked = yield* withVm(blocked, (vm) => vm.peekSession(BuiltinLevels[0]!, Option.none()))
      assert.strictEqual(peeked.turn, 0)
    }).pipe(Effect.scoped)
  )

  it.live("a worker that answers its ping is used, and the VM's calls go to it", () =>
    Effect.gen(function* () {
      yield* withWorkerGlobal
      const fake = new FakeWorker(pingPong)
      yield* withVm(
        ForkGameVm.layerWorker(() => asWorker(fake)),
        (vm) =>
          Effect.gen(function* () {
            const closing = yield* Effect.forkChild(vm.closeSession(SessionId.make("s-1")))
            yield* untilPosted(fake, 2)
            assert.deepStrictEqual(fake.posted[1], {
              kind: "call",
              id: 2,
              request: VmRequest.Close({ sessionId: SessionId.make("s-1") }),
            })
            fake.reply(2, null)
            yield* Fiber.join(closing)
          })
      )
      // Leaving the layer terminates its worker.
      assert.isTrue(fake.terminated)
    }).pipe(Effect.scoped)
  )
})
