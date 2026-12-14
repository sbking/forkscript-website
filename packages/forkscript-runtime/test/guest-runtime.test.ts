import { assert, describe, it } from "@effect/vitest"
import { Cause, Deferred, Effect, Exit, Fiber, Predicate, Result, Schema } from "effect"

import { Host, makeGuestRuntime, settleRun } from "../src/guest-runtime.ts"
import { failureOf } from "./failure-of.ts"

const doubleFirst = ([n = 0]: readonly number[]) => Effect.succeed(n * 2)

const decodeToken = Schema.decodeUnknownEffect(Schema.String)

describe("GuestRuntime", () => {
  it.effect("enables native erasable TypeScript per runtime or per run and keeps JavaScript as the default", () =>
    Effect.gen(function* runsTypeScript() {
      const source = `
        interface Box<T> { value: T }
        type Count = Box<number>
        function read<T>(box: Box<T>): T { return box.value }
        const box: Count = { value: 42 as number } satisfies Count
        return read<number>(box)
      `

      const js = makeGuestRuntime()
      const ts = makeGuestRuntime({ typescript: true })

      assert.strictEqual((yield* failureOf(js.execute(source)))._tag, "VmExecutionError")
      assert.strictEqual(yield* ts.execute(source), 42)
      assert.strictEqual(yield* js.execute(source, { typescript: true }), 42)
      assert.strictEqual((yield* failureOf(ts.execute(source, { typescript: false })))._tag, "VmExecutionError")
      const outcome = yield* js.program(source, { typescript: true }).run()

      assert.strictEqual(Predicate.isTagged(outcome, "Completed") ? outcome.value : undefined, 42)
    })
  )

  it.effect("reports non-erasable declarations as unsupported syntax", () =>
    Effect.gen(function* refusesEnums() {
      const runtime = makeGuestRuntime({ typescript: true })
      const error = yield* failureOf(runtime.execute("enum Direction { Left, Right } return Direction.Left"))

      assert.strictEqual(error._tag, "VmExecutionError")
      assert.strictEqual(Predicate.isTagged(error, "VmExecutionError") ? error.kind : undefined, "UnsupportedSyntax")
    })
  )

  it.effect("copies typed arrays by kind and DataViews by the bytes in their view", () =>
    Effect.gen(function* copiesViews() {
      const seen: unknown[] = []
      const source = new Float64Array([1.25, 4])

      const runtime = makeGuestRuntime({
        globals: () => ({
          take: Host.fn((args: readonly unknown[]) => {
            seen.push(...args)

            return source
          }),
        }),
      })

      const result = yield* runtime.execute(`
        const buffer = new ArrayBuffer(8)
        const bytes = new Uint8Array(buffer)
        const view = new DataView(buffer, 2, 2)
        view.setUint16(0, 0x1234)
        const ints = new Int32Array([0, -500, 4000])
        const copy = take(bytes.subarray(2,4), view, ints.subarray(1), new Float64Array([0.5]))
        copy[1] += 1
        return [view.buffer === bytes.buffer, copy instanceof Float64Array, ...copy]
      `)

      assert.deepStrictEqual(result, [true, true, 1.25, 5])
      assert.deepStrictEqual(seen, [
        new Uint8Array([18, 52]),
        new Uint8Array([18, 52]),
        new Int32Array([-500, 4000]),
        new Float64Array([0.5]),
      ])
      assert.strictEqual(source[1], 4)
    })
  )

  it.effect("copies ArrayBuffers in both directions as bytes by default or as buffers on request", () =>
    Effect.gen(function* translatesBuffers() {
      for (const preserve of [false, true]) {
        const source = new Uint8Array([7, 9])
        const seen: unknown[] = []

        const runtime = makeGuestRuntime({
          translate: preserve ? { arrayBuffers: "preserve" } : undefined,
          globals: () => ({
            give: Host.fn(() => source.buffer),
            take: Host.fn(([data]: readonly unknown[]) => {
              seen.push(data)

              return null
            }),
          }),
        })

        const result = yield* runtime.execute(`
          const data = give()
          const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data
          bytes[0] = 6
          take(bytes.buffer)
          bytes[1] = 3
          return [data instanceof ArrayBuffer, data instanceof Uint8Array, ...bytes]
        `)

        assert.deepStrictEqual(result, [preserve, !preserve, 6, 3])
        const expected = new Uint8Array([6, 9])

        assert.deepStrictEqual(seen, [preserve ? expected.buffer : expected])
        assert.deepStrictEqual(source, new Uint8Array([7, 9]))
      }
    })
  )

  it.effect("forks the same captured object, array and shared typed-array views independently on each resume", () =>
    Effect.gen(function* isolatesWorlds() {
      const result = yield* makeGuestRuntime().execute(`
        return Fx.handle(() => {
          const state = { count: 10, path: [0], ints: new Int32Array([100]) }
          const alias = state.ints.subarray(0)
          const n = Fx.perform("choose")
          state.count += n
          state.path.push(n)
          alias[0] += n
          return [state.count, state.path, state.ints[0], alias.buffer === state.ints.buffer]
        }, { choose: (_, k) => [k.resume(1), k.resume(7), k.resume(1)] })
      `)

      assert.deepStrictEqual(result, [
        [11, [0, 1], 101, true],
        [17, [0, 7], 107, true],
        [11, [0, 1], 101, true],
      ])
    })
  )

  it.effect("dies with SchemaError when the trusted runner violates its result contract", () =>
    Effect.gen(function* rejectsMalformedRunnerEnvelopes() {
      const missing = { ok: true, value: 42, metadata: null } as const
      const malformed = { ok: false, error: { kind: "TypeError", message: "invalid" }, metadata: null } as const
      const truncated = { ok: true, value: "abc", valueTruncated: false, metadata: null } as const

      Reflect.deleteProperty(missing, "ok")
      Reflect.set(malformed.error, "message", 42)
      Reflect.set(truncated, "valueTruncated", "false")

      for (const envelope of [missing, malformed, truncated]) {
        const exit = yield* Effect.exit(settleRun(envelope))

        if (Exit.isSuccess(exit)) {
          assert.fail("A malformed envelope succeeded")
        }

        assert.isFalse(Cause.hasFails(exit.cause))
        const defect = Cause.findDefect(exit.cause)

        assert.isTrue(Result.isSuccess(defect) && Schema.isSchemaError(defect.success))
      }
    })
  )

  it.effect("keeps the blocking call key and path when suspension fails", () =>
    Effect.gen(function* reportsBlockingCall() {
      const entered = yield* Deferred.make<null>()
      const unblock = yield* Deferred.make<number>()

      const program = makeGuestRuntime({
        globals: () => ({
          wait: Host.fn(() => Deferred.succeed(entered, null).pipe(Effect.andThen(Deferred.await(unblock))), {
            type: "async",
          }),
        }),
      }).program("return await wait()")

      const driver = yield* Effect.forkChild(program.run())

      yield* Deferred.await(entered)
      const error = yield* failureOf(program.suspend())

      if (!Predicate.isTagged(error, "VmSuspendError")) {
        assert.fail(error.message)
      }

      assert.strictEqual(error.stage, "suspend")
      assert.strictEqual(error.running?.[0]?.path, "wait")
      assert.isNotEmpty(error.running?.[0]?.key)
      assert.instanceOf(error.cause, Error)
      yield* Deferred.succeed(unblock, 3)
      assert.strictEqual((yield* Fiber.join(driver))._tag, "Completed")
    })
  )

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
      assert.strictEqual(Predicate.isTagged(error, "VmSnapshotError") ? error.stage : undefined, "resume")
      assert.instanceOf(error.cause, Error)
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

      const tampered = yield* failureOf(
        makeGuestRuntime({ continuationKey: key }).execute(
          `
        const bytes = Uint8Array.fromBase64(token, { alphabet: "base64url" })
        bytes[Math.floor(bytes.length / 2)] ^= 1
        return Fx.deserialize(bytes).resume(21)
      `,
          { bindings }
        )
      )

      assert.strictEqual(tampered._tag, "VmExecutionError")
      assert.include(tampered.message, "authentication failed")
      assert.include(foreign.message, "authentication failed")
    })
  )
})
