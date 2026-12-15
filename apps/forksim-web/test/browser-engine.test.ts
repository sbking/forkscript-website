import { assert, describe, it } from "@effect/vitest"
import { attachWorkerEndpoint } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import type {
  PageWireMessage,
  WorkerWireMessage,
  WorkerEndpointPort,
  WorkerPort,
  WorkerPortEvent,
} from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Cause, Deferred, Effect, Exit, Match, Option, Predicate, Queue, Schema, Stream } from "effect"

import {
  browserSandboxUnavailable,
  engineIndicatorText,
  notExecuted,
  runtimeReadout,
  rustStatusOf,
  REPLY_LOST_NO_SANDBOX,
  UNKNOWN_REPLY_LOST,
} from "#components/engine-dialog"
import {
  confinementNote,
  confinementReason,
  elapsedReadout,
  sandboxReadout,
  stateImpactReadout,
} from "#components/scenario-probe"
import { policyTemplates } from "#domain/domains"
import { injectLoop, INJECTED_LOOP, policyBodyOpen } from "#domain/policy-ast"

import { gateCaption, gateText, gateOf } from "../src/components/view-format.ts"
import {
  API_REPLY_LOST_NO_WORKER,
  ApiReplySchema,
  isReplyLost,
  isWorkerCrash,
  RUNNER_FAILED_NO_WORKER,
  RUST_API_UNREACHABLE,
  SimFailed,
  SimProtocol,
  SimRan,
} from "../src/domain/sim.ts"
import type { ApiReply, SimRequest } from "../src/domain/sim.ts"
import { isReadyHandshake, NO_WORKER_FOR_EDIT, layerBrowser } from "../src/services/sim-engine-browser.ts"
import { editedPolicyRefused } from "../src/services/sim-engine-server.ts"
import { layerInline } from "../src/services/sim-engine-typescript.ts"
import { SimEngine } from "../src/services/sim-engine.ts"
import { BundledRuns, requestFor } from "./fixtures.ts"

const encodeReply = Schema.encodeEffect(Schema.fromJsonString(ApiReplySchema))

type Listener = (event: WorkerPortEvent) => void

const workerFactory = Effect.gen(function* createWorkerFactory() {
  const jobs = yield* Queue.unbounded<{
    readonly port: WorkerEndpointPort
    readonly closed: Deferred.Deferred<boolean>
  }>()

  const engine = yield* SimEngine
  yield* Stream.fromQueue(jobs).pipe(
    Stream.runForEach(({ port, closed }) =>
      Effect.gen(function* serveEndpoint() {
        yield* attachWorkerEndpoint(SimProtocol, { Run: (request) => engine.run(request) }, { port })
        yield* Deferred.await(closed)
      }).pipe(Effect.scoped, Effect.forkScoped)
    ),
    Effect.forkScoped
  )

  return (): WorkerPort => {
    const toPage = new Set<Listener>()
    const toWorker = new Set<Listener>()

    const deliver = (listeners: Set<Listener>, data: PageWireMessage | WorkerWireMessage) => {
      const copy = structuredClone(data)
      queueMicrotask(() => {
        for (const listener of listeners) {
          listener({ type: "message", data: copy })
        }
      })
    }

    const port: WorkerEndpointPort = {
      postMessage: (message) => {
        deliver(toPage, message)
      },
      addEventListener: (_type, listener) => {
        toWorker.add(listener)
      },
      removeEventListener: (_type, listener) => {
        toWorker.delete(listener)
      },
    }

    const closed = Deferred.makeUnsafe<boolean>()
    Queue.offerUnsafe(jobs, { port, closed })

    return {
      postMessage: (message) => {
        deliver(toWorker, message)
      },
      terminate: () => {
        Deferred.doneUnsafe(closed, Effect.succeed(true))
      },
      addEventListener: (type, listener) => {
        if (type === "message") {
          toPage.add(listener)
        }
      },
      removeEventListener: (type, listener) => {
        if (type === "message") {
          toPage.delete(listener)
        }
      },
    }
  }
}).pipe(Effect.provide(layerInline("browser-ts-worker")))

const withWorkers = <A, E, R>(use: (spawn: () => WorkerPort) => Effect.Effect<A, E, R>) =>
  workerFactory.pipe(Effect.flatMap(use), Effect.scoped)

const unreachable = () => Promise.reject(new TypeError("Failed to fetch"))

const Ready = Schema.TaggedStruct("Ready", {})

const Bogus = Schema.TaggedStruct("Bogus", {})

const Success = Schema.TaggedStruct("Success", { id: Schema.Int, value: Schema.Null })

const noWorker = null

const brokenWorker = (): WorkerPort => {
  throw new Error("blocked by the page's Content Security Policy")
}

const blockedWorker = (): WorkerPort => {
  const errors = new Set<Listener>()
  queueMicrotask(() => {
    for (const listener of errors) {
      listener({ type: "error", message: "Refused to create a worker (worker-src 'none')" })
    }
  })

  return {
    postMessage: () => {},
    terminate: () => {},
    addEventListener: (type, listener) => {
      if (type === "error") {
        errors.add(listener)
      }
    },
    removeEventListener: (type, listener) => {
      if (type === "error") {
        errors.delete(listener)
      }
    },
  }
}

const crashableWorker = (inThreadWorker: () => WorkerPort, options?: { readonly armed?: boolean }) => {
  let armed = options?.armed ?? false
  let received = 0

  const spawn = (): WorkerPort => {
    const port = inThreadWorker()
    const errors = new Set<Listener>()

    return {
      postMessage: (message) => {
        received += 1

        if (!armed) {
          port.postMessage(message)

          return
        }

        queueMicrotask(() => {
          for (const listener of errors) {
            listener({ type: "error", message: "Out of memory" })
          }
        })
      },
      terminate: () => {
        port.terminate()
      },
      addEventListener: (type, listener) => {
        if (type === "error") {
          errors.add(listener)
        } else {
          port.addEventListener(type, listener)
        }
      },
      removeEventListener: (type, listener) => {
        if (type === "error") {
          errors.delete(listener)
        } else {
          port.removeEventListener(type, listener)
        }
      },
    }
  }

  return {
    spawn,
    crash: () => {
      armed = true
    },
    received: () => received,
  }
}

