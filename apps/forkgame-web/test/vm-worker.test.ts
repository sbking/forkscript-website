import { assert, describe, it } from "@effect/vitest"
import { makeWorkerChannel } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import type {
  PageWireMessage,
  WorkerPort,
  WorkerWireMessage,
} from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Data, Effect, Exit, Fiber, Option, Predicate, Queue, Schema, Scope } from "effect"

import { OpenedSessionSchema } from "#domain/game-state"
import { BuiltinLevels } from "#domain/level"
import { ForkGameVm } from "#services/fork-game-vm"
import { GameProtocol } from "#services/vm-worker-protocol"
import { connectGame, serveGame } from "#services/worker-game-vm"

const [level] = BuiltinLevels

const request = Data.taggedEnum<PageWireMessage>()

const reply = Data.taggedEnum<WorkerWireMessage>()

const ports = Effect.gen(function* openPorts() {
  const { port1: page, port2: peer } = yield* Effect.acquireRelease(
    Effect.sync(() => new MessageChannel()),
    ({ port1, port2 }) =>
      Effect.sync(() => {
        port1.close()
        port2.close()
      })
  )

  const messages = yield* Queue.unbounded<PageWireMessage>()
  peer.addEventListener("message", (event: MessageEvent<PageWireMessage>) => {
    Queue.offerUnsafe(messages, event.data)
  })
  peer.start()

  const spawn = (): WorkerPort => {
    page.start()

    return {
      postMessage: (message) => {
        page.postMessage(message, [])
      },
      addEventListener: (type, listener) => {
        page.addEventListener(type, listener)
      },
      removeEventListener: (type, listener) => {
        page.removeEventListener(type, listener)
      },
      terminate: () => {
        page.close()
      },
    }
  }

  return { page, peer, spawn, receive: Queue.take(messages) }
})

const channelWithPeek = Effect.gen(function* openChannel() {
  const transport = yield* ports
  const channel = yield* makeWorkerChannel(GameProtocol, transport.spawn)
  transport.peer.postMessage(reply.Ready(), [])
  yield* channel.ready
  const peek = channel.call("Peek", { level, token: null })
  const pending = yield* Effect.forkChild(Effect.flip(peek))
  const call = yield* transport.receive
  assert.deepStrictEqual(call, request.Call({ id: call.id, operation: "Peek", payload: { level, token: null } }))

  return { ...transport, channel, pending, peek, id: call.id }
})

const fallbackPeek = Effect.gen(function* readPreview() {
  const vm = yield* ForkGameVm
  const root = yield* vm.peekSession(level, Option.none())
  assert.strictEqual(root.turn, 0)
  assert.deepStrictEqual(root.board.crates, [16])
})

