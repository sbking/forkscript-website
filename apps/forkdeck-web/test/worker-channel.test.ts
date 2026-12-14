import { assert, describe, it } from "@effect/vitest"
import { Effect, Exit, Fiber, Predicate, Scope } from "effect"

import { attachDeck } from "#services/deck-endpoint"
import { DeckVm } from "#services/deck-vm"
import { workerSession } from "#services/worker-deck-vm"

import { uidOf } from "./fixtures.ts"

const openChannel = Effect.gen(function* openChannel() {
  const { port1, port2 } = new MessageChannel()
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      port1.close()
      port2.close()
    })
  )
  yield* attachDeck(port2)
  port2.start()
  port1.start()

  return yield* workerSession(() =>
    Object.assign(port1, {
      terminate: () => {
        port1.close()
      },
    })
  )
})

describe("DeckVm over MessageChannel", () => {
  it.live("decodes a real guest session, a step, a solve, and the closed session failure", () =>
    Effect.gen(function* roundTrip() {
      const vm = yield* openChannel
      const initial = yield* vm.initial("brass-warden", "optimal", "exact-lethal")
      assert.strictEqual(initial.root.enemy.name, "The Brass Warden")
      assert.strictEqual(initial.report.mode, "optimal")
      const { root, sessionId } = yield* vm.openSession("brass-warden")
      const node = yield* vm.step(sessionId, root.id, uidOf(root.view, "hex"))
      assert.strictEqual(node.view.enemy.vulnerable, 2)
      const report = yield* vm.solve(sessionId, node.id, "optimal", "exact-lethal")
      assert.strictEqual(report.openings[0]?.enemyHp, 0)
      yield* vm.closeSession(sessionId)
      const gone = yield* Effect.flip(vm.step(sessionId, root.id, "end"))
      assert.isTrue(Predicate.isTagged(gone, "DeckVmError"))
      assert.include(gone.message, sessionId)
      assert.isDefined(gone.cause)
    }).pipe(Effect.scoped, Effect.provide(DeckVm.layerInline))
  )
  it.live("interrupts one solve while keeping the same session available for play", () =>
    Effect.gen(function* interruptSolve() {
      const vm = yield* openChannel
      const { root, sessionId } = yield* vm.openSession("mirror-oracle")
      const fiber = yield* Effect.forkChild(vm.solve(sessionId, root.id, "expectimax", "exact-lethal"))
      yield* Effect.yieldNow
      yield* Fiber.interrupt(fiber)
      const node = yield* vm.step(sessionId, root.id, uidOf(root.view, "twin-slash"))
      assert.strictEqual(node.view.enemy.hp, 12)
      yield* vm.closeSession(sessionId)
    }).pipe(Effect.scoped, Effect.provide(DeckVm.layerInline))
  )
  it.live("retains the original channel failure after the endpoint scope closes", () =>
    Effect.gen(function* closedChannel() {
      const scope = yield* Scope.make()
      const vm = yield* openChannel.pipe(Scope.provide(scope))
      yield* Scope.close(scope, Exit.void)
      const failure = yield* Effect.flip(vm.openSession("brass-warden"))
      assert.isTrue(Predicate.isTagged(failure, "DeckVmError"))
      assert.isTrue(Predicate.isTagged(failure.cause, "WorkerChannelError"))
    }).pipe(Effect.provide(DeckVm.layerInline))
  )
})
