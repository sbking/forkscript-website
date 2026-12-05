import { assert, describe, it } from "@effect/vitest"
/**
 * The page's end and the worker's end of the ForkDeck VM over the shared `WorkerChannel`, joined by a fake worker
 * that passes structured clones on the microtask queue, as a browser would. The worker's end runs the real inline VM.
 */
import {
  attachWorkerEndpoint,
  makeWorkerChannel,
  type WorkerEndpointPort,
} from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect, Fiber } from "effect"

import type { InitialState } from "#domain/Turn"

import { DeckProtocol } from "../src/services/DeckProtocol.ts"
import { DeckVm } from "../src/services/DeckVm.ts"
import { makeInlineDeckVm } from "../src/services/InlineDeckVm.ts"
import { makeWorkerDeckVm } from "../src/services/WorkerDeckVm.ts"
import { uidOf } from "./fixtures.ts"

const event = (type: string, fields: Record<string, unknown> = {}): Event => Object.assign(new Event(type), fields)

/**
 * A Worker the test drives: the page's posts reach `scope` (the worker's global) as clones, and back. Like a real
 * worker's port, it holds what the worker posts until the page listens, so either end may start first.
 */
class FakeWorker extends EventTarget {
  readonly inside = new EventTarget()
  terminated = false
  private listening = false
  private readonly early: Array<unknown> = []
  readonly scope: WorkerEndpointPort = {
    postMessage: (message) => {
      const data = structuredClone(message)
      if (!this.listening) return void this.early.push(data)
      queueMicrotask(() => this.dispatchEvent(event("message", { data })))
    },
    addEventListener: (type, listener) => this.inside.addEventListener(type, listener as (event: Event) => void),
    removeEventListener: (type, listener) => this.inside.removeEventListener(type, listener as (event: Event) => void),
  }
  override addEventListener(...args: Parameters<EventTarget["addEventListener"]>) {
    super.addEventListener(...args)
    if (args[0] !== "message" || this.listening) return
    this.listening = true
    for (const data of this.early.splice(0)) queueMicrotask(() => this.dispatchEvent(event("message", { data })))
  }
  postMessage(message: unknown) {
    const data = structuredClone(message)
    queueMicrotask(() => this.inside.dispatchEvent(event("message", { data })))
  }
  terminate() {
    this.terminated = true
  }
  crash(message: string) {
    this.dispatchEvent(event("error", { message }))
  }
}

/** The worker's side: the real inline VM served on the fake worker's global, as `deck.worker.ts` serves it. */
const serve = (fake: FakeWorker) =>
  Effect.gen(function* () {
    const vm = yield* makeInlineDeckVm
    yield* attachWorkerEndpoint(
      DeckProtocol,
      {
        Initial: ({ mode, objective, puzzleId }) => vm.initial(puzzleId, mode, objective),
        Open: ({ puzzleId }) => vm.openSession(puzzleId),
        Step: ({ choice, from, sessionId }) => vm.step(sessionId, from, choice),
        Solve: ({ mode, nodeId, objective, sessionId }) => vm.solve(sessionId, nodeId, mode, objective),
        Close: ({ sessionId }) => Effect.as(vm.closeSession(sessionId), null),
      },
      { port: fake.scope }
    )
  })

describe("DeckVm over the WorkerChannel", () => {
  it.live("answers every operation with the real VM, decoded on both ends", () =>
    Effect.gen(function* () {
      const fake = new FakeWorker()
      const channel = yield* makeWorkerChannel(DeckProtocol, () => fake, { name: "forkdeck-vm" })
      yield* serve(fake)
      yield* channel.ready
      const initial: InitialState = yield* channel.call("Initial", {
        puzzleId: "brass-warden",
        mode: "optimal",
        objective: "exact-lethal",
      })
      assert.strictEqual(initial.root.enemy.name, "The Brass Warden")
      assert.strictEqual(initial.report.mode, "optimal")
      const { root, sessionId } = yield* channel.call("Open", { puzzleId: "brass-warden" })
      const node = yield* channel.call("Step", { sessionId, from: root.id, choice: uidOf(root.view, "hex") })
      assert.strictEqual(node.view.enemy.vulnerable, 2)
      const report = yield* channel.call("Solve", {
        sessionId,
        nodeId: node.id,
        mode: "optimal",
        objective: "exact-lethal",
      })
      assert.strictEqual(report.mode === "optimal" && report.lines[0]!.outcome.enemyHp, 0)
      assert.isNull(yield* channel.call("Close", { sessionId }))
      const gone = yield* Effect.flip(channel.call("Step", { sessionId, from: root.id, choice: "end" }))
      assert.strictEqual(gone._tag, "DeckVmError")
    }).pipe(Effect.scoped)
  )

  it.live("a cancelled solve stops in the worker and the session keeps serving", () =>
    Effect.gen(function* () {
      const fake = new FakeWorker()
      const channel = yield* makeWorkerChannel(DeckProtocol, () => fake, { name: "forkdeck-vm" })
      yield* serve(fake)
      const { root, sessionId } = yield* channel.call("Open", { puzzleId: "mirror-oracle" })
      const solving = yield* Effect.forkChild(
        channel.call("Solve", { sessionId, nodeId: root.id, mode: "expectimax", objective: "exact-lethal" })
      )
      yield* Effect.yieldNow
      yield* Fiber.interrupt(solving)
      const next = yield* channel.call("Step", { sessionId, from: root.id, choice: uidOf(root.view, "twin-slash") })
      assert.strictEqual(next.view.enemy.hp, 12)
    }).pipe(Effect.scoped)
  )

  it.live("a crashed worker ends the channel: waiting and later calls fail with the same terminal error", () =>
    Effect.gen(function* () {
      const fake = new FakeWorker()
      const channel = yield* makeWorkerChannel(DeckProtocol, () => fake, { name: "forkdeck-vm" })
      yield* serve(fake)
      yield* channel.ready
      fake.crash("boom")
      const error = yield* Effect.flip(channel.call("Open", { puzzleId: "brass-warden" }))
      assert.strictEqual(error._tag, "WorkerChannelError")
      assert.strictEqual(error._tag === "WorkerChannelError" && error.reason, "WorkerCrashed")
      assert.isTrue(fake.terminated)
    }).pipe(Effect.scoped)
  )

  it.live("makeWorkerDeckVm maps channel failures to DeckVmError and serves the DeckVm shape", () =>
    Effect.gen(function* () {
      const fake = new FakeWorker()
      yield* serve(fake)
      const vm = yield* makeWorkerDeckVm(() => fake)
      const { root, sessionId } = yield* vm.openSession("gilded-sentinel")
      const node = yield* vm.step(sessionId, root.id, uidOf(root.view, "scales"))
      assert.strictEqual(node.view.enemy.artifact, 0)
      fake.crash("gone")
      const error = yield* Effect.flip(vm.solve(sessionId, node.id, "optimal", "exact-lethal"))
      assert.strictEqual(error._tag, "DeckVmError")
      assert.isTrue(fake.terminated)
    }).pipe(Effect.scoped)
  )

  it.live("the worker Layer falls back to the inline VM when the worker can't start", () =>
    Effect.gen(function* () {
      const vm = yield* DeckVm
      const { report } = yield* vm.initial("brass-warden", "optimal", "exact-lethal")
      assert.strictEqual(report.mode, "optimal")
    }).pipe(
      Effect.provide(
        DeckVm.layerWorker(() => {
          throw new Error("Workers are disabled here")
        })
      )
    )
  )
})