const respawningWorkers = (
  inThreadWorker: () => WorkerPort,
  options: { readonly crashes: ReadonlySet<number>; readonly next?: () => WorkerPort }
) => {
  let spawned = 0
  let received = 0

  const spawn = (): WorkerPort => {
    spawned += 1

    if (!options.crashes.has(spawned)) {
      if (spawned > 1 && options.next !== undefined) {
        return options.next()
      }

      const port = inThreadWorker()

      return {
        ...port,
        postMessage: (message) => {
          received += 1
          port.postMessage(message)
        },
      }
    }

    const port = inThreadWorker()
    const errors = new Set<Listener>()

    return {
      postMessage: () => {
        received += 1
        queueMicrotask(() => {
          for (const listener of errors) {
            listener({ type: "error", message: "Out of memory" })
          }
        })
      },
      terminate: () => {
        port.terminate()
      },
      addEventListener: (type, listener) => {
        if (type === "error") {
          errors.add(listener)
        } else {
          port.addEventListener(type, listener)
        }
      },
      removeEventListener: (type, listener) => {
        if (type === "error") {
          errors.delete(listener)
        } else {
          port.removeEventListener(type, listener)
        }
      },
    }
  }

  return { spawn, spawned: () => spawned, received: () => received }
}

const unreadyWorkers = (ending: "messageerror" | "error" | "malformed") => {
  let spawned = 0
  let calls = 0

  const spawn = (): WorkerPort => {
    spawned += 1
    const listeners = { message: new Set<Listener>(), messageerror: new Set<Listener>(), error: new Set<Listener>() }
    queueMicrotask(() => {
      const event = Match.value(ending).pipe(
        Match.when("messageerror", () => ({ type: "messageerror" }) as const),
        Match.when("error", () => ({ type: "error", message: "Failed to load the worker script" }) as const),
        Match.when("malformed", () => ({ type: "message", data: Bogus.make({}) }) as const),
        Match.exhaustive
      )

      const { type } = event

      for (const listener of listeners[type]) {
        listener(event)
      }
    })

    return {
      postMessage: (message) => {
        if (Predicate.isTagged(message, "Call")) {
          calls += 1
        }
      },
      terminate: () => {},
      addEventListener: (type, listener) => {
        listeners[type].add(listener)
      },
      removeEventListener: (type, listener) => {
        listeners[type].delete(listener)
      },
    }
  }

  return { spawn, calls: () => calls, spawned: () => spawned }
}

type LostReply = "unreachable" | "truncated" | "http-502" | "not-json"

const lostReplies = ["unreachable", "truncated", "http-502", "not-json"] as const

const lostResponse = (lost: Exclude<LostReply, "unreachable">, request: SimRequest): Effect.Effect<Response> =>
  Effect.map(
    encodeReply(editedPolicyRefused(request, "The Rust runner failed (Hung)", true, true)).pipe(Effect.orDie),
    (full) =>
      Match.value(lost).pipe(
        Match.when(
          "truncated",
          () =>
            new Response(full.slice(0, Math.floor(full.length / 2)), {
              status: 200,
              headers: { "content-type": "application/json" },
            })
        ),
        Match.when("http-502", () => new Response("Bad Gateway", { status: 502 })),
        Match.when(
          "not-json",
          () => new Response("<html>upstream error</html>", { status: 200, headers: { "content-type": "text/html" } })
        ),
        Match.exhaustive
      )
  )

const runAgainst = (request: SimRequest, reply: ApiReply | LostReply, spawn?: (() => WorkerPort) | null) =>
  withWorkers((defaultSpawn) =>
    Effect.gen(function* runRequest() {
      const body = Predicate.isString(reply) ? null : yield* encodeReply(reply)
      const lost = Predicate.isString(reply) && reply !== "unreachable" ? yield* lostResponse(reply, request) : null
      let calls = 0

      const send = () => {
        calls += 1

        if (lost !== null) {
          return Promise.resolve(lost.clone())
        }

        if (body === null) {
          return unreachable()
        }

        return Promise.resolve(new Response(body, { headers: { "content-type": "application/json" } }))
      }

      const layer = layerBrowser(spawn === undefined ? defaultSpawn : spawn, "/api/run", send)

      const result = yield* SimEngine.pipe(
        Effect.flatMap((engine) => engine.run(request)),
        Effect.provide(layer),
        Effect.exit
      )

      return { result, calls: () => calls }
    })
  )

const failureOf = <A, E>(result: Exit.Exit<A, E>) =>
  Exit.isFailure(result) ? Option.getOrUndefined(Cause.findErrorOption(result.cause)) : undefined

const unavailableRunner = (request: SimRequest) =>
  editedPolicyRefused(request, "The Rust runner isn't built on this server", false)

const crashOnFirstRun = (request: SimRequest) =>
  withWorkers((inThreadWorker) => {
    const worker = crashableWorker(inThreadWorker, { armed: true })

    return Effect.gen(function* startAndCrash() {
      const engine = yield* SimEngine
      const result = yield* Effect.exit(engine.run(request))

      return { failure: failureOf(result), received: worker.received() }
    }).pipe(Effect.provide(layerBrowser(worker.spawn, "/api/run", unreachable)), Effect.scoped)
  })

const loopAfter = (source: string, after: number) => {
  const lines = source.split("\n")

  return [...lines.slice(0, after), INJECTED_LOOP, ...lines.slice(after)].join("\n")
}

