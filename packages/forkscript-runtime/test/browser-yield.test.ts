import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { installBrowserYieldShim } from "../src/browser-yield.ts"
import type { SetImmediate, YieldRealm } from "../src/browser-yield.ts"

const installedIn = (realm: YieldRealm): Effect.Effect<SetImmediate> =>
  realm.setImmediate === undefined
    ? Effect.die(new Error("The shim installed no setImmediate"))
    : Effect.succeed(realm.setImmediate)

describe("installBrowserYieldShim", () => {
  it("leaves a native setImmediate alone", () => {
    const native = globalThis.setImmediate

    assert.isFalse(installBrowserYieldShim())
    assert.strictEqual(globalThis.setImmediate, native)
  })

  it.live("installs a FIFO macrotask setImmediate where the realm has none, once", () =>
    Effect.gen(function* installsFifoShim() {
      const realm: YieldRealm = {}

      assert.isTrue(installBrowserYieldShim(realm))

      const installed = yield* installedIn(realm)

      assert.isFalse(installBrowserYieldShim(realm))
      assert.strictEqual(realm.setImmediate, installed)

      const order = yield* Effect.callback<readonly string[]>((resume) => {
        const seen: string[] = []

        installed((label) => {
          seen.push(String(label))
        }, "first")

        installed((label) => {
          seen.push(String(label))
          resume(Effect.succeed(seen))
        }, "second")

        queueMicrotask(() => {
          seen.push("microtask")
        })
      })

      assert.deepStrictEqual(order, ["microtask", "first", "second"])
    })
  )
})