describe("VM worker connection", () => {
  it.live("carries typed calls through the worker endpoint and wakes a suspended board", () =>
    Effect.gen(function* roundTrip() {
      const { peer, spawn, receive } = yield* ports
      yield* serveGame(yield* ForkGameVm, peer)
      const vm = yield* connectGame(spawn)
      const { sessionId, root } = yield* vm.openSession(level, Option.none())
      const opened = yield* receive
      assert.deepStrictEqual(
        opened,
        request.Call({
          id: opened.id,
          operation: "Open",
          payload: { level, token: null },
        })
      )
      const pushed = yield* vm.step(sessionId, root.id, "S")
      assert.deepStrictEqual(pushed.board.crates, [23])
      assert.deepStrictEqual(yield* vm.jumpTo(sessionId, root.id), root)
      const token = yield* vm.sealSave(sessionId, pushed.id)
      const preview = yield* vm.peekSession(level, Option.some(token))
      const awake = yield* vm.wakeSave(level, token)
      assert.deepStrictEqual(preview.board, pushed.board)
      assert.deepStrictEqual(awake.root.board, pushed.board)
      assert.notStrictEqual(awake.sessionId, sessionId)
      yield* vm.closeSession(sessionId)
      assert.strictEqual((yield* Effect.flip(vm.step(sessionId, root.id, "S")))._tag, "SessionNotFoundError")
      yield* vm.closeSession(awake.sessionId)
    }).pipe(Effect.scoped, Effect.provide(ForkGameVm.layerInline))
  )

  it.live("exposes search and proof through the worker layer", () =>
    Effect.gen(function* search() {
      const { peer, spawn, receive } = yield* ports
      yield* serveGame(yield* ForkGameVm, peer)
      yield* Effect.gen(function* searchWorker() {
        const vm = yield* ForkGameVm
        const { sessionId, root } = yield* vm.openSession(level, Option.none())
        const proof = yield* vm.proveLevel(level, Option.none())
        const report = yield* vm.foresight(sessionId, root.id, Option.none())
        assert.isTrue(proof.solvable)
        assert.deepStrictEqual(report.optimalMoves, proof.optimalMoves)
        yield* vm.closeSession(sessionId)

        for (const operation of ["Open", "Prove", "Foresight", "Close"]) {
          const message = yield* receive
          assert.isTrue(Predicate.isTagged(message, "Call") && message.operation === operation)
        }
      }).pipe(Effect.provide(ForkGameVm.layerWorker(spawn)))
    }).pipe(Effect.scoped, Effect.provide(ForkGameVm.layerInline))
  )

  it.live("fails the current and subsequent calls with the same error on a worker crash", () =>
    Effect.gen(function* crash() {
      const { page, channel, pending, peek } = yield* channelWithPeek
      page.dispatchEvent(new Event("error"))
      const failure = yield* Effect.flip(channel.ended)
      assert.strictEqual(failure.reason, "WorkerCrashed")
      assert.strictEqual(yield* Fiber.join(pending), failure)
      assert.strictEqual(yield* Effect.flip(peek), failure)
    }).pipe(Effect.scoped)
  )

  it.live("rejects replies outside the worker protocol", () =>
    Effect.gen(function* malformedReply() {
      const { peer, channel, pending } = yield* channelWithPeek
      peer.postMessage({ invalid: true }, [])
      const failure = yield* Effect.flip(channel.ended)
      assert.strictEqual(failure.reason, "MalformedReply")
      assert.strictEqual(yield* Fiber.join(pending), failure)
    }).pipe(Effect.scoped)
  )

  it.live("rejects a valid envelope carrying a result of the wrong type", () =>
    Effect.gen(function* wrongResult() {
      const { peer, channel, pending, id } = yield* channelWithPeek
      peer.postMessage(reply.Success({ id, value: "invalid board" }), [])
      const failure = yield* Effect.flip(channel.ended)
      assert.strictEqual(failure.reason, "MalformedReply")
      assert.strictEqual(yield* Fiber.join(pending), failure)
    }).pipe(Effect.scoped)
  )

  it.live("ends the connection on an unreadable message", () =>
    Effect.gen(function* unreadable() {
      const { page, channel, pending } = yield* channelWithPeek
      page.dispatchEvent(new Event("messageerror"))
      const failure = yield* Effect.flip(channel.ended)
      assert.strictEqual(failure.reason, "MessageError")
      assert.strictEqual(yield* Fiber.join(pending), failure)
    }).pipe(Effect.scoped)
  )

  it.live("forwards interruption and ignores a late answer to a cancelled peek", () =>
    Effect.gen(function* cancelPeek() {
      const { pending, peer, id, peek, receive } = yield* channelWithPeek
      yield* Fiber.interrupt(pending)
      assert.deepStrictEqual(yield* receive, request.Cancel({ id }))
      peer.postMessage(reply.Success({ id, value: null }), [])
      const next = yield* Effect.forkChild(peek)
      const later = yield* receive
      assert.notStrictEqual(later.id, id)
      const vm = yield* ForkGameVm
      const preview = yield* vm.peekSession(level, Option.none())
      peer.postMessage(reply.Success({ id: later.id, value: preview }), [])
      assert.deepStrictEqual(yield* Fiber.join(next), preview)
    }).pipe(Effect.scoped, Effect.provide(ForkGameVm.layerInline))
  )

  it.live("closes a session returned after its open was cancelled", () =>
    Effect.gen(function* releaseLateOpen() {
      const { peer, spawn, receive } = yield* ports
      peer.postMessage(reply.Ready(), [])
      const vm = yield* connectGame(spawn)
      const opening = yield* Effect.forkChild(vm.openSession(level, Option.none()))
      const { id } = yield* receive
      yield* Fiber.interrupt(opening)
      assert.deepStrictEqual(yield* receive, request.Cancel({ id }))
      const inline = yield* ForkGameVm
      const session = yield* inline.openSession(level, Option.none())
      const value = yield* Schema.encodeEffect(OpenedSessionSchema)(session)
      peer.postMessage(reply.Success({ id, value }), [])
      const release = yield* receive
      assert.deepStrictEqual(
        release,
        request.Call({
          id: release.id,
          operation: "Close",
          payload: { sessionId: session.sessionId },
        })
      )
      yield* inline.closeSession(session.sessionId)
    }).pipe(Effect.scoped, Effect.provide(ForkGameVm.layerInline))
  )

  it.live("closes the worker channel and releases a waiting call with its scope", () =>
    Effect.gen(function* closeChannel() {
      const scope = yield* Scope.make()
      const { pending, channel } = yield* Scope.provide(scope)(channelWithPeek)
      yield* Scope.close(scope, Exit.void)
      const failure = yield* Effect.flip(channel.ended)
      assert.strictEqual(failure.reason, "Closed")
      assert.strictEqual(yield* Fiber.join(pending), failure)
    })
  )

  it.live("falls back to the inline VM when startup receives a protocol error", () =>
    Effect.gen(function* bootError() {
      const { peer, spawn } = yield* ports
      peer.postMessage(reply.ProtocolError({ message: "startup failed" }), [])
      yield* fallbackPeek.pipe(Effect.provide(ForkGameVm.layerWorker(spawn)))
    }).pipe(Effect.scoped)
  )

  it.live("falls back to the inline VM if the browser blocks worker construction", () =>
    fallbackPeek.pipe(
      Effect.provide(
        ForkGameVm.layerWorker(() => {
          throw new DOMException("Worker unavailable", "SecurityError")
        })
      )
    )
  )
})