describe("the browser engine", () => {
  const edited = `${policyTemplates.pricing.buggy}\n// reviewed`

  it.effect("keeps the browser worker dormant when the native API answers", () =>
    Effect.gen(function* verify() {
      const { pricing } = yield* BundledRuns
      const reply = SimRan.make({ run: { ...pricing, vmKind: "rust-native", rustAvailable: true, fallback: null } })
      const workers = unreadyWorkers("error")
      const { calls, result } = yield* runAgainst(requestFor("pricing"), reply, workers.spawn)

      assert.strictEqual(calls(), 1)
      assert.deepStrictEqual(result, Exit.succeed(reply.run))
      assert.strictEqual(workers.spawned(), 0)
    }).pipe(Effect.provide(BundledRuns.layer))
  )

  it.effect("runs an edit the server refused for want of a Rust runner in the isolated worker, and says so", () =>
    Effect.gen(function* verify() {
      const request = requestFor("pricing", "stress", { source: edited })
      const { calls, result } = yield* runAgainst(request, unavailableRunner(request))
      assert.strictEqual(calls(), 1)
      assert.isTrue(Exit.isSuccess(result))

      if (Exit.isFailure(result)) {
        return
      }

      const run = result.value
      assert.strictEqual(run.vmKind, "browser-ts-worker")
      assert.strictEqual(run.fallback, "Rust runner unavailable on server · ran the Browser TS Worker")
      assert.strictEqual(run.report.mode, "stress")

      if (run.report.mode === "stress") {
        assert.lengthOf(run.report.scenarios, 50)
      }
    })
  )

  it.effect("confines an injected loop there too, at the stress budget", () =>
    Effect.gen(function* verify() {
      const request = requestFor("pricing", "stress", { source: injectLoop(policyTemplates.pricing.buggy) })
      const { result } = yield* runAgainst(request, unavailableRunner(request))
      const failure = failureOf(result)
      assert.instanceOf(failure, SimFailed)
      assert.strictEqual(failure?.reason, "timeout")
      assert.strictEqual(failure?.vmKind, "browser-ts-worker")
      assert.strictEqual(failure?.timeoutMs, 450)
      assert.strictEqual(failure?.fallback, "Rust runner unavailable on server · ran the Browser TS Worker")
    })
  )

  describe("when the server's API never answers", () => {
    it.effect("validates a broken draft in the worker, and the failure carries the fallback note", () =>
      Effect.gen(function* verify() {
        const request = requestFor("pricing", "stress", { source: "export default function (" })
        const { calls, result } = yield* runAgainst(request, "unreachable")
        assert.strictEqual(calls(), 1)
        const failure = failureOf(result)
        assert.instanceOf(failure, SimFailed)
        assert.strictEqual(failure?.reason, "compile")
        assert.strictEqual(failure?.vmKind, "browser-ts-worker")
        assert.strictEqual(failure?.fallback, "Rust API unreachable · ran the Browser TS Worker")
        assert.isFalse(failure?.rustAvailable)
      })
    )

    it.effect("runs a good draft in the worker, with the same note on the run", () =>
      Effect.gen(function* verify() {
        const request = requestFor("pricing", "stress", { source: edited })
        const { result } = yield* runAgainst(request, "unreachable")
        assert.isTrue(Exit.isSuccess(result))

        if (Exit.isSuccess(result)) {
          assert.strictEqual(result.value.vmKind, "browser-ts-worker")
          assert.strictEqual(result.value.fallback, "Rust API unreachable · ran the Browser TS Worker")
        }
      })
    )

    it.effect("runs a bundled template in the page without a worker, and names the page, not a sandbox", () =>
      Effect.gen(function* verify() {
        const request = requestFor("pricing", "stress")
        const { result } = yield* runAgainst(request, "unreachable", noWorker)
        assert.isTrue(Exit.isSuccess(result))

        if (Exit.isSuccess(result)) {
          assert.strictEqual(result.value.vmKind, "browser-ts-inline")
          assert.strictEqual(result.value.fallback, "Rust API unreachable · ran the in-browser TS fallback (no Worker)")
        }
      })
    )

    for (const [why, spawn] of [
      ["no Worker", noWorker],
      ["a Worker that won't start", brokenWorker],
    ] as const) {
      it.effect(`refuses an edit with ${why}, naming the quiet API, and says the sent edit may have run there`, () =>
        Effect.gen(function* verify() {
          const request = requestFor("pricing", "stress", { source: "export default function (" })
          const { calls, result } = yield* runAgainst(request, "unreachable", spawn)
          assert.strictEqual(calls(), 1)
          const failure = failureOf(result)
          assert.instanceOf(failure, SimFailed)
          assert.strictEqual(failure?.reason, "engine")
          assert.strictEqual(failure?.message, API_REPLY_LOST_NO_WORKER)
          assert.isTrue(failure?.mayHaveExecuted)
          assert.strictEqual(failure?.elapsedMs, 0)
          assert.strictEqual(failure?.fallback, RUST_API_UNREACHABLE)
          assert.notInclude(failure?.fallback ?? "", "ran")
        })
      )
    }
  })

  describe("a worker that fails to start after it was created (an async crash before it ever answered)", () => {
    it.effect("runs a bundled template in the page, keeping why the API didn't take it", () =>
      Effect.gen(function* verify() {
        const request = requestFor("pricing", "stress")
        const { calls, result } = yield* runAgainst(request, "unreachable", blockedWorker)
        assert.strictEqual(calls(), 1)
        assert.isTrue(Exit.isSuccess(result))

        if (Exit.isFailure(result)) {
          return
        }

        assert.strictEqual(result.value.vmKind, "browser-ts-inline")
        assert.strictEqual(result.value.fallback, "Rust API unreachable · ran the in-browser TS fallback (no Worker)")
      })
    )

    it.effect("refuses an edit, never runs it on the main thread, and keeps the quiet API as its fallback", () =>
      Effect.gen(function* verify() {
        const request = requestFor("pricing", "stress", { source: injectLoop(policyTemplates.pricing.buggy) })
        const { calls, result } = yield* runAgainst(request, "unreachable", blockedWorker)
        assert.strictEqual(calls(), 1)
        const failure = failureOf(result)
        assert.instanceOf(failure, SimFailed)
        assert.strictEqual(failure?.reason, "engine")
        assert.strictEqual(failure?.message, API_REPLY_LOST_NO_WORKER)
        assert.isTrue(failure?.mayHaveExecuted)
        assert.strictEqual(failure?.vmKind, "rust-native")
        assert.strictEqual(failure?.elapsedMs, 0)
        assert.strictEqual(failure?.fallback, RUST_API_UNREACHABLE)
      })
    )

    it.effect("refuses an edit asked of the TS VM the same way, with no fallback note to keep", () =>
      Effect.gen(function* verify() {
        const request = requestFor("pricing", "stress", { source: edited, engine: "ts" })
        const { calls, result } = yield* runAgainst(request, "unreachable", blockedWorker)
        assert.strictEqual(calls(), 0)
        const failure = failureOf(result)
        assert.strictEqual(failure?.reason, "engine")
        assert.strictEqual(failure?.message, NO_WORKER_FOR_EDIT)
        assert.isUndefined(failure?.fallback)
      })
    )

    it.effect("reports a crash after the worker answered as the worker failing, keeping the fallback note", () =>
      withWorkers((inThreadWorker) => {
        const worker = crashableWorker(inThreadWorker)

        return Effect.gen(function* verify() {
          const engine = yield* SimEngine
          const first = yield* engine.run(requestFor("pricing", "stress"))
          assert.strictEqual(first.vmKind, "browser-ts-worker")
          worker.crash()
          const result = yield* Effect.exit(engine.run(requestFor("pricing", "stress", { variant: "fixed" })))
          const failure = failureOf(result)
          assert.instanceOf(failure, SimFailed)
          assert.strictEqual(failure?.reason, "engine")
          assert.strictEqual(failure?.vmKind, "browser-ts-worker")
          assert.match(failure?.message ?? "", /^The simulation worker failed: /u)
          assert.strictEqual(failure?.fallback, RUST_API_UNREACHABLE)

          if (failure === undefined) {
            return
          }

          assert.isTrue(isWorkerCrash(failure))
          const shown = { run: null, failure, waiting: false }
          assert.strictEqual(rustStatusOf(shown, "rust"), "unreachable")
          const { note } = runtimeReadout(shown, "unreachable")
          assert.strictEqual(
            note,
            "No usable simulation report came back from the server, and the browser sandbox crashed: Out of memory"
          )
          assert.notInclude(note, "could not start an isolated sandbox")
          assert.isFalse(browserSandboxUnavailable(shown, true))
        }).pipe(Effect.provide(layerBrowser(worker.spawn, "/api/run", unreachable)), Effect.scoped)
      })
    )
  })

  describe("a worker that ends before it ever says Ready (any terminal channel error is a startup failure)", () => {
    for (const ending of ["messageerror", "error", "malformed"] as const) {
      for (const lost of lostReplies) {
        it.effect(
          `${ending} before Ready, ${lost} api/run: an edit keeps the server's unreadable reply, and no Run is posted`,
          () => {
            const workers = unreadyWorkers(ending)

            return Effect.gen(function* verify() {
              const request = requestFor("pricing", "stress", { source: edited })
              const { calls, result } = yield* runAgainst(request, lost, workers.spawn)
              assert.strictEqual(calls(), 1)
              assert.strictEqual(workers.calls(), 0)
              assert.isAtLeast(workers.spawned(), 1)
              const failure = failureOf(result)
              assert.instanceOf(failure, SimFailed)

              if (failure === undefined) {
                return
              }

              assert.strictEqual(failure.reason, "engine")
              assert.strictEqual(failure.message, API_REPLY_LOST_NO_WORKER)
              assert.isTrue(failure.mayHaveExecuted)
              assert.strictEqual(failure.vmKind, "rust-native")
              assert.strictEqual(failure.fallback, RUST_API_UNREACHABLE)
              assert.isFalse(isWorkerCrash(failure))
              assert.isTrue(isReplyLost(failure))
              assert.strictEqual(confinementReason(failure), "Server reply unreadable")
              assert.strictEqual(stateImpactReadout(failure), UNKNOWN_REPLY_LOST)
              assert.notMatch(confinementNote(failure), /browser sandbox took the run|crashed/u)
              const shown = { run: null, failure, waiting: false }
              const readout = runtimeReadout(shown, rustStatusOf(shown, "rust"), true)
              assert.strictEqual(readout.note, REPLY_LOST_NO_SANDBOX)
              assert.notMatch(`${readout.active} ${readout.note}`, /sandbox crashed|took the run/u)
            })
          }
        )
      }

      it.effect(`${ending} before Ready, HTTP 502: a bundled template runs in the page, never told as a crash`, () => {
        const workers = unreadyWorkers(ending)

        return Effect.gen(function* verify() {
          const { result } = yield* runAgainst(requestFor("pricing", "stress"), "http-502", workers.spawn)
          assert.strictEqual(workers.calls(), 0)
          assert.isTrue(Exit.isSuccess(result))

          if (Exit.isFailure(result)) {
            return
          }

          assert.strictEqual(result.value.vmKind, "browser-ts-inline")
          assert.strictEqual(result.value.fallback, "Rust API unreachable · ran the in-browser TS fallback (no Worker)")
        })
      })
    }

    it.effect("an edit asked of the TS VM, with a worker that ends before Ready, is refused as not started", () => {
      const workers = unreadyWorkers("messageerror")

      return Effect.gen(function* verify() {
        const request = requestFor("pricing", "stress", { source: edited, engine: "ts" })
        const { calls, result } = yield* runAgainst(request, "http-502", workers.spawn)
        assert.strictEqual(calls(), 0)
        assert.strictEqual(workers.calls(), 0)
        const failure = failureOf(result)
        assert.strictEqual(failure?.reason, "engine")
        assert.strictEqual(failure?.message, NO_WORKER_FOR_EDIT)
        assert.isUndefined(failure?.mayHaveExecuted)

        if (failure !== undefined) {
          assert.isFalse(isWorkerCrash(failure))
        }
      })
    })
  })

  describe("when the server's API gives no usable report and a working sandbox takes the run", () => {
    for (const lost of lostReplies) {
      it.effect(`${lost}: Inspect Engine says no usable report came back, and the run executed in the sandbox`, () =>
        Effect.gen(function* verify() {
          const { result } = yield* runAgainst(requestFor("pricing", "stress"), lost)
          assert.isTrue(Exit.isSuccess(result))

          if (Exit.isFailure(result)) {
            return
          }

          assert.strictEqual(result.value.vmKind, "browser-ts-worker")
          const shown = { run: result.value, failure: null, waiting: false }
          assert.strictEqual(
            runtimeReadout(shown, rustStatusOf(shown, "rust"), true).note,
            "No usable simulation report came back from the server, so this run executed locally in an isolated browser sandbox."
          )
        })
      )
    }
  })

  describe("a worker that said Ready, then crashed on its very first Run (the API unreachable)", () => {
    for (const [what, request] of [
      ["a bundled template", requestFor("pricing", "stress")],
      ["an edit", requestFor("pricing", "stress", { source: edited })],
    ] as const) {
      it.effect(`reports ${what} as a crash in a started sandbox, never a sandbox that refused to start`, () =>
        Effect.gen(function* verify() {
          const { failure, received } = yield* crashOnFirstRun(request)
          assert.strictEqual(received, 1)
          assert.instanceOf(failure, SimFailed)

          if (failure === undefined) {
            return
          }

          assert.strictEqual(failure.reason, "engine")
          assert.strictEqual(failure.vmKind, "browser-ts-worker")
          assert.match(failure.message, /^The simulation worker failed: /u)
          assert.notStrictEqual(failure.message, NO_WORKER_FOR_EDIT)
          assert.strictEqual(failure.fallback, RUST_API_UNREACHABLE)
          assert.isTrue(isWorkerCrash(failure))
          assert.isFalse(notExecuted(failure))
          const shown = { run: null, failure, waiting: false }
          const readout = runtimeReadout(shown, rustStatusOf(shown, "rust"))
          assert.strictEqual(
            readout.note,
            "No usable simulation report came back from the server, and the browser sandbox crashed: Out of memory"
          )
          assert.strictEqual(engineIndicatorText(shown), "Ran on: Browser sandbox · No report returned")
          assert.strictEqual(stateImpactReadout(failure), "Unknown (sandbox crashed)")
          assert.strictEqual(elapsedReadout(failure), "No report returned")
          assert.strictEqual(sandboxReadout(failure), "Browser sandbox")

          for (const text of [
            readout.active,
            readout.note,
            engineIndicatorText(shown),
            stateImpactReadout(failure),
            sandboxReadout(failure),
          ]) {
            assert.notMatch(text, /Execution did not start|Not executed/u, text)
          }

          assert.isFalse(browserSandboxUnavailable(shown, true))
        })
      )
    }

    it("recognizes only the channel's Ready handshake", () => {
      assert.isTrue(isReadyHandshake(Ready.make({})))

      for (const data of [null, undefined, "Ready", Success.make({ id: 1, value: null }), { ready: true }]) {
        assert.isFalse(isReadyHandshake(data))
      }
    })
  })

  describe("never runs an edited policy on the page's main thread", () => {
    for (const [why, spawn] of [
      ["no Worker", noWorker],
      ["a Worker that won't start", brokenWorker],
    ] as const) {
      it.effect(`refuses an edit the server sent back, with ${why}, as a typed engine failure`, () =>
        Effect.gen(function* verify() {
          const request = requestFor("pricing", "stress", { source: injectLoop(policyTemplates.pricing.buggy) })
          const { calls, result } = yield* runAgainst(request, unavailableRunner(request), spawn)
          assert.strictEqual(calls(), 1)
          const failure = failureOf(result)
          assert.instanceOf(failure, SimFailed)
          assert.strictEqual(failure?.reason, "engine")
          assert.strictEqual(failure?.message, NO_WORKER_FOR_EDIT)
          assert.strictEqual(failure?.elapsedMs, 0)
          assert.notStrictEqual(failure?.vmKind, "browser-ts-inline")
        })
      )

      it.effect(`refuses an edit asked of the TS VM, with ${why}, without calling the API`, () =>
        Effect.gen(function* verify() {
          const request = requestFor("pricing", "stress", { source: edited, engine: "ts" })
          const { calls, result } = yield* runAgainst(request, unavailableRunner(request), spawn)
          assert.strictEqual(calls(), 0)
          assert.strictEqual(failureOf(result)?.reason, "engine")
        })
      )

      it.effect(`still runs a bundled template in the page, with ${why}`, () =>
        Effect.gen(function* verify() {
          const request = requestFor("pricing", "stress", { engine: "ts" })
          const { result } = yield* runAgainst(request, unavailableRunner(request), spawn)
          assert.isTrue(Exit.isSuccess(result))

          if (Exit.isSuccess(result)) {
            assert.strictEqual(result.value.vmKind, "browser-ts-inline")
          }
        })
      )
    }
  })

  it.effect("keeps the API's real failures: a timeout on the Rust VM is not run again in the page", () =>
    Effect.gen(function* verify() {
      const request = requestFor("pricing", "stress", { source: edited })

      const timeout = new SimFailed({
        reason: "timeout",
        message: "VM confined the policy",
        line: null,
        vmKind: "rust-native",
        elapsedMs: 451,
        timeoutMs: 450,
        rustAvailable: true,
      })

      const { calls, result } = yield* runAgainst(request, timeout, noWorker)
      assert.strictEqual(calls(), 1)
      const failure = failureOf(result)
      assert.strictEqual(failure?.reason, "timeout")
      assert.strictEqual(failure?.vmKind, "rust-native")
      assert.isUndefined(failure?.fallback)
    })
  )
})

