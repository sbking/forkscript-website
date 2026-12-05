import { assert, describe, it } from "@effect/vitest"
/**
 * The browser's engine when the server can't take an edit: a server without a working Rust runner refuses to run an
 * edited policy in its own process, and the page runs it in its own isolated TypeScript VM instead: the worker, here
 * a stand-in that serves the same `WorkerChannel` protocol in this thread. Any other answer from the API is the run's
 * real result and is never retried elsewhere.
 *
 * And the invariant under it all: an edited policy never runs on the page's main thread. Without a worker (no
 * `Worker`, or one that won't start), a bundled template still runs in the page, and an edit fails with a typed
 * `engine` failure instead.
 */
import {
  attachWorkerEndpoint,
  type WorkerEndpointPort,
  type WorkerPort,
  type WorkerPortEvent,
} from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Cause, Effect, Fiber, Option, Schema } from "effect"

import {
  browserSandboxUnavailable,
  confinementNote,
  confinementReason,
  elapsedReadout,
  engineIndicatorText,
  notExecuted,
  runtimeReadout,
  rustStatusOf,
  REPLY_LOST_NO_SANDBOX,
  sandboxReadout,
  stateImpactReadout,
  UNKNOWN_REPLY_LOST,
} from "../src/components/Bays.ts"
import { gateCaption, gateText, gateOf } from "../src/components/View.ts"
import { injectLoop, INJECTED_LOOP, policyBodyOpen, policyTemplates } from "../src/domain/Domains.ts"
import {
  API_REPLY_LOST_NO_WORKER,
  ApiReply,
  isReplyLost,
  isWorkerCrash,
  RUNNER_FAILED_NO_WORKER,
  RUST_API_UNREACHABLE,
  SimFailed,
  SimProtocol,
  type SimRequest,
} from "../src/domain/Sim.ts"
import { isReadyHandshake, NO_WORKER_FOR_EDIT, SimEngine } from "../src/services/SimEngine.ts"
import { editedPolicyRefused } from "../src/services/SimEngineServer.ts"
import { requestFor } from "./fixtures.ts"

const encodeReply = Schema.encodeEffect(Schema.fromJsonString(ApiReply))

type Listener = (event: WorkerPortEvent) => void

/**
 * A worker in this thread: `spawn` starts the TypeScript VM engine behind `attachWorkerEndpoint`, and each message
 * crosses between the two ports on a later macrotask, cloned, as a real worker's would. `terminate` stops it.
 */
const inThreadWorker = (): WorkerPort => {
  const toPage = new Set<Listener>()
  const toWorker = new Set<Listener>()
  const deliver = (listeners: Set<Listener>, data: unknown) =>
    setTimeout(() => {
      for (const listener of [...listeners]) listener({ type: "message", data: structuredClone(data) })
    }, 0)
  const workerPort: WorkerEndpointPort = {
    postMessage: (message) => void deliver(toPage, message),
    addEventListener: (_type, listener) => void toWorker.add(listener),
    removeEventListener: (_type, listener) => void toWorker.delete(listener),
  }
  const served = Effect.runFork(
    Effect.gen(function* () {
      const engine = yield* SimEngine
      yield* attachWorkerEndpoint(SimProtocol, { Run: (request) => engine.run(request) }, { port: workerPort })
      return yield* Effect.never
    }).pipe(Effect.scoped, Effect.provide(SimEngine.layerInline("browser-ts-worker")))
  )
  return {
    postMessage: (message) => void deliver(toWorker, message),
    terminate: () => void Effect.runFork(Fiber.interrupt(served)),
    addEventListener: (type, listener) => void (type === "message" && toPage.add(listener)),
    removeEventListener: (type, listener) => void (type === "message" && toPage.delete(listener)),
  }
}

const noWorker = null
const brokenWorker = (): WorkerPort => {
  throw new Error("blocked by the page's Content Security Policy")
}

/**
 * A worker that `new Worker` returned, then failed to start: as under a `worker-src 'none'` Content Security Policy,
 * the browser reports it with an async `error` event, and the worker never says it is ready.
 */
const blockedWorker = (): WorkerPort => {
  const errors = new Set<Listener>()
  setTimeout(() => {
    for (const listener of [...errors])
      listener({ type: "error", message: "Refused to create a worker (worker-src 'none')" })
  }, 0)
  return {
    postMessage: () => {},
    terminate: () => {},
    addEventListener: (type, listener) => void (type === "error" && errors.add(listener)),
    removeEventListener: (type, listener) => void (type === "error" && errors.delete(listener)),
  }
}

/**
 * A worker that starts and answers, until `crash()` arms it: then its next message from the page crashes it.
 * `armed` starts it armed: the worker says `Ready`, then crashes on the very first `Run` it receives.
 */
const crashableWorker = (options?: { readonly armed?: boolean }) => {
  let armed = options?.armed ?? false
  let received = 0
  const spawn = (): WorkerPort => {
    const port = inThreadWorker()
    const errors = new Set<Listener>()
    return {
      postMessage: (message) => {
        received++
        if (!armed) return port.postMessage(message)
        setTimeout(() => {
          for (const listener of [...errors]) listener({ type: "error", message: "Out of memory" })
        }, 0)
      },
      terminate: () => port.terminate(),
      addEventListener: (type, listener) =>
        type === "error" ? void errors.add(listener) : port.addEventListener(type, listener),
      removeEventListener: (type, listener) =>
        type === "error" ? void errors.delete(listener) : port.removeEventListener(type, listener),
    }
  }
  return { spawn, crash: () => void (armed = true), received: () => received }
}

