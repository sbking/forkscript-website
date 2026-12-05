import { assert, describe, it } from "@effect/vitest"
import { Cause, Effect, Exit, Fiber, Option, Scope } from "effect"

import { CheckFailed, defaultSearchOptions } from "#domain/StudioState"

import {
  type CheckerRequest,
  type CheckerResponse,
  decodeRequest,
  encodeResponse,
} from "../src/domain/CheckerProtocol.ts"
import { CheckerClient, makeWorkerChecker } from "../src/services/CheckerClient.ts"
import { makeWorkerChannel, type WorkerPort } from "../src/services/WorkerChannel.ts"

type Listener = (event: Event) => void
type Kind = "message" | "messageerror" | "error"

/** A stand-in for a `Worker`: it records what it was sent, and the test answers for it. */
class FakeWorker implements WorkerPort {
  readonly listeners = new Map<Kind, Set<Listener>>()
  readonly posted: Array<unknown> = []
  terminated = false
  failPost: Error | null = null

  postMessage(message: unknown): void {
    if (this.failPost !== null) throw this.failPost
    this.posted.push(message)
  }
  terminate(): void {
    this.terminated = true
  }
  addEventListener(type: Kind, listener: Listener): void {
    const set = this.listeners.get(type) ?? new Set()
    set.add(listener)
    this.listeners.set(type, set)
  }
  removeEventListener(type: Kind, listener: Listener): void {
    this.listeners.get(type)?.delete(listener)
  }
  listening(): number {
    let count = 0
    for (const set of this.listeners.values()) count += set.size
    return count
  }
  private dispatch(type: Kind, event: Event): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event)
  }
  send(data: unknown): void {
    this.dispatch("message", new MessageEvent("message", { data }))
  }
  reply(response: CheckerResponse): void {
    this.send(encodeResponse(response))
  }
  ready(): void {
    this.reply({ _tag: "Ready" })
  }
  crash(message: string): void {
    const event = new Event("error")
    Object.defineProperty(event, "message", { value: message })
    this.dispatch("error", event)
  }
  undeliverable(): void {
    this.dispatch("messageerror", new Event("messageerror"))
  }
}

/** Every worker a channel spawned, in order. */
const spawner = () => {
  const workers: Array<FakeWorker> = []
  return {
    workers,
    spawn: (): WorkerPort => {
      const worker = new FakeWorker()
      workers.push(worker)
      return worker
    },
  }
}

const request =
  (source: string) =>
  (id: number): CheckerRequest => ({
    _tag: "CheckSource",
    id,
    source,
    options: defaultSearchOptions,
  })

/** The ids of the requests a worker was sent. */
const idsOf = (worker: FakeWorker) =>
  Effect.forEach(worker.posted, (message) => Effect.map(decodeRequest(message), (decoded) => decoded.id))

const failedWith = (id: number, message: string): CheckerResponse => ({
  _tag: "Failed",
  id,
  failure: new CheckFailed({ message, line: null }),
})

/** Lets forked fibers run until they wait. */
const settle = Effect.gen(function* () {
  for (let i = 0; i < 5; i++) yield* Effect.yieldNow
})

/** The message of the error an exit failed with, or `null` when it succeeded. */
const messageOf = (exit: Exit.Exit<unknown, { readonly message: string }>): string | null =>
  Exit.isFailure(exit)
    ? Option.getOrNull(Option.map(Cause.findErrorOption(exit.cause), (error) => error.message))
    : null