describe("a Rust runner that failed after it started (the server's reply says the edit may have run)", () => {
  const edited = injectLoop(policyTemplates.pricing.buggy)
  const request = requestFor("pricing", "stress", { source: edited })

  const refusal = (executed: boolean) =>
    editedPolicyRefused(
      request,
      `The Rust runner failed (${executed ? "MalformedOutput" : "SpawnFailed"})`,
      false,
      executed
    )

  it("marks only a runner that started: ExitedAbnormally, MalformedOutput and Hung, never SpawnFailed", () => {
    assert.isTrue(refusal(true).mayHaveExecuted)
    assert.isUndefined(refusal(false).mayHaveExecuted)
    assert.strictEqual(refusal(true).elapsedMs, 0)
  })

  for (const [why, spawn] of [
    ["no Worker", noWorker],
    ["a Worker that throws", brokenWorker],
    ["a Worker that never starts", blockedWorker],
  ] as const) {
    it.effect(`keeps the mark with ${why}: never "Execution did not start" or "Not executed"`, () =>
      Effect.gen(function* verify() {
        const { calls, result } = yield* runAgainst(request, refusal(true), spawn)
        assert.strictEqual(calls(), 1)
        const failure = failureOf(result)
        assert.instanceOf(failure, SimFailed)

        if (failure === undefined) {
          return
        }

        assert.strictEqual(failure.reason, "engine")
        assert.isTrue(failure.mayHaveExecuted)
        assert.strictEqual(failure.elapsedMs, 0)
        assert.strictEqual(failure.vmKind, "rust-native")
        assert.strictEqual(failure.message, RUNNER_FAILED_NO_WORKER)
        assert.isFalse(notExecuted(failure))
        const shown = { run: null, failure, waiting: false }
        const readout = runtimeReadout(shown, rustStatusOf(shown, "rust"), spawn !== noWorker)
        assert.strictEqual(stateImpactReadout(failure), "Unknown (runner failed after start)")
        assert.strictEqual(elapsedReadout(failure), "No report returned")
        assert.strictEqual(engineIndicatorText(shown), "Ran on: Rust Native · No report returned")

        for (const text of [
          readout.active,
          readout.note,
          engineIndicatorText(shown),
          stateImpactReadout(failure),
          sandboxReadout(failure),
        ]) {
          assert.notMatch(text, /Execution did not start|Not executed/u, text)
        }

        assert.isTrue(browserSandboxUnavailable(shown, true))
      })
    )
  }

  it.effect("without the mark, the same refusal with no Worker still reads as never started", () =>
    Effect.gen(function* verify() {
      const { result } = yield* runAgainst(request, refusal(false), noWorker)
      const failure = failureOf(result)
      assert.instanceOf(failure, SimFailed)

      if (failure === undefined) {
        return
      }

      assert.isUndefined(failure.mayHaveExecuted)
      assert.strictEqual(failure.message, NO_WORKER_FOR_EDIT)
      assert.isTrue(notExecuted(failure))
      assert.strictEqual(stateImpactReadout(failure), "Execution did not start")
    })
  )

  it.effect("with a working Worker, runs the edit there: the mark never reaches the page", () =>
    Effect.gen(function* verify() {
      const fixed = requestFor("pricing", "stress", { source: `${policyTemplates.pricing.fixed}\n// reviewed` })
      const reply = editedPolicyRefused(fixed, "The Rust runner failed (ExitedAbnormally)", false, true)
      const { result } = yield* runAgainst(fixed, reply)
      assert.strictEqual(result._tag, "Success")

      if (Exit.isFailure(result)) {
        return
      }

      assert.strictEqual(result.value.vmKind, "browser-ts-worker")
    })
  )
})

