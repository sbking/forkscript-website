import { assert, describe, it } from "@effect/vitest"
/**
 * The page's end and the worker's end of the ForkFlow VM over the shared `WorkerChannel`, joined by a fake worker that
 * passes structured clones on the microtask queue, as a browser would. The worker's end runs the real inline VM.
 */
import {
  attachWorkerEndpoint,
  makeWorkerChannel,
  type WorkerEndpointPort,
} from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect, Fiber, Option } from "effect"

import { FlowProtocol } from "../src/services/FlowProtocol.ts"
import { FlowVm } from "../src/services/FlowVm.ts"
import { makeInlineFlowVm } from "../src/services/InlineFlowVm.ts"
import { makeWorkerFlowVm } from "../src/services/WorkerFlowVm.ts"
import { frameOf } from "./fixtures.ts"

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

/** The worker's side: the real inline VM served on the fake worker's global, as `flow.worker.ts` serves it. */
const serve = (fake: FakeWorker) =>
  Effect.gen(function* () {
    const vm = yield* makeInlineFlowVm
    yield* attachWorkerEndpoint(
      FlowProtocol,
      {
        Initial: ({ audit, token, workflowId }) => vm.initial(workflowId, audit, Option.fromNullishOr(token)),
        Open: ({ token, workflowId }) => vm.openSession(workflowId, Option.fromNullishOr(token)),
        Wake: ({ hint, token }) => vm.wake(token, Option.fromNullishOr(hint)),
        Step: ({ choice, from, sessionId }) => vm.step(sessionId, from, choice),
        Walk: ({ from, paths, sessionId }) => vm.walk(sessionId, from, paths),
        Seal: ({ nodeId, sessionId }) => vm.seal(sessionId, nodeId),
        Audit: ({ nodeId, sessionId }) => vm.audit(sessionId, nodeId),
        Close: ({ sessionId }) => Effect.as(vm.closeSession(sessionId), null),
      },
      { port: fake.scope }
    )
  })

describe("FlowVm over the WorkerChannel", () => {
  it.live("answers every operation with the real VM, decoded on both ends", () =>
    Effect.gen(function* () {
      const fake = new FakeWorker()
      const channel = yield* makeWorkerChannel(FlowProtocol, () => fake, { name: "forkflow-vm" })
      yield* serve(fake)
      yield* channel.ready
      const initial = yield* channel.call("Initial", { workflowId: "spend-approval", audit: true, token: null })
      assert.strictEqual(frameOf(initial.root).askId, "scope")
      assert.strictEqual(initial.audit?.stats.reachablePaths, 30)
      const { root, sessionId } = yield* channel.call("Open", { workflowId: "tax-return", token: null })
      const joint = yield* channel.call("Step", { sessionId, from: root.id, choice: "joint" })
      assert.strictEqual(frameOf(joint).askId, "deduction")
      const walked = yield* channel.call("Walk", {
        sessionId,
        from: root.id,
        paths: [["joint", "standard"], ["separate"]],
      })
      assert.strictEqual(walked[0]![0]!.id, joint.id, "a walk reuses the node a choice already made")
      assert.strictEqual(walked.length, 2)
      const token = yield* channel.call("Seal", { sessionId, nodeId: joint.id })
      const woken = yield* channel.call("Wake", { token, hint: null })
      assert.deepStrictEqual(woken.root.view, joint.view)
      const audit = yield* channel.call("Audit", { sessionId, nodeId: joint.id })
      assert.isTrue(audit.invariants.every((invariant) => invariant.violations === 0))
      assert.isNull(yield* channel.call("Close", { sessionId }))
      const gone = yield* Effect.flip(channel.call("Step", { sessionId, from: root.id, choice: "joint" }))
      assert.strictEqual(gone._tag, "FlowVmError")
    }).pipe(Effect.scoped)
  )

  it.live("a cancelled audit stops in the worker and the session keeps serving", () =>
    Effect.gen(function* () {
      const fake = new FakeWorker()
      const channel = yield* makeWorkerChannel(FlowProtocol, () => fake, { name: "forkflow-vm" })
      yield* serve(fake)
      const { root, sessionId } = yield* channel.call("Open", { workflowId: "dunning-recovery", token: null })
      const auditing = yield* Effect.forkChild(channel.call("Audit", { sessionId, nodeId: root.id }))
      yield* Effect.yieldNow
      yield* Fiber.interrupt(auditing)
      const next = yield* channel.call("Step", { sessionId, from: root.id, choice: "grace" })
      assert.strictEqual(frameOf(next).askId, "gateway")
    }).pipe(Effect.scoped)
  )

  it.live("a crashed worker ends the channel: waiting and later calls fail with the same terminal error", () =>
    Effect.gen(function* () {
      const fake = new FakeWorker()
      const channel = yield* makeWorkerChannel(FlowProtocol, () => fake, { name: "forkflow-vm" })
      yield* serve(fake)
      yield* channel.ready
      fake.crash("boom")
      const error = yield* Effect.flip(channel.call("Open", { workflowId: "tax-return", token: null }))
      assert.strictEqual(error._tag, "WorkerChannelError")
      assert.strictEqual(error._tag === "WorkerChannelError" && error.reason, "WorkerCrashed")
      assert.isTrue(fake.terminated)
    }).pipe(Effect.scoped)
  )

  it.live("makeWorkerFlowVm maps channel failures to the VM's errors and serves the FlowVm shape", () =>
    Effect.gen(function* () {
      const fake = new FakeWorker()
      yield* serve(fake)
      const vm = yield* makeWorkerFlowVm(() => fake)
      const { root, sessionId } = yield* vm.openSession("spend-approval", Option.none())
      const node = yield* vm.step(sessionId, root.id, "pilot")
      assert.strictEqual(frameOf(node).locals["amount"], 8500)
      fake.crash("gone")
      const error = yield* Effect.flip(vm.step(sessionId, node.id, "approve"))
      assert.strictEqual(error._tag, "FlowVmError")
      assert.isTrue(fake.terminated)
    }).pipe(Effect.scoped)
  )

  it.live("the worker Layer falls back to the inline VM when the worker can't start", () =>
    Effect.gen(function* () {
      const vm = yield* FlowVm
      const { root } = yield* vm.initial("tax-return", false, Option.none())
      assert.strictEqual(frameOf(root).askId, "filing-status")
    }).pipe(
      Effect.provide(
        FlowVm.layerWorker(() => {
          throw new Error("Workers are disabled here")
        })
      )
    )
  )
})