describe("WorkerChannel", () => {
  it.effect("spawns once, waits for Ready, and answers each request by its id", () =>
    Effect.gen(function* () {
      const { spawn, workers } = spawner()
      const channel = yield* makeWorkerChannel("check", spawn)
      const warm = yield* Effect.forkChild(channel.warm)
      const first = yield* Effect.forkChild(channel.call(request("a")))
      const second = yield* Effect.forkChild(channel.call(request("b")))
      yield* settle
      assert.strictEqual(workers.length, 1)
      const worker = workers[0]!
      assert.deepStrictEqual(yield* idsOf(worker), [1, 2])
      worker.ready()
      yield* Fiber.join(warm)
      // Answers can come back in any order.
      worker.reply(failedWith(2, "second"))
      worker.reply(failedWith(1, "first"))
      assert.deepStrictEqual(yield* Fiber.join(second), failedWith(2, "second"))
      assert.deepStrictEqual(yield* Fiber.join(first), failedWith(1, "first"))
      assert.isFalse(worker.terminated)
    })
  )

  it.effect("fails the request in flight, readiness and every later request when the worker crashes", () =>
    Effect.gen(function* () {
      const { spawn, workers } = spawner()
      const channel = yield* makeWorkerChannel("check", spawn)
      const inFlight = yield* Effect.forkChild(channel.call(request("a")))
      const warm = yield* Effect.forkChild(channel.warm)
      yield* settle
      const worker = workers[0]!
      worker.crash("out of memory")
      const expected = "The check worker failed: out of memory"
      assert.strictEqual(messageOf(yield* Fiber.await(inFlight)), expected)
      assert.strictEqual(messageOf(yield* Fiber.await(warm)), expected)
      assert.strictEqual(messageOf(yield* Effect.exit(channel.call(request("b")))), expected)
      assert.strictEqual(messageOf(yield* Effect.exit(channel.warm)), expected)
      // The failure is terminal: nothing respawns a worker that will fail the same way.
      assert.strictEqual(workers.length, 1)
      assert.isTrue(worker.terminated)
      assert.strictEqual(worker.listening(), 0)
    })
  )

  it.effect("treats a reply that isn't a response as fatal", () =>
    Effect.gen(function* () {
      const { spawn, workers } = spawner()
      const channel = yield* makeWorkerChannel("probe", spawn)
      const inFlight = yield* Effect.forkChild(channel.call(request("a")))
      yield* settle
      workers[0]!.send({ _tag: "Gibberish", id: 1 })
      assert.strictEqual(messageOf(yield* Fiber.await(inFlight)), "The probe worker sent a malformed reply")
      assert.strictEqual(
        messageOf(yield* Effect.exit(channel.call(request("b")))),
        "The probe worker sent a malformed reply"
      )
    })
  )

  it.effect("fails when a message can't be delivered", () =>
    Effect.gen(function* () {
      const { spawn, workers } = spawner()
      const channel = yield* makeWorkerChannel("check", spawn)
      const inFlight = yield* Effect.forkChild(channel.call(request("a")))
      yield* settle
      workers[0]!.undeliverable()
      assert.strictEqual(messageOf(yield* Fiber.await(inFlight)), "The check worker couldn't deliver a message")
    })
  )

  it.effect("fails when the worker won't take a request", () =>
    Effect.gen(function* () {
      const { spawn, workers } = spawner()
      const channel = yield* makeWorkerChannel("check", spawn)
      const warm = yield* Effect.forkChild(channel.warm)
      yield* settle
      workers[0]!.failPost = new Error("DataCloneError")
      const exit = yield* Effect.exit(channel.call(request("a")))
      assert.strictEqual(messageOf(exit), "Couldn't send a request to the check worker: Error: DataCloneError")
      assert.strictEqual(
        messageOf(yield* Fiber.await(warm)),
        "Couldn't send a request to the check worker: Error: DataCloneError"
      )
      assert.isTrue(workers[0]!.terminated)
    })
  )

  it.effect("retires a worker whose only request was interrupted, and spawns a fresh one for the next", () =>
    Effect.gen(function* () {
      const { spawn, workers } = spawner()
      const channel = yield* makeWorkerChannel("check", spawn)
      const warm = yield* Effect.forkChild(channel.warm)
      const superseded = yield* Effect.forkChild(channel.call(request("a")))
      yield* settle
      yield* Fiber.interrupt(superseded)
      assert.isTrue(workers[0]!.terminated)
      // Readiness isn't a request: it waits on the next worker rather than failing with the retired one.
      const next = yield* Effect.forkChild(channel.call(request("b")))
      yield* settle
      assert.strictEqual(workers.length, 2)
      workers[1]!.ready()
      yield* Fiber.join(warm)
      assert.deepStrictEqual(yield* idsOf(workers[1]!), [2])
      workers[1]!.reply(failedWith(2, "done"))
      assert.deepStrictEqual(yield* Fiber.join(next), failedWith(2, "done"))
    })
  )

  it.effect("keeps a worker that still serves another request when one is interrupted", () =>
    Effect.gen(function* () {
      const { spawn, workers } = spawner()
      const channel = yield* makeWorkerChannel("check", spawn)
      const dropped = yield* Effect.forkChild(channel.call(request("a")))
      const kept = yield* Effect.forkChild(channel.call(request("b")))
      yield* settle
      yield* Fiber.interrupt(dropped)
      assert.isFalse(workers[0]!.terminated)
      // A late answer to the interrupted request has no one waiting, and is dropped.
      workers[0]!.reply(failedWith(1, "late"))
      workers[0]!.reply(failedWith(2, "kept"))
      assert.deepStrictEqual(yield* Fiber.join(kept), failedWith(2, "kept"))
    })
  )

  it.effect("settles everyone waiting when its Scope closes", () =>
    Effect.gen(function* () {
      const { spawn, workers } = spawner()
      const scope = yield* Scope.make()
      const channel = yield* makeWorkerChannel("check", spawn).pipe(Scope.provide(scope))
      const inFlight = yield* Effect.forkChild(channel.call(request("a")))
      const warm = yield* Effect.forkChild(channel.warm)
      yield* settle
      yield* Scope.close(scope, Exit.void)
      assert.strictEqual(messageOf(yield* Fiber.await(inFlight)), "The check worker shut down")
      assert.strictEqual(messageOf(yield* Fiber.await(warm)), "The check worker shut down")
      assert.strictEqual(messageOf(yield* Effect.exit(channel.call(request("b")))), "The check worker shut down")
      assert.isTrue(workers[0]!.terminated)
    })
  )

  it.effect("reports a worker it can't spawn as unavailable", () =>
    Effect.gen(function* () {
      const channel = yield* makeWorkerChannel("check", () => {
        throw new Error("blocked by CSP")
      })
      const error = yield* Effect.flip(channel.call(request("a")))
      assert.strictEqual(error._tag, "WorkerUnavailable")
      assert.strictEqual(error.message, "Error: blocked by CSP")
    })
  )
})

