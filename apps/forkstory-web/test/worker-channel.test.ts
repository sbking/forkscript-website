import { assert, describe, it } from "@effect/vitest"
import { ExchangeReplySpan } from "@forkscript-website/forkscript-runtime"
import { attachWorkerEndpoint, makeWorkerChannel } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import type { WorkerEndpointPort, WorkerPort } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Deferred, Effect, Exit, Fiber, Logger, Tracer } from "effect"

import { StoryNodeIdSchema } from "#domain/story-types"

import { makeInlineStoryVmWithStripper } from "../src/services/inline-story-vm.ts"
import { StoryVmProtocol } from "../src/services/story-vm-protocol.ts"
import { StoryVm } from "../src/services/story-vm.ts"
import { makeWorkerStoryVm, workerLayer } from "../src/services/worker-story-vm.ts"
import { present } from "./fixtures.ts"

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

const event = (type: string, fields: { readonly data?: unknown; readonly message?: string } = {}): Event =>
  Object.assign(new Event(type), fields)

class FakeWorker extends EventTarget implements WorkerPort {
  readonly inside = new EventTarget()
  terminated = false
  private listening = false
  private readonly early: unknown[] = []
  readonly scope: WorkerEndpointPort = {
    postMessage: (message) => {
      const data = structuredClone(message)

      if (!this.listening) {
        this.early.push(data)

        return
      }

      queueMicrotask(() => {
        this.dispatchEvent(event("message", { data }))
      })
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
      queueMicrotask(() => {
        this.dispatchEvent(event("message", { data }))
      })
    }
  }
  postMessage(message: Parameters<WorkerPort["postMessage"]>[0]) {
    const data = structuredClone(message)
    queueMicrotask(() => {
      this.inside.dispatchEvent(event("message", { data }))
    })
  }
  terminate() {
    this.terminated = true
  }
  crash(message: string) {
    this.dispatchEvent(event("error", { message }))
  }
}

