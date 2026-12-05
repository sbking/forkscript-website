import { assert, describe, it } from "@effect/vitest"
import { ExchangeReplySpan } from "@forkscript-website/forkscript-runtime"
import {
  attachWorkerEndpoint,
  makeWorkerChannel,
  type WorkerEndpointPort,
} from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Deferred, Effect, Exit, Fiber, Tracer } from "effect"
import { afterEach, vi } from "vitest"

import { StoryNodeId } from "#domain/GlassLedger"

import { makeInlineStoryVmWithStripper } from "../src/services/InlineStoryVm.ts"
import { StoryVm } from "../src/services/StoryVm.ts"
import { StoryVmProtocol } from "../src/services/StoryVmProtocol.ts"
import { makeWorkerStoryVm } from "../src/services/WorkerStoryVm.ts"

const Corridor = [
  "function glassLedger(story: Story): string {",
  "  let steps = 0",
  "  while (steps < 12) {",
  '    story.ask("corridor", ["Left", "Right"], { steps })',
  "    steps += 1",
  "  }",
  '  return "The Far Door"',
  "}",
].join("\n")

const event = (type: string, fields: Record<string, unknown> = {}): Event => Object.assign(new Event(type), fields)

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
    addEventListener: (type, listener) => this.inside.addEventListener(type, listener),
    removeEventListener: (type, listener) => this.inside.removeEventListener(type, listener),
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

