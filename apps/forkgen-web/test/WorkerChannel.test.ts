import { assert, describe, it } from "@effect/vitest"
/**
 * The page's end and the worker's end of the solver over the shared `WorkerChannel`, joined by a fake worker that
 * passes structured clones on the microtask queue, as a browser would. The worker's end runs the real inline engine,
 * as `solver.worker.ts` does.
 */
import { TypeScriptStripper } from "@forkscript-website/forkscript-runtime"
import {
  attachWorkerEndpoint,
  makeWorkerChannel,
  type WorkerEndpointPort,
} from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Deferred, Effect, Fiber } from "effect"

import { defaultConstraints, defaultSeed } from "#domain/Sheet"
import type { SolveRequest } from "#domain/Solve"

import { makeWorkerSolver } from "../src/services/SolverClient.ts"
import { makeSolverEngine } from "../src/services/SolverEngine.ts"
import { SolverProtocol } from "../src/services/SolverProtocol.ts"

const event = (type: string, fields: Record<string, unknown> = {}): Event => Object.assign(new Event(type), fields)

/**
 * A Worker the test drives: the page's posts reach `scope` (the worker's global) as clones, and back. Like a real
 * worker's port, it holds what the worker posts until the page listens, so either end may start first.
 */
class FakeWorker extends EventTarget {
  readonly inside = new EventTarget()
  terminated = false
  posted = 0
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
    this.posted++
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

/** The worker's side: the real engine served on the fake worker's global, as `solver.worker.ts` serves it. */
const serve = (fake: FakeWorker) =>
  Effect.gen(function* () {
    const engine = yield* makeSolverEngine
    yield* attachWorkerEndpoint(SolverProtocol, { Solve: (request) => engine.solve(request) }, { port: fake.scope })
  })

const request = (overrides: Partial<SolveRequest> = {}): SolveRequest => ({
  sheet: "pcb",
  seed: defaultSeed,
  constraints: defaultConstraints("pcb"),
  code: null,
  ...overrides,
})

describe("the solver over the WorkerChannel", () => {
  it.live("answers a solve with the real engine, decoded on both ends, exactly as the inline engine does", () =>
    Effect.gen(function* () {
      const fake = new FakeWorker()
      const channel = yield* makeWorkerChannel(SolverProtocol, () => fake, { name: "forkgen-solver" })
      yield* serve(fake)
      yield* channel.ready
      const remote = yield* channel.call("Solve", request())
      const inline = yield* (yield* makeSolverEngine).solve(request())
      assert.strictEqual(remote.status, "solved")
      assert.strictEqual(remote.backtracks, inline.backtracks)
      assert.deepStrictEqual(remote.events, inline.events)
      assert.deepStrictEqual(remote.verification, inline.verification)
    }).pipe(Effect.scoped, Effect.provide(TypeScriptStripper.layer))
  )

  it.live("carries a SolveError across with its kind and edited line", () =>
    Effect.gen(function* () {
      const fake = new FakeWorker()
      const channel = yield* makeWorkerChannel(SolverProtocol, () => fake, { name: "forkgen-solver" })
      yield* serve(fake)
      const code = ["function generate(g, config) {", "  const crew = null", "  return crew.length", "}"].join("\n")
      const error = yield* Effect.flip(channel.call("Solve", request({ code })))
      assert.strictEqual(error._tag, "SolveError")
      assert.strictEqual(error._tag === "SolveError" && error.kind, "runtime")
      assert.strictEqual(error._tag === "SolveError" && error.line, 3)
    }).pipe(Effect.scoped, Effect.provide(TypeScriptStripper.layer))
  )

  it.live("a cancelled solve stops in the worker, and the channel keeps serving", () =>
    Effect.gen(function* () {
      const fake = new FakeWorker()
      const channel = yield* makeWorkerChannel(SolverProtocol, () => fake, { name: "forkgen-solver" })
      yield* serve(fake)
      const spinning = ["function generate(g, config) {", "  while (true) {}", "}"].join("\n")
      const running = yield* Effect.forkChild(channel.call("Solve", request({ code: spinning })))
      yield* Effect.sleep("20 millis")
      yield* Fiber.interrupt(running)
      const next = yield* channel.call("Solve", request({ sheet: "roster", constraints: defaultConstraints("roster") }))
      assert.strictEqual(next.status, "solved")
    }).pipe(Effect.scoped, Effect.provide(TypeScriptStripper.layer))
  )

  it.live("interrupting a call interrupts the handler inside the worker: its finalizer runs", () =>
    Effect.gen(function* () {
      const fake = new FakeWorker()
      const started = yield* Deferred.make<void>()
      const finalized = yield* Deferred.make<void>()
      const engine = yield* makeSolverEngine
      // The worker's handler acknowledges that it started, then waits forever, unless something interrupts it.
      yield* attachWorkerEndpoint(
        SolverProtocol,
        {
          Solve: (request) =>
            request.code === "hold"
              ? Deferred.succeed(started, undefined).pipe(
                  Effect.andThen(Effect.never),
                  Effect.onInterrupt(() => Deferred.succeed(finalized, undefined))
                )
              : engine.solve(request),
        },
        { port: fake.scope }
      )
      const channel = yield* makeWorkerChannel(SolverProtocol, () => fake, { name: "forkgen-solver" })
      const running = yield* Effect.forkChild(channel.call("Solve", request({ code: "hold" })))
      yield* Deferred.await(started).pipe(Effect.timeout("5 seconds"))
      assert.isFalse(yield* Deferred.isDone(finalized))
      yield* Fiber.interrupt(running)
      // The page's interrupt crossed the channel and interrupted the handler's fiber in the worker.
      yield* Deferred.await(finalized).pipe(Effect.timeout("5 seconds"))
      assert.isTrue(yield* Deferred.isDone(finalized))
      const next = yield* channel.call("Solve", request())
      assert.strictEqual(next.status, "solved")
    }).pipe(Effect.scoped, Effect.provide(TypeScriptStripper.layer))
  )

  it.live("makeWorkerSolver solves in the worker, and falls back to this thread once the worker crashed", () =>
    Effect.gen(function* () {
      const fake = new FakeWorker()
      yield* serve(fake)
      const solver = yield* makeWorkerSolver(() => fake)
      assert.strictEqual(solver.kind, "worker")
      const first = yield* solver.solve(request())
      assert.strictEqual(first.status, "solved")
      fake.crash("gone")
      const after = yield* solver.solve(request())
      assert.isTrue(fake.terminated)
      assert.deepStrictEqual(after.events, first.events)
    }).pipe(Effect.scoped, Effect.provide(TypeScriptStripper.layer))
  )

  it.live("makeWorkerSolver solves in this thread when the worker can't start", () =>
    Effect.gen(function* () {
      const solver = yield* makeWorkerSolver(() => {
        throw new Error("Workers are disabled here")
      })
      assert.strictEqual(solver.kind, "inline")
      const report = yield* solver.solve(request())
      assert.strictEqual(report.status, "solved")
    }).pipe(Effect.scoped, Effect.provide(TypeScriptStripper.layer))
  )
})