const serve = (fake: FakeWorker) =>
  Effect.gen(function* workerChannelStep1() {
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

describe("StoryVm over the WorkerChannel", () => {
  it.live(
    "answers every operation for both stories with the real VM, decoded on both ends, typed failures included",
    () =>
      Effect.gen(function* workerChannelStep2() {
        const fake = new FakeWorker()
        const channel = yield* makeWorkerChannel(StoryVmProtocol, () => fake, { name: "forkstory-vm" })
        yield* serve(fake)
        yield* channel.ready

        const glass = yield* channel.call("OpenStory", { story: "glass-ledger", source: null, token: null })

        const glassNodes = yield* channel.call("PathStory", {
          sessionId: glass.sessionId,
          from: StoryNodeIdSchema.make(0),
          choices: [1, 1],
        })

        assert.deepStrictEqual(present(glassNodes.at(-1)).view, {
          kind: "ending",
          ending: "The Shattered Vault",
        })
        assert.isNull(yield* channel.call("CloseSession", { sessionId: glass.sessionId }))

        const room = yield* channel.call("OpenStory", { story: "room-4b", source: null, token: null })

        const roomNodes = yield* channel.call("PathStory", {
          sessionId: room.sessionId,
          from: StoryNodeIdSchema.make(0),
          choices: [2, 2],
        })

        assert.deepStrictEqual(present(roomNodes.at(-1)).view, {
          kind: "ending",
          ending: "Pulled Off the Case",
        })

        const broken = yield* Effect.flip(
          channel.call("ProveStory", { story: "glass-ledger", source: "function glassLedger(story {" })
        )

        assert.strictEqual(broken._tag, "ScriptCompileError")
      }).pipe(Effect.scoped)
  )

  it.live("a cancelled proof stops inside the worker's VM, its session closes, and the worker keeps serving", () =>
    Effect.gen(function* workerChannelStep3() {
      const entered = yield* Deferred.make<true>()
      const finished = yield* Deferred.make<Exit.Exit<unknown, unknown>>()
      const replies: Exit.Exit<unknown, unknown>[] = []
      const base = yield* Effect.tracer

      const watching = Tracer.make({
        span(options) {
          const span = base.span(options)

          if (options.name !== ExchangeReplySpan && options.name !== "StoryVm.proveStory") {
            return span
          }

          if (options.name === ExchangeReplySpan) {
            Deferred.doneUnsafe(entered, Exit.succeed(true))
          }

          const end = span.end.bind(span)
          span.end = (endTime, exit) => {
            if (options.name === ExchangeReplySpan) {
              replies.push(exit)
            } else {
              Deferred.doneUnsafe(finished, Exit.succeed(exit))
            }

            end(endTime, exit)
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
      assert.isTrue(Exit.hasInterrupts(present(replies[0])))
      const node = yield* channel.call("ChooseStory", { sessionId, from: StoryNodeIdSchema.make(0), choice: 0 })
      assert.strictEqual(node.view.kind === "passage" && node.view.passage, "counting")
      const again = yield* channel.call("ProveStory", { story: "glass-ledger", source: null })
      assert.strictEqual(Object.keys(again.endings).length, 7)
      assert.isFalse(again.cancelled)
    }).pipe(Effect.scoped)
  )

  it.live("makeWorkerStoryVm recovers cleanly when a worker crashes mid-call or while idle", () =>
    Effect.gen(function* workerChannelStep4() {
      const fakes = [new FakeWorker(), new FakeWorker(), new FakeWorker()]

      for (const fake of fakes) {
        yield* serve(fake)
      }

      let spawned = 0

      const vm = yield* makeWorkerStoryVm(() => {
        spawned += 1

        return present(fakes[spawned - 1])
      })

      assert.strictEqual(spawned, 1)

      const fractional = yield* vm.proveStory("glass-ledger", Corridor, { maxStates: 1.5 })
      assert.deepStrictEqual([fractional.explored, fractional.truncated], [1, true])

      const story = yield* vm.openStory("glass-ledger", null, null)
      const choosing = yield* Effect.forkChild(vm.chooseStory(story.sessionId, StoryNodeIdSchema.make(0), 0))
      yield* Effect.yieldNow
      present(fakes[0]).crash("boom")
      const lost = yield* Effect.flip(Fiber.join(choosing))
      assert.strictEqual(lost._tag, "SessionNotFoundError")
      assert.isTrue(present(fakes[0]).terminated)

      const fresh = yield* vm.openStory("room-4b", null, null)
      assert.strictEqual(spawned, 2)
      assert.notStrictEqual(fresh.sessionId, story.sessionId)
      const next = yield* vm.chooseStory(fresh.sessionId, StoryNodeIdSchema.make(0), 1)
      assert.strictEqual(next.view.kind === "passage" && next.view.passage, "hallway")

      present(fakes[1]).crash("idle boom")
      assert.isTrue(present(fakes[1]).terminated)
      const third = yield* vm.openStory("glass-ledger", null, null)
      assert.strictEqual(spawned, 3)
      const node = yield* vm.chooseStory(third.sessionId, StoryNodeIdSchema.make(0), 0)
      assert.strictEqual(node.view.kind === "passage" && node.view.passage, "counting")
    }).pipe(Effect.scoped)
  )

  it.live("falls back to the inline VM when the worker can't start", () => {
    const warnings: string[] = []

    const log = Logger.make(({ logLevel, message }) => {
      if (logLevel === "Warn") {
        warnings.push(String(message))
      }
    })

    return Effect.gen(function* useInlineFallback() {
      const vm = yield* StoryVm
      const { view } = yield* vm.peekStory("glass-ledger", null)
      assert.strictEqual(view.kind === "passage" && view.passage, "clearinghouse")
      const { view: roomView } = yield* vm.peekStory("room-4b", null)
      assert.strictEqual(roomView.kind === "passage" && roomView.passage, "opening")
      assert.lengthOf(warnings, 1)
      assert.include(present(warnings[0]), "Running the VM inline.")
    }).pipe(
      Effect.provide([
        workerLayer(() => {
          throw new Error("no worker here")
        }),
        Logger.layer([log]),
      ])
    )
  })
})