/**
 * Workers that each serve runs normally, except the ones `crashes` names by spawn number (1 is the first): such a
 * worker says `Ready`, then crashes on the first message the page sends it. `spawned()` counts the workers made, and
 * `next` replaces what later spawns make (a worker that fails to start, say).
 */
const respawningWorkers = (options: { readonly crashes: ReadonlySet<number>; readonly next?: () => WorkerPort }) => {
  let spawned = 0
  let received = 0
  const spawn = (): WorkerPort => {
    spawned++
    if (!options.crashes.has(spawned)) {
      if (spawned > 1 && options.next !== undefined) return options.next()
      const port = inThreadWorker()
      return { ...port, postMessage: (message) => void (received++, port.postMessage(message)) }
    }
    const port = inThreadWorker()
    const errors = new Set<Listener>()
    return {
      postMessage: () => {
        received++
        setTimeout(() => {
          for (const listener of [...errors]) listener({ type: "error", message: "Out of memory" })
        }, 0)
      },
      terminate: () => port.terminate(),
      addEventListener: (type, listener) =>
        type === "error" ? void errors.add(listener) : port.addEventListener(type, listener),
      removeEventListener: (type, listener) =>
        type === "error" ? void errors.delete(listener) : port.removeEventListener(type, listener),
    }
  }
  return { spawn, spawned: () => spawned, received: () => received }
}

/**
 * Workers that each end before they ever say `Ready`, the way `ending` names: `messageerror` (a message the page
 * couldn't read), `error` (a script that failed to load), or a message outside the protocol. `calls()` counts the
 * `Call` messages the page posted to any of them, and `spawned()` the workers made.
 */
const unreadyWorkers = (ending: "messageerror" | "error" | "malformed") => {
  let spawned = 0
  let calls = 0
  const spawn = (): WorkerPort => {
    spawned++
    const listeners = { message: new Set<Listener>(), messageerror: new Set<Listener>(), error: new Set<Listener>() }
    setTimeout(() => {
      const [type, event]: readonly [keyof typeof listeners, WorkerPortEvent] =
        ending === "messageerror"
          ? ["messageerror", { type: "messageerror" }]
          : ending === "error"
            ? ["error", { type: "error", message: "Failed to load the worker script" }]
            : ["message", { type: "message", data: { _tag: "Bogus" } }]
      for (const listener of [...listeners[type]]) listener(event)
    }, 0)
    return {
      postMessage: (message) => {
        if (typeof message === "object" && message !== null && (message as { readonly _tag?: unknown })._tag === "Call")
          calls++
      },
      terminate: () => {},
      addEventListener: (type, listener) => void listeners[type].add(listener),
      removeEventListener: (type, listener) => void listeners[type].delete(listener),
    }
  }
  return { spawn, calls: () => calls, spawned: () => spawned }
}

/** The page's `fetch`, answering every call with `respond` for the test's Scope. */
const stubFetch = (respond: () => Promise<Response>) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const original = globalThis.fetch
      globalThis.fetch = (() => respond()) as typeof fetch
      return original
    }),
    (original) =>
      Effect.sync(() => {
        globalThis.fetch = original
      })
  )

/**
 * How the API answers when it gives no reply the page can read: never (an aborted `api/run`), a body cut short partway
 * through, an error status, or a body that isn't a reply at all.
 */
type LostReply = "unreachable" | "truncated" | "http-502" | "not-json"

/** A sent request's lost replies: each reached the server, or may have, and none told the page what happened. */
const lostReplies = ["unreachable", "truncated", "http-502", "not-json"] as const

const lostResponse = (lost: Exclude<LostReply, "unreachable">, request: SimRequest): Effect.Effect<Response> =>
  Effect.map(
    encodeReply(editedPolicyRefused(request, "The Rust runner failed (Hung)", true, true)).pipe(Effect.orDie),
    (full) =>
      lost === "truncated"
        ? new Response(full.slice(0, Math.floor(full.length / 2)), {
            status: 200,
            headers: { "content-type": "application/json" },
          })
        : lost === "http-502"
          ? new Response("Bad Gateway", { status: 502 })
          : new Response("<html>upstream error</html>", { status: 200, headers: { "content-type": "text/html" } })
  )

/**
 * Runs `request` on the browser engine with `spawn`, the API answering `reply` (or a reply the page can't read: see
 * `LostReply`) and counting the calls it got.
 */
const runAgainst = (
  request: SimRequest,
  reply: ApiReply | LostReply,
  spawn: (() => WorkerPort) | null = inThreadWorker
) =>
  Effect.gen(function* () {
    const body = typeof reply === "string" ? null : yield* encodeReply(reply)
    const lost = reply === "unreachable" || typeof reply !== "string" ? null : yield* lostResponse(reply, request)
    let calls = 0
    const original = globalThis.fetch
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        globalThis.fetch = (() => {
          calls++
          return lost !== null
            ? Promise.resolve(lost.clone())
            : body === null
              ? Promise.reject(new TypeError("Failed to fetch"))
              : Promise.resolve(new Response(body, { status: 200, headers: { "content-type": "application/json" } }))
        }) as typeof fetch
      }),
      () =>
        Effect.sync(() => {
          globalThis.fetch = original
        })
    )
    const engine = yield* SimEngine
    const result = yield* Effect.exit(engine.run(request))
    return { result, calls: () => calls }
  }).pipe(Effect.provide(SimEngine.layerBrowser(spawn, "/api/run")), Effect.scoped)

