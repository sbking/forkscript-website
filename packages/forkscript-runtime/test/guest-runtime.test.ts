import { assert, describe, it } from "@effect/vitest"
import { Effect, Fiber, Predicate, Schema } from "effect"

import { Host, makeGuestRuntime } from "../src/guest-runtime.ts"
import { failureOf } from "./failure-of.ts"

const doubleFirst = ([n = 0]: readonly number[]) => Effect.succeed(n * 2)

const decodeToken = Schema.decodeUnknownEffect(Schema.String)

describe("GuestRuntime", () => {
  it.live("runs programs with bindings and host functions", () =>
    Effect.gen(function* runsWithBindings() {
      const runtime = makeGuestRuntime({
        globals: () => ({ double: Host.fn(doubleFirst, { type: "async" }) }),
      })

      assert.deepStrictEqual(
        yield* runtime.execute("return [await double(base), label]", { bindings: { base: 21, label: "x" } }),
        [42, "x"]
      )

      const error = yield* failureOf(runtime.execute("missing()"))

      assert.strictEqual(error._tag, "VmExecutionError")
    })
  )

  it.live("suspends a long-lived run and resumes its saved state", () =>
    Effect.gen(function* suspendsAndResumes() {
      let ready = false

      const runtime = makeGuestRuntime({
        globals: () => ({
          wait: Host.fn(() => (ready ? Effect.succeed(41) : Effect.never), { type: "async", idempotent: true }),
        }),
      })

      const program = runtime.program("const n = await wait(); return n + 1")
      const running = yield* Effect.forkChild(program.run())
      const suspended = yield* program.suspend()

      assert.strictEqual(suspended._tag, "Suspended")

      const outcome = yield* Fiber.join(running)

      assert.isTrue(Predicate.isTagged(outcome, "Suspended"))

      if (!Predicate.isTagged(outcome, "Suspended")) {
        return
      }

      ready = true
      const resumed = yield* runtime.resume(outcome.state).run()

      assert.strictEqual(resumed._tag, "Completed")
      assert.strictEqual(Predicate.isTagged(resumed, "Completed") ? resumed.value : undefined, 42)
    })
  )

  it.live("refuses state it can't resume with a VmSnapshotError", () =>
    Effect.gen(function* refusesForeignState() {
      const runtime = makeGuestRuntime()
      const error = yield* failureOf(runtime.resume(new TextEncoder().encode('{"not":"a snapshot"}')).run())

      assert.strictEqual(error._tag, "VmSnapshotError")
    })
  )

  it.live("seals continuations under a shared continuation key", () =>
    Effect.gen(function* sealsContinuations() {
      const key = "test key"

      const token = yield* makeGuestRuntime({ continuationKey: key })
        .execute(
          `
        const root = Fx.handle(() => Fx.perform("ask") * 2, { ask: (_, k) => ({ k }) })
        return root.k.toBytes().toBase64({ alphabet: "base64url", omitPadding: true })
      `
        )
        .pipe(Effect.flatMap(decodeToken), Effect.orDie)

      const wake = `return Fx.deserialize(Uint8Array.fromBase64(token, { alphabet: "base64url" })).resume(21)`
      const bindings = { token }

      assert.strictEqual(yield* makeGuestRuntime({ continuationKey: key }).execute(wake, { bindings }), 42)

      const foreign = yield* failureOf(makeGuestRuntime({ continuationKey: "other key" }).execute(wake, { bindings }))

      assert.strictEqual(foreign._tag, "VmExecutionError")
    })
  )
})