const serve = (fake: FakeWorker) =>
  Effect.gen(function* () {
    const vm = yield* makeInlineStoryVmWithStripper
    yield* attachWorkerEndpoint(
      StoryVmProtocol,
      {
        OpenStory: ({ source, story, token }) => vm.openStory(story, source, token),
        PeekStory: ({ story, token }) => vm.peekStory(story, token),
        ChooseStory: ({ choice, from, sessionId }) => vm.chooseStory(sessionId, from, choice),
        PathStory: ({ choices, from, sessionId }) => vm.pathStory(sessionId, from, choices),
        SealStory: ({ node, sessionId }) => vm.sealStory(sessionId, node),
        ProveStory: ({ source, story, ...options }) => vm.proveStory(story, source, options),
        CloseSession: ({ sessionId }) => Effect.as(vm.closeSession(sessionId), null),
      },
      { port: fake.scope }
    )
  })

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("StoryVm over the WorkerChannel", () => {
  it.live(
    "answers every operation for both stories with the real VM, decoded on both ends, typed failures included",
    () =>
      Effect.gen(function* () {
        const fake = new FakeWorker()
        const channel = yield* makeWorkerChannel(StoryVmProtocol, () => fake, { name: "forkstory-vm" })
        yield* serve(fake)
        yield* channel.ready

        const glass = yield* channel.call("OpenStory", { story: "glass-ledger", source: null, token: null })
        const glassNodes = yield* channel.call("PathStory", {
          sessionId: glass.sessionId,
          from: StoryNodeId.make(0),
          choices: [1, 1],
        })
        assert.deepStrictEqual(glassNodes[glassNodes.length - 1]!.view, {
          kind: "ending",
          ending: "The Shattered Vault",
        })
        assert.isNull(yield* channel.call("CloseSession", { sessionId: glass.sessionId }))

        const room = yield* channel.call("OpenStory", { story: "room-4b", source: null, token: null })
        const roomNodes = yield* channel.call("PathStory", {
          sessionId: room.sessionId,
          from: StoryNodeId.make(0),
          choices: [2, 2],
        })
        assert.deepStrictEqual(roomNodes[roomNodes.length - 1]!.view, { kind: "ending", ending: "Pulled Off the Case" })

        const broken = yield* Effect.flip(
          channel.call("ProveStory", { story: "glass-ledger", source: "function glassLedger(story {" })
        )
        assert.strictEqual(broken._tag, "ScriptCompileError")
      }).pipe(Effect.scoped)
  )

  it.live("a cancelled proof stops inside the worker's VM, its session closes, and the worker keeps serving", () =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>()
      const finished = yield* Deferred.make<Exit.Exit<unknown, unknown>>()
      const replies: Array<Exit.Exit<unknown, unknown>> = []
      const base = yield* Effect.tracer
      const watching = Tracer.make({
        span(options) {
          const span = base.span(options)
          if (options.name !== ExchangeReplySpan && options.name !== "StoryVm.proveStory") return span
          if (options.name === ExchangeReplySpan) Deferred.doneUnsafe(entered, Exit.void)
          const end = span.end
          span.end = (endTime, exit) => {
            if (options.name === ExchangeReplySpan) replies.push(exit)
            else Deferred.doneUnsafe(finished, Exit.succeed(exit))
            end.call(span, endTime, exit)
          }
          return span
        },
        context: base.context,
      })
      const fake = new FakeWorker()
      const channel = yield* makeWorkerChannel(StoryVmProtocol, () => fake, { name: "forkstory-vm" })
      yield* serve(fake).pipe(Effect.withTracer(watching))
      const { sessionId } = yield* channel.call("OpenStory", { story: "glass-ledger", source: null, token: null })
      const proving = yield* Effect.forkChild(channel.call("ProveStory", { story: "glass-ledger", source: Corridor }))
      yield* Deferred.await(entered)
      yield* Fiber.interrupt(proving)
      assert.isTrue(Exit.hasInterrupts(yield* Fiber.await(proving)))
      const proof = yield* Deferred.await(finished)
      assert.isTrue(Exit.isFailure(proof) && Exit.hasInterrupts(proof))
      assert.strictEqual(replies.length, 1)
      assert.isTrue(Exit.hasInterrupts(replies[0]!))
      const node = yield* channel.call("ChooseStory", { sessionId, from: StoryNodeId.make(0), choice: 0 })
      assert.strictEqual(node.view.kind === "passage" && node.view.passage, "counting")
      const again = yield* channel.call("ProveStory", { story: "glass-ledger", source: null })
      assert.strictEqual(Object.keys(again.endings).length, 7)
      assert.isFalse(again.cancelled)
    }).pipe(Effect.scoped)
  )

  it.live("makeWorkerStoryVm recovers cleanly when a worker crashes mid-call or while idle", () =>
    Effect.gen(function* () {
      vi.stubGlobal("Worker", FakeWorker)
      const fakes = [new FakeWorker(), new FakeWorker(), new FakeWorker()]
      for (const fake of fakes) yield* serve(fake)
      let spawned = 0
      const vm = yield* makeWorkerStoryVm(() => fakes[spawned++]!)
      assert.strictEqual(spawned, 1)

      const fractional = yield* vm.proveStory("glass-ledger", Corridor, { maxStates: 1.5 })
      assert.deepStrictEqual([fractional.explored, fractional.truncated], [1, true])

      const story = yield* vm.openStory("glass-ledger", null, null)
      const choosing = yield* Effect.forkChild(vm.chooseStory(story.sessionId, StoryNodeId.make(0), 0))
      yield* Effect.yieldNow
      fakes[0]!.crash("boom")
      const lost = yield* Effect.flip(Fiber.join(choosing))
      assert.strictEqual(lost._tag, "SessionNotFoundError")
      assert.isTrue(fakes[0]!.terminated)

      const fresh = yield* vm.openStory("room-4b", null, null)
      assert.strictEqual(spawned, 2)
      assert.notStrictEqual(fresh.sessionId, story.sessionId)
      const next = yield* vm.chooseStory(fresh.sessionId, StoryNodeId.make(0), 1)
      assert.strictEqual(next.view.kind === "passage" && next.view.passage, "hallway")

      // Idle crash recovers on next call
      fakes[1]!.crash("idle boom")
      assert.isTrue(fakes[1]!.terminated)
      const third = yield* vm.openStory("glass-ledger", null, null)
      assert.strictEqual(spawned, 3)
      const node = yield* vm.chooseStory(third.sessionId, StoryNodeId.make(0), 0)
      assert.strictEqual(node.view.kind === "passage" && node.view.passage, "counting")
    }).pipe(Effect.scoped)
  )

  it.live("falls back to the inline VM when the worker can't start", () =>
    Effect.gen(function* () {
      const vm = yield* StoryVm
      const view = yield* vm.peekStory("glass-ledger", null)
      assert.strictEqual(view.kind === "passage" && view.passage, "clearinghouse")
      const roomView = yield* vm.peekStory("room-4b", null)
      assert.strictEqual(roomView.kind === "passage" && roomView.passage, "opening")
    }).pipe(
      Effect.provide(
        StoryVm.layerWorker(() => {
          throw new Error("no worker here")
        })
      )
    )
  )
})