describe("an edit sent to the API whose reply never came back readable (the server may have run it)", () => {
  const request = requestFor("pricing", "stress", { source: injectLoop(policyTemplates.pricing.buggy) })

  for (const lost of lostReplies) {
    for (const [why, spawn] of [
      ["no Worker", noWorker],
      ["a Worker that throws", brokenWorker],
      ["a Worker that never starts", blockedWorker],
    ] as const) {
      it.effect(
        `keeps the mark after a ${lost} reply with ${why}: never "Execution did not start" or "Not executed"`,
        () =>
          Effect.gen(function* verify() {
            const { calls, result } = yield* runAgainst(request, lost, spawn)
            assert.strictEqual(calls(), 1)
            const failure = failureOf(result)
            assert.instanceOf(failure, SimFailed)

            if (failure === undefined) {
              return
            }

            assert.strictEqual(failure.reason, "engine")
            assert.isTrue(failure.mayHaveExecuted)
            assert.isTrue(isReplyLost(failure))
            assert.strictEqual(failure.message, API_REPLY_LOST_NO_WORKER)
            assert.strictEqual(failure.fallback, RUST_API_UNREACHABLE)
            assert.strictEqual(failure.elapsedMs, 0)
            assert.isFalse(notExecuted(failure))
            const shown = { run: null, failure, waiting: false }
            const status = rustStatusOf(shown, "rust")
            assert.strictEqual(status, "unreachable")
            const readout = runtimeReadout(shown, status, spawn !== noWorker)
            assert.strictEqual(readout.active, "Active runtime: Unconfirmed (server reply unreadable)")
            assert.strictEqual(readout.note, REPLY_LOST_NO_SANDBOX)
            assert.strictEqual(engineIndicatorText(shown), "Ran on: unconfirmed · No report returned")
            assert.strictEqual(stateImpactReadout(failure), UNKNOWN_REPLY_LOST)
            assert.strictEqual(stateImpactReadout(failure), "Unknown (server reply unreadable)")
            assert.strictEqual(elapsedReadout(failure), "No report returned")
            assert.strictEqual(sandboxReadout(failure), "Server (unconfirmed)")
            assert.match(confinementNote(failure), /may have run there\. No report was returned\.$/u)
            const gate = gateOf(shown)
            assert.strictEqual(
              gateCaption(gate),
              "The server's reply never arrived readable, so no report was returned."
            )

            for (const text of [
              readout.active,
              readout.note,
              engineIndicatorText(shown),
              stateImpactReadout(failure),
              sandboxReadout(failure),
              confinementNote(failure),
              gateText(gate),
              gateCaption(gate),
            ]) {
              assert.notMatch(text, /Execution did not start|Not executed|not run|Rust runner failed/u, text)
            }

            assert.isTrue(browserSandboxUnavailable(shown, true))
          })
      )
    }
  }

  it.effect("with a working Worker, runs the edit there after a truncated reply: the mark never reaches the page", () =>
    Effect.gen(function* verify() {
      const fixed = requestFor("pricing", "stress", { source: `${policyTemplates.pricing.fixed}\n// reviewed` })
      const { calls, result } = yield* runAgainst(fixed, "truncated")
      assert.strictEqual(calls(), 1)
      assert.strictEqual(result._tag, "Success")

      if (Exit.isFailure(result)) {
        return
      }

      assert.strictEqual(result.value.vmKind, "browser-ts-worker")
      assert.strictEqual(result.value.fallback, "Rust API unreachable · ran the Browser TS Worker")
    })
  )

  it.effect("runs a bundled template in the page after a truncated reply with no Worker: the server's own code", () =>
    Effect.gen(function* verify() {
      const { result } = yield* runAgainst(requestFor("pricing", "stress"), "truncated", noWorker)
      assert.strictEqual(result._tag, "Success")

      if (Exit.isSuccess(result)) {
        assert.strictEqual(result.value.vmKind, "browser-ts-inline")
      }
    })
  )

  it.effect("an edit asked of the TS VM never reaches the API, so it carries no mark", () =>
    Effect.gen(function* verify() {
      const ts = requestFor("pricing", "stress", { source: injectLoop(policyTemplates.pricing.buggy), engine: "ts" })
      const { calls, result } = yield* runAgainst(ts, "truncated", noWorker)
      assert.strictEqual(calls(), 0)
      const failure = failureOf(result)
      assert.strictEqual(failure?.message, NO_WORKER_FOR_EDIT)
      assert.isUndefined(failure?.mayHaveExecuted)

      if (failure !== undefined) {
        assert.isTrue(notExecuted(failure))
      }
    })
  )
})

