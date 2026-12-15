import { assert, describe, it } from "@effect/vitest"
import { Effect, Random } from "effect"
import { TestClock } from "effect/testing"

import { bundledSource } from "#domain/bundled-source"
import { prepareProgram, prLineOf, wrapAwaits } from "#domain/source-transform"
import { hookNonce } from "#services/race-engine"

import { raceEngineSource } from "../src/guest/race.guest.bundle.ts"

describe("Source transformation", () => {
  it.effect("generates reproducible private names without accepting a guest's lookalike names", () =>
    Effect.gen(function* deterministicNames() {
      const instant = 123_456
      yield* TestClock.setTime(instant)
      const seed = "checkout"
      const generate = () => hookNonce.pipe(Random.withSeed(seed))
      const nonce = yield* generate()
      const input = "async (ctx) => await ctx.validateCart(1)"
      const original = prepareProgram(input, input, nonce)
      const same = prepareProgram(input, input, yield* generate())
      assert.deepStrictEqual(original, same)
      assert.isTrue(nonce.endsWith(instant.toString(36)))
      assert.notStrictEqual(nonce, yield* hookNonce.pipe(Random.withSeed("search")))
      yield* TestClock.adjust("1 millis")
      assert.notStrictEqual(nonce, yield* generate())
      const source = `const ${original.hookId} = 0, ${original.hookId}_ = 1`
      const factory = `async () => {const key="${original.hookKey}";return await Promise.resolve(key)}`
      const renamed = prepareProgram(source, factory, nonce)
      assert.notStrictEqual(renamed.hookId, original.hookId)
      assert.notStrictEqual(renamed.hookKey, original.hookKey)
      assert.notInclude(source, renamed.hookId)
      assert.notInclude(factory, renamed.hookKey)
      assert.include(renamed.program, `${renamed.hookId}.a(await Promise.resolve(key))`)
      assert.include(renamed.program, `__forkraceSetHookKey("${renamed.hookKey}")`)
    })
  )

  it("maps the handler line after the guest and its setup without shifting line 9", () => {
    const offset = raceEngineSource.split("\n").length + 1
    const count = bundledSource.checkout.buggy.trimEnd().split("\n").length
    assert.strictEqual(prLineOf(offset + 9, count), 9)
    assert.strictEqual(prLineOf(offset + 1, count), 1)
    assert.strictEqual(prLineOf(offset + count, count), count)
    assert.isNull(prLineOf(offset, count))
    assert.isNull(prLineOf(offset + count + 1, count))
  })

  it("leaves method names, comments, strings and regex literals unchanged", () => {
    const source = [
      "const obj={await() {return /await (x)/}}",
      "const text='await fake()'",
      "// await comment()",
      "await obj.await()",
    ].join("\n")

    assert.strictEqual(wrapAwaits(source, "probe"), source.replace("await obj.await()", "probe.a(await obj.await())"))
  })
})
