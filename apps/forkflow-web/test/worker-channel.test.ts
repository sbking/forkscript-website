import { assert, describe, it } from "@effect/vitest"
import { attachWorkerEndpoint, makeWorkerChannel } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import type { WorkerEndpointPort, WorkerPort } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Context, Effect, Fiber, Layer, Logger, Option, Predicate } from "effect"

import { FlowProtocol } from "../src/services/flow-protocol.ts"
import { FlowVm } from "../src/services/flow-vm.ts"
import { layerWorker, makeWorkerFlowVm } from "../src/services/worker-flow-vm.ts"
import { frameOf } from "./fixtures.ts"

type WorkerMessage = Parameters<WorkerPort["postMessage"]>[0] | Parameters<WorkerEndpointPort["postMessage"]>[0]

const sendMessage = (target: EventTarget, data: WorkerMessage) => {
  queueMicrotask(() => {
    target.dispatchEvent(new MessageEvent("message", { data }))
  })
}

class FakeWorker extends EventTarget {
  readonly inside = new EventTarget()
  terminated = false
  private listening = false
  private readonly early: WorkerMessage[] = []
  readonly scope: WorkerEndpointPort = {
    postMessage: (message) => {
      const data = structuredClone(message)

      if (!this.listening) {
        this.early.push(data)

        return
      }

      sendMessage(this, data)
    },
    addEventListener: (type, listener) => {
      this.inside.addEventListener(type, listener)
    },
    removeEventListener: (type, listener) => {
      this.inside.removeEventListener(type, listener)
    },
  }
  override addEventListener(...args: Parameters<EventTarget["addEventListener"]>) {
    super.addEventListener(...args)

    if (args[0] !== "message" || this.listening) {
      return
    }

    this.listening = true

    for (const data of this.early.splice(0)) {
      sendMessage(this, data)
    }
  }
  readonly postMessage: WorkerPort["postMessage"] = (message) => {
    sendMessage(this.inside, structuredClone(message))
  }
  terminate() {
    this.terminated = true
  }
  crash(message: string) {
    this.dispatchEvent(Object.assign(new Event("error"), { message }))
  }
}

const serve = (fake: FakeWorker) =>
  Effect.gen(function* runServe() {
    const vm = Context.get(yield* Layer.build(FlowVm.layerInline), FlowVm)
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
    Effect.gen(function* scenario() {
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

      assert.strictEqual(walked[0]?.[0]?.id, joint.id, "a walk reuses the node a choice already made")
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
    Effect.gen(function* scenario() {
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
    Effect.gen(function* scenario() {
      const fake = new FakeWorker()
      const channel = yield* makeWorkerChannel(FlowProtocol, () => fake, { name: "forkflow-vm" })
      yield* serve(fake)
      yield* channel.ready
      fake.crash("boom")
      const error = yield* Effect.flip(channel.call("Open", { workflowId: "tax-return", token: null }))
      assert.strictEqual(error._tag, "WorkerChannelError")
      assert.strictEqual(Predicate.isTagged(error, "WorkerChannelError") ? error.reason : undefined, "WorkerCrashed")
      assert.isTrue(fake.terminated)
    }).pipe(Effect.scoped)
  )

  it.live("makeWorkerFlowVm maps channel failures to the VM's errors and serves the FlowVm shape", () =>
    Effect.gen(function* scenario() {
      const fake = new FakeWorker()
      yield* serve(fake)
      const vm = yield* makeWorkerFlowVm(() => fake)
      const { root, sessionId } = yield* vm.openSession("spend-approval", Option.none())
      const node = yield* vm.step(sessionId, root.id, "pilot")
      assert.strictEqual(frameOf(node).locals.amount, 8500)
      fake.crash("gone")
      const error = yield* Effect.flip(vm.step(sessionId, node.id, "approve"))
      assert.strictEqual(error._tag, "FlowVmError")
      assert.isTrue(fake.terminated)
    }).pipe(Effect.scoped)
  )

  it.live("the worker Layer reports startup failure and falls back to the inline VM", () =>
    Effect.gen(function* scenario() {
      const warnings: string[] = []

      const logger = Logger.make(({ logLevel, message }) => {
        if (logLevel === "Warn") {
          warnings.push(String(message))
        }
      })

      const unavailable = layerWorker(() => {
        throw new Error("Workers are disabled here")
      })

      const initial = yield* FlowVm.pipe(
        Effect.flatMap((vm) => vm.initial("tax-return", false, Option.none())),
        Effect.provide(unavailable.pipe(Layer.provide(Logger.layer([logger]))))
      )

      assert.strictEqual(frameOf(initial.root).askId, "filing-status")
      assert.lengthOf(warnings, 1)
      assert.include(warnings[0] ?? "", "running the VM inline")
    })
  )
})