describe("a browser sandbox that died is replaced for the next run", () => {
  it.effect("reports the crash for the run it took, then starts a fresh worker that answers the next run", () =>
    withWorkers((inThreadWorker) => {
      const workers = respawningWorkers(inThreadWorker, { crashes: new Set([1]) })

      return Effect.gen(function* verify() {
        const engine = yield* SimEngine

        const first = failureOf(
          yield* Effect.exit(
            engine.run(requestFor("pricing", "stress", { source: `${policyTemplates.pricing.buggy}\n// one` }))
          )
        )

        assert.instanceOf(first, SimFailed)

        if (first === undefined) {
          return
        }

        assert.isTrue(isWorkerCrash(first))
        assert.strictEqual(gateText(gateOf({ run: null, failure: first, waiting: false })), "SANDBOX STOPPED · CRASHED")
        assert.strictEqual(workers.spawned(), 1)

        const second = yield* engine.run(
          requestFor("pricing", "stress", { source: `${policyTemplates.pricing.fixed}\n// two` })
        )

        assert.strictEqual(second.vmKind, "browser-ts-worker")
        assert.strictEqual(workers.spawned(), 2)
        assert.strictEqual(second.report.mode === "stress" ? second.report.violations : -1, 0)
        yield* engine.run(requestFor("pricing", "stress", { variant: "fixed" }))
        assert.strictEqual(workers.spawned(), 2)
      }).pipe(Effect.provide(layerBrowser(workers.spawn, "/api/run", unreachable)), Effect.scoped)
    })
  )

  it.effect("reports a crash for every run in flight on the dead worker, never a sandbox that refused to start", () =>
    withWorkers((inThreadWorker) => {
      const workers = respawningWorkers(inThreadWorker, { crashes: new Set([1]) })

      return Effect.gen(function* verify() {
        const engine = yield* SimEngine

        const runs = yield* Effect.all(
          [
            Effect.exit(engine.run(requestFor("pricing", "stress"))),
            Effect.exit(engine.run(requestFor("pricing", "stress", { variant: "fixed" }))),
          ],
          { concurrency: "unbounded" }
        )

        for (const result of runs) {
          const failure = failureOf(result)
          assert.instanceOf(failure, SimFailed)

          if (failure === undefined) {
            return
          }

          assert.isTrue(isWorkerCrash(failure), failure.message)
          assert.strictEqual(failure.vmKind, "browser-ts-worker")
        }

        const next = yield* engine.run(requestFor("pricing", "stress"))
        assert.strictEqual(next.vmKind, "browser-ts-worker")
        assert.strictEqual(workers.spawned(), 2)
      }).pipe(Effect.provide(layerBrowser(workers.spawn, "/api/run", unreachable)), Effect.scoped)
    })
  )

  it.effect("never sends a run to a worker that crashed while idle: the next run goes to a fresh one", () =>
    withWorkers((inThreadWorker) => {
      const port = inThreadWorker()
      const errors = new Set<Listener>()
      let received = 0
      let spawned = 0

      const spawn = (): WorkerPort => {
        spawned += 1

        if (spawned > 1) {
          return inThreadWorker()
        }

        return {
          postMessage: (message) => {
            received += 1
            port.postMessage(message)
          },
          terminate: () => {
            port.terminate()
          },
          addEventListener: (type, listener) => {
            if (type === "error") {
              errors.add(listener)
            } else {
              port.addEventListener(type, listener)
            }
          },
          removeEventListener: (type, listener) => {
            if (type === "error") {
              errors.delete(listener)
            } else {
              port.removeEventListener(type, listener)
            }
          },
        }
      }

      return Effect.gen(function* verify() {
        const engine = yield* SimEngine
        yield* engine.run(requestFor("pricing", "stress"))
        assert.strictEqual(received, 1)

        for (const listener of errors) {
          listener({ type: "error", message: "Simulated idle crash" })
        }

        const next = yield* engine.run(requestFor("pricing", "stress", { variant: "fixed" }))
        assert.strictEqual(next.vmKind, "browser-ts-worker")
        assert.strictEqual(received, 1)
        assert.strictEqual(spawned, 2)
      }).pipe(Effect.provide(layerBrowser(spawn, "/api/run", unreachable)), Effect.scoped)
    })
  )

  it.effect("tells a fresh worker that fails to start as a clean startup refusal, never a crash it didn't have", () =>
    withWorkers((inThreadWorker) => {
      const workers = respawningWorkers(inThreadWorker, { crashes: new Set([1]), next: blockedWorker })

      return Effect.gen(function* verify() {
        const engine = yield* SimEngine

        const crashed = failureOf(
          yield* Effect.exit(
            engine.run(requestFor("pricing", "stress", { source: `${policyTemplates.pricing.buggy}\n// one` }))
          )
        )

        assert.isTrue(Schema.is(SimFailed)(crashed) && isWorkerCrash(crashed))

        const refused = failureOf(
          yield* Effect.exit(
            engine.run(
              requestFor("pricing", "stress", { source: `${policyTemplates.pricing.fixed}\n// two`, engine: "ts" })
            )
          )
        )

        assert.instanceOf(refused, SimFailed)

        if (!Schema.is(SimFailed)(refused)) {
          return
        }

        assert.isFalse(isWorkerCrash(refused))
        assert.strictEqual(refused.message, NO_WORKER_FOR_EDIT)
        assert.isTrue(notExecuted(refused))
        const template = yield* engine.run(requestFor("pricing", "stress", { variant: "fixed" }))
        assert.strictEqual(template.vmKind, "browser-ts-inline")
        assert.isAtLeast(workers.spawned(), 2)
      }).pipe(Effect.provide(layerBrowser(workers.spawn, "/api/run", unreachable)), Effect.scoped)
    })
  )

  it.effect("closes every worker it made when the Layer ends", () =>
    withWorkers((inThreadWorker) => {
      const terminated: number[] = []
      let spawned = 0

      const spawn = (): WorkerPort => {
        spawned += 1
        const id = spawned
        const port = id === 1 ? respawningWorkers(inThreadWorker, { crashes: new Set([1]) }).spawn() : inThreadWorker()

        return {
          ...port,
          terminate: () => {
            terminated.push(id)
            port.terminate()
          },
        }
      }

      return Effect.gen(function* verify() {
        yield* Effect.gen(function* exerciseWorkers() {
          const engine = yield* SimEngine
          yield* Effect.exit(engine.run(requestFor("pricing", "stress")))
          yield* engine.run(requestFor("pricing", "stress"))
        }).pipe(Effect.provide(layerBrowser(spawn, "/api/run", unreachable)), Effect.scoped)
        assert.strictEqual(spawned, 2)
        assert.sameMembers([...new Set(terminated)], [1, 2])
      })
    })
  )
})