describe("makeWorkerChecker", () => {
  const inline = CheckerClient.of({
    kind: "inline",
    warm: Effect.void,
    checkSource: () => Effect.fail(new CheckFailed({ message: "checked inline", line: null })),
    inspectPath: () => Effect.fail(new CheckFailed({ message: "inspected inline", line: null })),
    expandPrefix: () => Effect.fail(new CheckFailed({ message: "expanded inline", line: null })),
    probePrefix: () => Effect.fail(new CheckFailed({ message: "probed inline", line: null })),
  })

  it.effect("checks in this tab when workers can't be spawned", () =>
    Effect.gen(function* () {
      const checker = yield* makeWorkerChecker(() => {
        throw new Error("no workers here")
      }, inline)
      yield* checker.warm
      const error = yield* Effect.flip(checker.checkSource("source", defaultSearchOptions))
      assert.strictEqual(error.message, "checked inline")
      const probe = yield* Effect.flip(checker.probePrefix("source", [], { maxBranches: 1, maxDepth: 1 }))
      assert.strictEqual(probe.message, "probed inline")
    })
  )

  it.effect("passes a worker's failure through instead of checking again inline", () =>
    Effect.gen(function* () {
      const { spawn, workers } = spawner()
      const checker = yield* makeWorkerChecker(spawn, inline)
      const check = yield* Effect.forkChild(checker.checkSource("source", defaultSearchOptions))
      yield* settle
      workers[0]!.reply(failedWith(1, "the model threw"))
      const exit = yield* Fiber.await(check)
      assert.strictEqual(messageOf(exit), "the model threw")
    })
  )

  it.effect("fails a request whose answer is of the wrong kind", () =>
    Effect.gen(function* () {
      const { spawn, workers } = spawner()
      const checker = yield* makeWorkerChecker(spawn, inline)
      const probe = yield* Effect.forkChild(checker.probePrefix("source", [], { maxBranches: 1, maxDepth: 1 }))
      yield* settle
      // Channels spawn their worker on first use: the probe channel's is the only one.
      assert.strictEqual(workers.length, 1)
      workers[0]!.reply({ _tag: "ExpandedPrefix", id: 1, nodes: [] })
      assert.strictEqual(
        messageOf(yield* Fiber.await(probe)),
        "The check worker answered ExpandedPrefix, not ProbedPrefix"
      )
    })
  )
})