const failureOf = <A>(result: { readonly _tag: string; readonly cause?: Cause.Cause<A> }) =>
  result._tag === "Failure" && result.cause !== undefined
    ? Option.getOrUndefined(Cause.findErrorOption(result.cause))
    : undefined

describe("the browser engine", () => {
  const edited = `${policyTemplates.pricing.buggy}\n// reviewed`
  const refusal = (request: SimRequest) =>
    editedPolicyRefused(request, "The Rust runner isn't built on this server", false)

  it.effect(
    "runs an edit the server refused for want of a Rust runner in the isolated worker, and says so",
    () =>
      Effect.gen(function* () {
        const request = requestFor("pricing", "stress", { source: edited })
        const { calls, result } = yield* runAgainst(request, refusal(request))
        assert.strictEqual(calls(), 1)
        assert.isTrue(result._tag === "Success")
        if (result._tag !== "Success") return
        const run = result.value
        assert.strictEqual(run.vmKind, "browser-ts-worker")
        assert.strictEqual(run.fallback, "Rust runner unavailable on server · ran the Browser TS Worker")
        assert.strictEqual(run.report.mode, "stress")
        if (run.report.mode === "stress") assert.lengthOf(run.report.scenarios, 50)
      }),
    { timeout: 30_000 }
  )

  it.effect(
    "confines an injected loop there too, at the stress budget",
    () =>
      Effect.gen(function* () {
        const request = requestFor("pricing", "stress", { source: injectLoop(policyTemplates.pricing.buggy) })
        const { result } = yield* runAgainst(request, refusal(request))
        const failure = failureOf(result)
        assert.instanceOf(failure, SimFailed)
        assert.strictEqual(failure?.reason, "timeout")
        assert.strictEqual(failure?.vmKind, "browser-ts-worker")
        assert.strictEqual(failure?.timeoutMs, 450)
        // The failure says where it ran, as a run would.
        assert.strictEqual(failure?.fallback, "Rust runner unavailable on server · ran the Browser TS Worker")
      }),
    { timeout: 30_000 }
  )

  describe("when the server's API never answers", () => {
    it.effect(
      "validates a broken draft in the worker, and the failure carries the fallback note",
      () =>
        Effect.gen(function* () {
          const request = requestFor("pricing", "stress", { source: "export default function (" })
          const { calls, result } = yield* runAgainst(request, "unreachable")
          assert.strictEqual(calls(), 1)
          const failure = failureOf(result)
          assert.instanceOf(failure, SimFailed)
          assert.strictEqual(failure?.reason, "compile")
          assert.strictEqual(failure?.vmKind, "browser-ts-worker")
          assert.strictEqual(failure?.fallback, "Rust API unreachable · ran the Browser TS Worker")
          // Nothing claims the host has no Rust runner.
          assert.isFalse(failure?.rustAvailable)
        }),
      { timeout: 30_000 }
    )

    it.effect(
      "runs a good draft in the worker, with the same note on the run",
      () =>
        Effect.gen(function* () {
          const request = requestFor("pricing", "stress", { source: edited })
          const { result } = yield* runAgainst(request, "unreachable")
          assert.isTrue(result._tag === "Success")
          if (result._tag === "Success") {
            assert.strictEqual(result.value.vmKind, "browser-ts-worker")
            assert.strictEqual(result.value.fallback, "Rust API unreachable · ran the Browser TS Worker")
          }
        }),
      { timeout: 30_000 }
    )

    it.effect(
      "runs a bundled template in the page without a worker, and names the page, not a sandbox",
      () =>
        Effect.gen(function* () {
          const request = requestFor("pricing", "stress")
          const { result } = yield* runAgainst(request, "unreachable", noWorker)
          assert.isTrue(result._tag === "Success")
          if (result._tag === "Success") {
            assert.strictEqual(result.value.vmKind, "browser-ts-inline")
            assert.strictEqual(
              result.value.fallback,
              "Rust API unreachable · ran the in-browser TS fallback (no Worker)"
            )
          }
        }),
      { timeout: 30_000 }
    )

    for (const [why, spawn] of [
      ["no Worker", noWorker],
      ["a Worker that won't start", brokenWorker],
    ] as const) {
      it.effect(`refuses an edit with ${why}, naming the quiet API, and says the sent edit may have run there`, () =>
        Effect.gen(function* () {
          const request = requestFor("pricing", "stress", { source: "export default function (" })
          const { calls, result } = yield* runAgainst(request, "unreachable", spawn)
          assert.strictEqual(calls(), 1)
          const failure = failureOf(result)
          assert.instanceOf(failure, SimFailed)
          assert.strictEqual(failure?.reason, "engine")
          // The request went out: the page can't tell a refused connection from one dropped after the server took it.
          assert.strictEqual(failure?.message, API_REPLY_LOST_NO_WORKER)
          assert.isTrue(failure?.mayHaveExecuted)
          assert.strictEqual(failure?.elapsedMs, 0)
          // Why it came to the browser, and nothing more: no "ran" part.
          assert.strictEqual(failure?.fallback, RUST_API_UNREACHABLE)
          assert.notInclude(failure?.fallback ?? "", "ran")
        })
      )
    }
  })

  describe("a worker that fails to start after it was created (an async crash before it ever answered)", () => {
    it.effect(
      "runs a bundled template in the page, keeping why the API didn't take it",
      () =>
        Effect.gen(function* () {
          const request = requestFor("pricing", "stress")
          const { calls, result } = yield* runAgainst(request, "unreachable", blockedWorker)
          assert.strictEqual(calls(), 1)
          assert.isTrue(result._tag === "Success")
          if (result._tag !== "Success") return
          assert.strictEqual(result.value.vmKind, "browser-ts-inline")
          assert.strictEqual(result.value.fallback, "Rust API unreachable · ran the in-browser TS fallback (no Worker)")
        }),
      { timeout: 30_000 }
    )

    it.effect(
      "refuses an edit, never runs it on the main thread, and keeps the quiet API as its fallback",
      () =>
        Effect.gen(function* () {
          const request = requestFor("pricing", "stress", { source: injectLoop(policyTemplates.pricing.buggy) })
          const { calls, result } = yield* runAgainst(request, "unreachable", blockedWorker)
          assert.strictEqual(calls(), 1)
          const failure = failureOf(result)
          assert.instanceOf(failure, SimFailed)
          assert.strictEqual(failure?.reason, "engine")
          // Sent to the API first, so it may have run on the server: never told as an edit that wasn't run.
          assert.strictEqual(failure?.message, API_REPLY_LOST_NO_WORKER)
          assert.isTrue(failure?.mayHaveExecuted)
          assert.strictEqual(failure?.vmKind, "rust-native")
          assert.strictEqual(failure?.elapsedMs, 0)
          assert.strictEqual(failure?.fallback, RUST_API_UNREACHABLE)
        }),
      { timeout: 30_000 }
    )

    it.effect(
      "refuses an edit asked of the TS VM the same way, with no fallback note to keep",
      () =>
        Effect.gen(function* () {
          const request = requestFor("pricing", "stress", { source: edited, engine: "ts" })
          const { calls, result } = yield* runAgainst(request, "unreachable", blockedWorker)
          assert.strictEqual(calls(), 0)
          const failure = failureOf(result)
          assert.strictEqual(failure?.reason, "engine")
          assert.strictEqual(failure?.message, NO_WORKER_FOR_EDIT)
          assert.isUndefined(failure?.fallback)
        }),
      { timeout: 30_000 }
    )

    it.effect(
      "reports a crash after the worker answered as the worker failing, keeping the fallback note",
      () => {
        const worker = crashableWorker()
        return Effect.gen(function* () {
          const original = globalThis.fetch
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              globalThis.fetch = (() => Promise.reject(new TypeError("Failed to fetch"))) as typeof fetch
            }),
            () =>
              Effect.sync(() => {
                globalThis.fetch = original
              })
          )
          const engine = yield* SimEngine
          const first = yield* engine.run(requestFor("pricing", "stress"))
          assert.strictEqual(first.vmKind, "browser-ts-worker")
          worker.crash()
          // A template now: were this taken for a sandbox that never started, it would quietly run in the page.
          const result = yield* Effect.exit(engine.run(requestFor("pricing", "stress", { variant: "fixed" })))
          const failure = failureOf(result)
          assert.instanceOf(failure, SimFailed)
          assert.strictEqual(failure?.reason, "engine")
          assert.strictEqual(failure?.vmKind, "browser-ts-worker")
          assert.match(failure?.message ?? "", /^The simulation worker failed: /)
          assert.strictEqual(failure?.fallback, RUST_API_UNREACHABLE)
          if (failure === undefined) return
          assert.isTrue(isWorkerCrash(failure))
          // Inspect Engine tells it as the crash it was, in the crash's own words: the sandbox had started.
          const shown = { run: null, failure, waiting: false }
          assert.strictEqual(rustStatusOf(shown, "rust"), "unreachable")
          const note = runtimeReadout(shown, "unreachable").note
          assert.strictEqual(
            note,
            "No usable simulation report came back from the server, and the browser sandbox crashed: Out of memory"
          )
          assert.notInclude(note, "could not start an isolated sandbox")
          assert.isFalse(browserSandboxUnavailable(shown, true))
        }).pipe(Effect.provide(SimEngine.layerBrowser(worker.spawn, "/api/run")), Effect.scoped)
      },
      { timeout: 30_000 }
    )
  })

  describe("a worker that ends before it ever says Ready (any terminal channel error is a startup failure)", () => {
    for (const ending of ["messageerror", "error", "malformed"] as const) {
      for (const lost of lostReplies) {
        it.effect(
          `${ending} before Ready, ${lost} api/run: an edit keeps the server's unreadable reply, and no Run is posted`,
          () => {
            const workers = unreadyWorkers(ending)
            return Effect.gen(function* () {
              const request = requestFor("pricing", "stress", { source: edited })
              const { calls, result } = yield* runAgainst(request, lost, workers.spawn)
              assert.strictEqual(calls(), 1)
              // The page never sent the worker a call: the channel waits for `Ready`, which never came.
              assert.strictEqual(workers.calls(), 0)
              assert.isAtLeast(workers.spawned(), 1)
              const failure = failureOf(result)
              assert.instanceOf(failure, SimFailed)
              if (!(failure instanceof SimFailed)) return
              // Never credited to the unready worker: the outcome is still the server's reply that never came back.
              assert.strictEqual(failure.reason, "engine")
              assert.strictEqual(failure.message, API_REPLY_LOST_NO_WORKER)
              assert.isTrue(failure.mayHaveExecuted)
              assert.strictEqual(failure.vmKind, "rust-native")
              assert.strictEqual(failure.fallback, RUST_API_UNREACHABLE)
              assert.isFalse(isWorkerCrash(failure))
              assert.isTrue(isReplyLost(failure))
              assert.strictEqual(confinementReason(failure), "Server reply unreadable")
              assert.strictEqual(stateImpactReadout(failure), UNKNOWN_REPLY_LOST)
              assert.notMatch(confinementNote(failure), /browser sandbox took the run|crashed/)
              const shown = { run: null, failure, waiting: false }
              const readout = runtimeReadout(shown, rustStatusOf(shown, "rust"), true)
              assert.strictEqual(readout.note, REPLY_LOST_NO_SANDBOX)
              assert.notMatch(`${readout.active} ${readout.note}`, /sandbox crashed|took the run/)
            })
          },
          { timeout: 30_000 }
        )
      }

      it.effect(
        `${ending} before Ready, HTTP 502: a bundled template runs in the page, never told as a crash`,
        () => {
          const workers = unreadyWorkers(ending)
          return Effect.gen(function* () {
            const { result } = yield* runAgainst(requestFor("pricing", "stress"), "http-502", workers.spawn)
            assert.strictEqual(workers.calls(), 0)
            assert.isTrue(result._tag === "Success")
            if (result._tag !== "Success") return
            assert.strictEqual(result.value.vmKind, "browser-ts-inline")
            assert.strictEqual(
              result.value.fallback,
              "Rust API unreachable · ran the in-browser TS fallback (no Worker)"
            )
          })
        },
        { timeout: 30_000 }
      )
    }

    it.effect(
      "an edit asked of the TS VM, with a worker that ends before Ready, is refused as not started",
      () => {
        const workers = unreadyWorkers("messageerror")
        return Effect.gen(function* () {
          const request = requestFor("pricing", "stress", { source: edited, engine: "ts" })
          const { calls, result } = yield* runAgainst(request, "http-502", workers.spawn)
          assert.strictEqual(calls(), 0)
          assert.strictEqual(workers.calls(), 0)
          const failure = failureOf(result)
          assert.strictEqual(failure?.reason, "engine")
          assert.strictEqual(failure?.message, NO_WORKER_FOR_EDIT)
          assert.isUndefined(failure?.mayHaveExecuted)
          if (failure !== undefined) assert.isFalse(isWorkerCrash(failure))
        })
      },
      { timeout: 30_000 }
    )
  })

  describe("when the server's API gives no usable report and a working sandbox takes the run", () => {
    for (const lost of lostReplies) {
      it.effect(
        `${lost}: Inspect Engine says no usable report came back, and the run executed in the sandbox`,
        () =>
          Effect.gen(function* () {
            const { result } = yield* runAgainst(requestFor("pricing", "stress"), lost)
            assert.isTrue(result._tag === "Success")
            if (result._tag !== "Success") return
            assert.strictEqual(result.value.vmKind, "browser-ts-worker")
            const shown = { run: result.value, failure: null, waiting: false }
            assert.strictEqual(
              runtimeReadout(shown, rustStatusOf(shown, "rust"), true).note,
              "No usable simulation report came back from the server, so this run executed locally in an isolated browser sandbox."
            )
          }),
        { timeout: 30_000 }
      )
    }
  })

  describe("a worker that said Ready, then crashed on its very first Run (the API unreachable)", () => {
    const crashOnFirstRun = (request: SimRequest) => {
      const worker = crashableWorker({ armed: true })
      return Effect.gen(function* () {
        const original = globalThis.fetch
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            globalThis.fetch = (() => Promise.reject(new TypeError("Failed to fetch"))) as typeof fetch
          }),
          () =>
            Effect.sync(() => {
              globalThis.fetch = original
            })
        )
        const engine = yield* SimEngine
        const result = yield* Effect.exit(engine.run(request))
        return { failure: failureOf(result), received: worker.received() }
      }).pipe(Effect.provide(SimEngine.layerBrowser(worker.spawn, "/api/run")), Effect.scoped)
    }

    for (const [what, request] of [
      ["a bundled template", requestFor("pricing", "stress")],
      ["an edit", requestFor("pricing", "stress", { source: edited })],
    ] as const) {
      it.effect(
        `reports ${what} as a crash in a started sandbox, never a sandbox that refused to start`,
        () =>
          Effect.gen(function* () {
            const { failure, received } = yield* crashOnFirstRun(request)
            // The worker received exactly one message, the first Run, and died before answering it.
            assert.strictEqual(received, 1)
            assert.instanceOf(failure, SimFailed)
            if (!(failure instanceof SimFailed)) return
            assert.strictEqual(failure.reason, "engine")
            assert.strictEqual(failure.vmKind, "browser-ts-worker")
            assert.match(failure.message, /^The simulation worker failed: /)
            assert.notStrictEqual(failure.message, NO_WORKER_FOR_EDIT)
            assert.strictEqual(failure.fallback, RUST_API_UNREACHABLE)
            assert.isTrue(isWorkerCrash(failure))
            // The run started: it is never read as not executed, though no time came back with it.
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
              assert.notMatch(text, /Execution did not start|Not executed/, text)
            }
            assert.isFalse(browserSandboxUnavailable(shown, true))
          }),
        { timeout: 30_000 }
      )
    }

    it("recognizes only the channel's Ready handshake", () => {
      assert.isTrue(isReadyHandshake({ _tag: "Ready" }))
      for (const data of [null, undefined, "Ready", { _tag: "Success", id: 1, value: null }, { ready: true }]) {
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
        Effect.gen(function* () {
          const request = requestFor("pricing", "stress", { source: injectLoop(policyTemplates.pricing.buggy) })
          const { calls, result } = yield* runAgainst(request, refusal(request), spawn)
          assert.strictEqual(calls(), 1)
          const failure = failureOf(result)
          assert.instanceOf(failure, SimFailed)
          // Refused before it ran: no time on the clock, so it can't have been the loop's timeout that stopped it.
          assert.strictEqual(failure?.reason, "engine")
          assert.strictEqual(failure?.message, NO_WORKER_FOR_EDIT)
          assert.strictEqual(failure?.elapsedMs, 0)
          assert.notStrictEqual(failure?.vmKind, "browser-ts-inline")
        })
      )

      it.effect(`refuses an edit asked of the TS VM, with ${why}, without calling the API`, () =>
        Effect.gen(function* () {
          const request = requestFor("pricing", "stress", { source: edited, engine: "ts" })
          const { calls, result } = yield* runAgainst(request, refusal(request), spawn)
          assert.strictEqual(calls(), 0)
          assert.strictEqual(failureOf(result)?.reason, "engine")
        })
      )

      it.effect(
        `still runs a bundled template in the page, with ${why}`,
        () =>
          Effect.gen(function* () {
            const request = requestFor("pricing", "stress", { engine: "ts" })
            const { result } = yield* runAgainst(request, refusal(request), spawn)
            assert.isTrue(result._tag === "Success")
            if (result._tag === "Success") assert.strictEqual(result.value.vmKind, "browser-ts-inline")
          }),
        { timeout: 30_000 }
      )
    }
  })

  it.effect("keeps the API's real failures: a timeout on the Rust VM is not run again in the page", () =>
    Effect.gen(function* () {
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
      // It ran where it was asked to: no fallback note crosses the API.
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
    // The elapsed time stays 0: the server has none it can vouch for.
    assert.strictEqual(refusal(true).elapsedMs, 0)
  })

  for (const [why, spawn] of [
    ["no Worker", noWorker],
    ["a Worker that throws", brokenWorker],
    ["a Worker that never starts", blockedWorker],
  ] as const) {
    it.effect(
      `keeps the mark with ${why}: never "Execution did not start" or "Not executed"`,
      () =>
        Effect.gen(function* () {
          const { calls, result } = yield* runAgainst(request, refusal(true), spawn)
          assert.strictEqual(calls(), 1)
          const failure = failureOf(result)
          assert.instanceOf(failure, SimFailed)
          if (!(failure instanceof SimFailed)) return
          assert.strictEqual(failure.reason, "engine")
          assert.isTrue(failure.mayHaveExecuted)
          assert.strictEqual(failure.elapsedMs, 0)
          // It may have run in the Rust runner's process, and nowhere else.
          assert.strictEqual(failure.vmKind, "rust-native")
          assert.strictEqual(failure.message, RUNNER_FAILED_NO_WORKER)
          assert.isFalse(notExecuted(failure))
          const shown = { run: null, failure, waiting: false }
          const readout = runtimeReadout(shown, rustStatusOf(shown, "rust"), spawn === noWorker ? false : true)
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
            assert.notMatch(text, /Execution did not start|Not executed/, text)
          }
          assert.isTrue(browserSandboxUnavailable(shown, true))
        }),
      { timeout: 30_000 }
    )
  }

  it.effect(
    "without the mark, the same refusal with no Worker still reads as never started",
    () =>
      Effect.gen(function* () {
        const { result } = yield* runAgainst(request, refusal(false), noWorker)
        const failure = failureOf(result)
        assert.instanceOf(failure, SimFailed)
        if (!(failure instanceof SimFailed)) return
        assert.isUndefined(failure.mayHaveExecuted)
        assert.strictEqual(failure.message, NO_WORKER_FOR_EDIT)
        assert.isTrue(notExecuted(failure))
        assert.strictEqual(stateImpactReadout(failure), "Execution did not start")
      }),
    { timeout: 30_000 }
  )

  it.effect(
    "with a working Worker, runs the edit there: the mark never reaches the page",
    () =>
      Effect.gen(function* () {
        const fixed = requestFor("pricing", "stress", { source: `${policyTemplates.pricing.fixed}\n// reviewed` })
        const reply = editedPolicyRefused(fixed, "The Rust runner failed (ExitedAbnormally)", false, true)
        const { result } = yield* runAgainst(fixed, reply)
        assert.strictEqual(result._tag, "Success")
        if (result._tag !== "Success") return
        assert.strictEqual(result.value.vmKind, "browser-ts-worker")
      }),
    { timeout: 30_000 }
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
          Effect.gen(function* () {
            const { calls, result } = yield* runAgainst(request, lost, spawn)
            assert.strictEqual(calls(), 1)
            const failure = failureOf(result)
            assert.instanceOf(failure, SimFailed)
            if (!(failure instanceof SimFailed)) return
            assert.strictEqual(failure.reason, "engine")
            assert.isTrue(failure.mayHaveExecuted)
            assert.isTrue(isReplyLost(failure))
            assert.strictEqual(failure.message, API_REPLY_LOST_NO_WORKER)
            assert.strictEqual(failure.fallback, RUST_API_UNREACHABLE)
            assert.strictEqual(failure.elapsedMs, 0)
            assert.isFalse(notExecuted(failure))
            const shown = { run: null, failure, waiting: false }
            const status = rustStatusOf(shown, "rust")
            // Whether the host has Rust stays unsaid: the server never answered in a way the page could read.
            assert.strictEqual(status, "unreachable")
            const readout = runtimeReadout(shown, status, spawn === noWorker ? false : true)
            assert.strictEqual(readout.active, "Active runtime: Unconfirmed (server reply unreadable)")
            assert.strictEqual(readout.note, REPLY_LOST_NO_SANDBOX)
            assert.strictEqual(engineIndicatorText(shown), "Ran on: unconfirmed · No report returned")
            assert.strictEqual(stateImpactReadout(failure), UNKNOWN_REPLY_LOST)
            assert.strictEqual(stateImpactReadout(failure), "Unknown (server reply unreadable)")
            assert.strictEqual(elapsedReadout(failure), "No report returned")
            assert.strictEqual(sandboxReadout(failure), "Server (unconfirmed)")
            assert.match(confinementNote(failure), /may have run there\. No report was returned\.$/)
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
              assert.notMatch(text, /Execution did not start|Not executed|not run|Rust runner failed/, text)
            }
            assert.isTrue(browserSandboxUnavailable(shown, true))
          }),
        { timeout: 30_000 }
      )
    }
  }

  it.effect(
    "with a working Worker, runs the edit there after a truncated reply: the mark never reaches the page",
    () =>
      Effect.gen(function* () {
        const fixed = requestFor("pricing", "stress", { source: `${policyTemplates.pricing.fixed}\n// reviewed` })
        const { calls, result } = yield* runAgainst(fixed, "truncated")
        assert.strictEqual(calls(), 1)
        assert.strictEqual(result._tag, "Success")
        if (result._tag !== "Success") return
        assert.strictEqual(result.value.vmKind, "browser-ts-worker")
        assert.strictEqual(result.value.fallback, "Rust API unreachable · ran the Browser TS Worker")
      }),
    { timeout: 30_000 }
  )

  it.effect(
    "runs a bundled template in the page after a truncated reply with no Worker: the server's own code",
    () =>
      Effect.gen(function* () {
        const { result } = yield* runAgainst(requestFor("pricing", "stress"), "truncated", noWorker)
        assert.strictEqual(result._tag, "Success")
        if (result._tag === "Success") assert.strictEqual(result.value.vmKind, "browser-ts-inline")
      }),
    { timeout: 30_000 }
  )

  it.effect(
    "an edit asked of the TS VM never reaches the API, so it carries no mark",
    () =>
      Effect.gen(function* () {
        const ts = requestFor("pricing", "stress", { source: injectLoop(policyTemplates.pricing.buggy), engine: "ts" })
        const { calls, result } = yield* runAgainst(ts, "truncated", noWorker)
        assert.strictEqual(calls(), 0)
        const failure = failureOf(result)
        assert.strictEqual(failure?.message, NO_WORKER_FOR_EDIT)
        assert.isUndefined(failure?.mayHaveExecuted)
        if (failure instanceof SimFailed) assert.isTrue(notExecuted(failure))
      }),
    { timeout: 30_000 }
  )
})