describe("injectLoop", () => {
  it("puts the loop right after the line that opens a multi-line signature's body", () => {
    for (const domain of ["pricing", "order-risk", "rate-limiter", "cloud-sla"] as const) {
      for (const variant of ["buggy", "fixed"] as const) {
        const source = policyTemplates[domain][variant]
        const lines = source.split("\n")

        const opens =
          lines.findIndex((line) => line.startsWith("export default function")) +
          lines
            .slice(lines.findIndex((line) => line.startsWith("export default function")))
            .findIndex((line) => /\{\s*$/u.test(line))

        const injected = injectLoop(source).split("\n")
        assert.strictEqual(injected[opens + 1], INJECTED_LOOP, `${domain} ${variant}`)
        assert.deepStrictEqual(
          [...injected.slice(0, opens + 1), ...injected.slice(opens + 2)],
          lines,
          `${domain} ${variant}`
        )
      }
    }
  })

  it("balances inline object types spread over several lines of parameters", () => {
    const source = [
      "export default function policy(",
      "  cart: {",
      "    listPrice: number",
      "    tags: { [key: string]: string }",
      "  },",
      "  params: { maxDiscountPct: number }",
      ") {",
      "  return { invoice: cart.listPrice }",
      "}",
    ].join("\n")

    assert.strictEqual(injectLoop(source), loopAfter(source, 7))
  })

  it("skips an inline object return type to the body's own brace", () => {
    const source = [
      "export default function policy(cart: { qty: number }, params: Params): {",
      "  invoice: number",
      "  notes: Array<{ text: string }>",
      "} {",
      "  return { invoice: cart.qty, notes: [] }",
      "}",
    ].join("\n")

    assert.strictEqual(injectLoop(source), loopAfter(source, 4))
    const oneLine = "export default function policy(x: number): { y: number } { return { y: x } }"
    assert.strictEqual(
      injectLoop(oneLine),
      `export default function policy(x: number): { y: number } {\n${INJECTED_LOOP}\n return { y: x } }`
    )
  })

  it("reads generics, unions, function types and a nameless function, and keeps a trailing comment on its line", () => {
    const source = [
      "export default function <T extends { id: string } = Item>(",
      "  items: ReadonlyArray<T>, pick: (item: T) => boolean",
      "): Map<string, { total: number }> | null { // the body",
      "  return null",
      "}",
    ].join("\n")

    assert.strictEqual(injectLoop(source), loopAfter(source, 3))
  })

  it("never reads a brace in a comment or a string as code", () => {
    const source = [
      "// export default function decoy() {",
      "/* export default function also() { */",
      'const label = "export default function fake() {"',
      "export default function policy(",
      `  note = \`{ \${"}"} }\`, // a ) and a {`,
      '  sep: string = ")"',
      ") {",
      "  return note",
      "}",
    ].join("\n")

    assert.strictEqual(policyBodyOpen(source), source.indexOf(") {\n  return") + 2)
    assert.strictEqual(injectLoop(source), loopAfter(source, 7))
  })

  it("reads a parameter type whose member shares a name with Object.prototype's own", () => {
    for (const member of [
      "toString(): string",
      "constructor: number",
      "valueOf(): number",
      "hasOwnProperty: boolean",
    ]) {
      const source = `export default function policy(x: { ${member} }) { return 1 }`
      assert.strictEqual(policyBodyOpen(source), source.indexOf(") {") + 2, member)
      assert.strictEqual(
        injectLoop(source),
        `${source.slice(0, source.indexOf(") {") + 3)}\n${INJECTED_LOOP}\n return 1 }`,
        member
      )
    }
  })

  it("injects the loop even when its text already sits in a comment, and only once into the body", () => {
    const source = [
      "// while (true) {} // injected: never returns",
      "export default function policy(x: number) {",
      `  /* ${INJECTED_LOOP.trim()} */`,
      "  return x",
      "}",
    ].join("\n")

    const injected = injectLoop(source)
    assert.strictEqual(injected, loopAfter(source, 2))
    assert.strictEqual(injectLoop(injected), injected)

    const later = [
      "export default function policy(x: number) {",
      "  const y = x",
      INJECTED_LOOP,
      "  return y",
      "}",
    ].join("\n")

    assert.strictEqual(injectLoop(later), loopAfter(later, 1))
  })

  it("returns a source whose body it can't find unchanged, instead of corrupting it", () => {
    for (const source of [
      "export default function policy(cart: Cart",
      "export default function policy(cart: Cart): {",
      "function policy(cart: Cart) { return 1 }",
      "export default (cart: Cart) => ({ invoice: 1 })",
      "export default function policy(cart: Cart) /* { */",
      "",
    ]) {
      assert.strictEqual(injectLoop(source), source, JSON.stringify(source))
    }
  })
})
