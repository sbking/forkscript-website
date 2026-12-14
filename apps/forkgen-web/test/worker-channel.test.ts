import { assert, describe, it } from "@effect/vitest"
import { attachWorkerEndpoint, makeWorkerChannel } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import type {
  PageWireMessage,
  WorkerEndpointPort,
  WorkerWireMessage,
} from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Deferred, Effect, Fiber, Predicate } from "effect"

import { defaultConstraints, defaultSeed } from "#domain/sheet"
import type { SolveRequest } from "#domain/solve"

import { makeWorkerSolver } from "../src/services/solver-client.ts"
import { SolverEngine } from "../src/services/solver-engine.ts"
import { SolverProtocol } from "../src/services/solver-protocol.ts"

class WorkerLoopback extends EventTarget {
  readonly inside = new EventTarget()
  terminated = false
  posted = 0
  private listening = false
  private readonly early: WorkerWireMessage[] = []
  readonly scope: WorkerEndpointPort = {
    postMessage: (message) => {
      const data = structuredClone(message)

      if (!this.listening) {
        this.early.push(data)

        return
      }

      queueMicrotask(() => {
        this.dispatchEvent(new MessageEvent("message", { data }))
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
        this.dispatchEvent(new MessageEvent("message", { data }))
      })
    }
  }
  postMessage(message: PageWireMessage) {
    this.posted += 1
    const data = structuredClone(message)
    queueMicrotask(() => {
      this.inside.dispatchEvent(new MessageEvent("message", { data }))
    })
  }
  terminate() {
    this.terminated = true
  }
  crash(message: string) {
    this.dispatchEvent(new ErrorEvent("error", { message }))
  }
}

const serve = (loopback: WorkerLoopback, started?: Deferred.Deferred<boolean>) =>
  Effect.gen(function* runServe() {
    const engine = yield* SolverEngine
    yield* attachWorkerEndpoint(
      SolverProtocol,
      {
        Solve: (input) => {
          const solve = engine.solve(input)

          return started === undefined ? solve : Deferred.succeed(started, true).pipe(Effect.andThen(solve))
        },
      },
      { port: loopback.scope }
    )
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
    Effect.gen(function* checkAnswersASolveWithTheReal() {
      const loopback = new WorkerLoopback()
      const channel = yield* makeWorkerChannel(SolverProtocol, () => loopback, { name: "forkgen-solver" })
      yield* serve(loopback)
      yield* channel.ready
      const remote = yield* channel.call("Solve", request())
      const inline = yield* (yield* SolverEngine).solve(request())
      assert.strictEqual(remote.status, "solved")
      assert.strictEqual(remote.backtracks, inline.backtracks)
      assert.deepStrictEqual(remote.events, inline.events)
      assert.deepStrictEqual(remote.verification, inline.verification)
    }).pipe(Effect.scoped, Effect.provide(SolverEngine.layer))
  )

  it.live("carries a SolveError across with its kind and edited line", () =>
    Effect.gen(function* checkCarriesASolveErrorAcrossWithIts() {
      const loopback = new WorkerLoopback()
      const channel = yield* makeWorkerChannel(SolverProtocol, () => loopback, { name: "forkgen-solver" })
      yield* serve(loopback)
      const code = ["function generate(g, config) {", "  const crew = null", "  return crew.length", "}"].join("\n")
      const error = yield* Effect.flip(channel.call("Solve", request({ code })))

      if (!Predicate.isTagged(error, "SolveError")) {
        assert.fail("Expected a solver error")
      }

      assert.strictEqual(error.kind, "runtime")
      assert.strictEqual(error.line, 3)
    }).pipe(Effect.scoped, Effect.provide(SolverEngine.layer))
  )

  it.live("a cancelled solve stops in the worker, and the channel keeps serving", () =>
    Effect.gen(function* checkACancelledSolveStopsInThe() {
      const loopback = new WorkerLoopback()
      const channel = yield* makeWorkerChannel(SolverProtocol, () => loopback, { name: "forkgen-solver" })
      const started = yield* Deferred.make<boolean>()
      yield* serve(loopback, started)
      const spinning = ["function generate(g, config) {", "  while (true) {}", "}"].join("\n")
      const running = yield* Effect.forkChild(channel.call("Solve", request({ code: spinning })))
      yield* Deferred.await(started)
      yield* Fiber.interrupt(running)
      const next = yield* channel.call("Solve", request({ sheet: "roster", constraints: defaultConstraints("roster") }))
      assert.strictEqual(next.status, "solved")
    }).pipe(Effect.scoped, Effect.provide(SolverEngine.layer))
  )

  it.live("interrupting a call interrupts the handler inside the worker: its finalizer runs", () =>
    Effect.gen(function* checkInterruptingACallInterruptsTheHandler() {
      const loopback = new WorkerLoopback()
      const started = yield* Deferred.make<boolean>()
      const finalized = yield* Deferred.make<boolean>()
      const engine = yield* SolverEngine

      yield* attachWorkerEndpoint(
        SolverProtocol,
        {
          Solve: (input) =>
            input.code === "hold"
              ? Deferred.succeed(started, true).pipe(
                  Effect.andThen(Effect.never),
                  Effect.onInterrupt(() => Deferred.succeed(finalized, true))
                )
              : engine.solve(input),
        },
        { port: loopback.scope }
      )
      const channel = yield* makeWorkerChannel(SolverProtocol, () => loopback, { name: "forkgen-solver" })
      const running = yield* Effect.forkChild(channel.call("Solve", request({ code: "hold" })))
      yield* Deferred.await(started).pipe(Effect.timeout("5 seconds"))
      assert.isFalse(yield* Deferred.isDone(finalized))
      yield* Fiber.interrupt(running)

      yield* Deferred.await(finalized).pipe(Effect.timeout("5 seconds"))
      assert.isTrue(yield* Deferred.isDone(finalized))
      const next = yield* channel.call("Solve", request())
      assert.strictEqual(next.status, "solved")
    }).pipe(Effect.scoped, Effect.provide(SolverEngine.layer))
  )

  it.live("makeWorkerSolver solves in the worker, and falls back to this thread once the worker crashed", () =>
    Effect.gen(function* checkMakeWorkerSolverSolvesInTheWorkerAnd() {
      const loopback = new WorkerLoopback()
      yield* serve(loopback)
      const solver = yield* makeWorkerSolver(() => loopback)
      assert.strictEqual(solver.kind, "worker")
      const first = yield* solver.solve(request())
      assert.strictEqual(first.status, "solved")
      loopback.crash("gone")
      const after = yield* solver.solve(request())
      assert.isTrue(loopback.terminated)
      assert.deepStrictEqual(after.events, first.events)
    }).pipe(Effect.scoped, Effect.provide(SolverEngine.layer))
  )

  it.live("makeWorkerSolver solves in this thread when the worker can't start", () =>
    Effect.gen(function* checkMakeWorkerSolverSolvesInThisThreadWhen() {
      const solver = yield* makeWorkerSolver(() => {
        throw new Error("Workers are disabled here")
      })

      assert.strictEqual(solver.kind, "inline")
      const report = yield* solver.solve(request())
      assert.strictEqual(report.status, "solved")
    }).pipe(Effect.scoped, Effect.provide(SolverEngine.layer))
  )
})