describe("a browser sandbox that died is replaced for the next run", () => {
  const unreachable = () => Promise.reject(new TypeError("Failed to fetch"))

  it.effect(
    "reports the crash for the run it took, then starts a fresh worker that answers the next run",
    () => {
      const workers = respawningWorkers({ crashes: new Set([1]) })
      return Effect.gen(function* () {
        yield* stubFetch(unreachable)
        const engine = yield* SimEngine
        // Edit #1: the worker said Ready, took the run, and crashed.
        const first = failureOf(
          yield* Effect.exit(
            engine.run(requestFor("pricing", "stress", { source: `${policyTemplates.pricing.buggy}\n// one` }))
          )
        )
        assert.instanceOf(first, SimFailed)
        if (!(first instanceof SimFailed)) return
        assert.isTrue(isWorkerCrash(first))
        assert.strictEqual(gateText(gateOf({ run: null, failure: first, waiting: false })), "SANDBOX STOPPED · CRASHED")
        assert.strictEqual(workers.spawned(), 1)
        // Edit #2: a fresh worker, never the dead one, runs it to a report.
        const second = yield* engine.run(
          requestFor("pricing", "stress", { source: `${policyTemplates.pricing.fixed}\n// two` })
        )
        assert.strictEqual(second.vmKind, "browser-ts-worker")
        assert.strictEqual(workers.spawned(), 2)
        assert.strictEqual(second.report.mode === "stress" ? second.report.violations : -1, 0)
        // And the fresh worker stays: a third run needs no other.
        yield* engine.run(requestFor("pricing", "stress", { variant: "fixed" }))
        assert.strictEqual(workers.spawned(), 2)
      }).pipe(Effect.provide(SimEngine.layerBrowser(workers.spawn, "/api/run")), Effect.scoped)
    },
    { timeout: 30_000 }
  )

  it.effect(
    "reports a crash for every run in flight on the dead worker, never a sandbox that refused to start",
    () => {
      const workers = respawningWorkers({ crashes: new Set([1]) })
      return Effect.gen(function* () {
        yield* stubFetch(unreachable)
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
          if (!(failure instanceof SimFailed)) return
          // Neither template quietly ran in the page: both runs died in a sandbox that had started.
          assert.isTrue(isWorkerCrash(failure), failure.message)
          assert.strictEqual(failure.vmKind, "browser-ts-worker")
        }
        const next = yield* engine.run(requestFor("pricing", "stress"))
        assert.strictEqual(next.vmKind, "browser-ts-worker")
        assert.strictEqual(workers.spawned(), 2)
      }).pipe(Effect.provide(SimEngine.layerBrowser(workers.spawn, "/api/run")), Effect.scoped)
    },
    { timeout: 30_000 }
  )

  it.effect(
    "never sends a run to a worker that crashed while idle: the next run goes to a fresh one",
    () => {
      // The first worker answers, then reports an uncaught error with nothing in flight.
      const first = inThreadWorker()
      const errors = new Set<Listener>()
      let received = 0
      let spawned = 0
      const spawn = (): WorkerPort => {
        spawned++
        if (spawned > 1) return inThreadWorker()
        return {
          postMessage: (message) => void (received++, first.postMessage(message)),
          terminate: () => first.terminate(),
          addEventListener: (type, listener) =>
            type === "error" ? void errors.add(listener) : first.addEventListener(type, listener),
          removeEventListener: (type, listener) =>
            type === "error" ? void errors.delete(listener) : first.removeEventListener(type, listener),
        }
      }
      return Effect.gen(function* () {
        yield* stubFetch(unreachable)
        const engine = yield* SimEngine
        yield* engine.run(requestFor("pricing", "stress"))
        assert.strictEqual(received, 1)
        for (const listener of [...errors]) listener({ type: "error", message: "Simulated idle crash" })
        // The run after it was never taken by the dead worker: it isn't a crash, and it runs to a report.
        const next = yield* engine.run(requestFor("pricing", "stress", { variant: "fixed" }))
        assert.strictEqual(next.vmKind, "browser-ts-worker")
        assert.strictEqual(received, 1)
        assert.strictEqual(spawned, 2)
      }).pipe(Effect.provide(SimEngine.layerBrowser(spawn, "/api/run")), Effect.scoped)
    },
    { timeout: 30_000 }
  )

  it.effect(
    "tells a fresh worker that fails to start as a clean startup refusal, never a crash it didn't have",
    () => {
      const workers = respawningWorkers({ crashes: new Set([1]), next: blockedWorker })
      return Effect.gen(function* () {
        yield* stubFetch(unreachable)
        const engine = yield* SimEngine
        const crashed = failureOf(
          yield* Effect.exit(
            engine.run(requestFor("pricing", "stress", { source: `${policyTemplates.pricing.buggy}\n// one` }))
          )
        )
        assert.isTrue(crashed instanceof SimFailed && isWorkerCrash(crashed))
        // The replacement never says Ready: the edit is refused, and a template runs in the page. (Asked of the TS VM,
        // so it never went to the API and can't have run on the server either.)
        const refused = failureOf(
          yield* Effect.exit(
            engine.run(
              requestFor("pricing", "stress", { source: `${policyTemplates.pricing.fixed}\n// two`, engine: "ts" })
            )
          )
        )
        assert.instanceOf(refused, SimFailed)
        if (!(refused instanceof SimFailed)) return
        assert.isFalse(isWorkerCrash(refused))
        assert.strictEqual(refused.message, NO_WORKER_FOR_EDIT)
        assert.isTrue(notExecuted(refused))
        const template = yield* engine.run(requestFor("pricing", "stress", { variant: "fixed" }))
        assert.strictEqual(template.vmKind, "browser-ts-inline")
        assert.isAtLeast(workers.spawned(), 2)
      }).pipe(Effect.provide(SimEngine.layerBrowser(workers.spawn, "/api/run")), Effect.scoped)
    },
    { timeout: 30_000 }
  )

  it.effect(
    "closes every worker it made when the Layer ends",
    () => {
      const terminated: Array<number> = []
      let spawned = 0
      const spawn = (): WorkerPort => {
        const id = ++spawned
        const port = id === 1 ? respawningWorkers({ crashes: new Set([1]) }).spawn() : inThreadWorker()
        return { ...port, terminate: () => (terminated.push(id), port.terminate()) }
      }
      return Effect.gen(function* () {
        yield* Effect.gen(function* () {
          yield* stubFetch(unreachable)
          const engine = yield* SimEngine
          yield* Effect.exit(engine.run(requestFor("pricing", "stress")))
          yield* engine.run(requestFor("pricing", "stress"))
        }).pipe(Effect.provide(SimEngine.layerBrowser(spawn, "/api/run")), Effect.scoped)
        assert.strictEqual(spawned, 2)
        assert.sameMembers([...new Set(terminated)], [1, 2])
      })
    },
    { timeout: 30_000 }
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
            .findIndex((line) => /\{\s*$/.test(line))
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

  /** The source with the loop on its own line right after line `after` (1-based). */
  const loopAfter = (source: string, after: number) => {
    const lines = source.split("\n")
    return [...lines.slice(0, after), INJECTED_LOOP, ...lines.slice(after)].join("\n")
  }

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
      '  note = `{ ${"}"} }`, // a ) and a {',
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
    // Pressed again: the body already starts with the loop, so nothing changes.
    assert.strictEqual(injectLoop(injected), injected)
    // A loop line elsewhere in the body is not the body's first statement.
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
