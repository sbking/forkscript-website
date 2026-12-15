import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { defaultPreferences, Preferences } from "#services/preferences"

const storage = Effect.gen(function* isolatedStorage() {
  const entries = window.localStorage
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      entries.removeItem("forkgame.sound")
      entries.removeItem("forkgame.progress")
    })
  )

  return entries
})

describe("Preferences.layerBrowser", () => {
  it.effect("reads defaults on first visit and recovers damaged entries independently", () =>
    Effect.gen(function* readPreferences() {
      const entries = yield* storage
      const preferences = yield* Preferences
      assert.deepStrictEqual(yield* preferences.load, defaultPreferences)
      entries.setItem("forkgame.sound", "false")
      entries.setItem("forkgame.progress", "corrupted")
      assert.deepStrictEqual(yield* preferences.load, { sound: false, progress: {} })
      entries.setItem("forkgame.sound", "broken")
      entries.setItem("forkgame.progress", '{"first-step":5}')
      assert.deepStrictEqual(yield* preferences.load, { sound: true, progress: { "first-step": 5 } })
    }).pipe(Effect.provide(Preferences.layerBrowser))
  )

  it.effect("round-trips sound and progress through browser storage under ForkGame's keys", () =>
    Effect.gen(function* storePreferences() {
      const entries = yield* storage
      const preferences = yield* Preferences
      const next = { sound: false, progress: { "first-step": 5 } }
      yield* preferences.save(next)
      assert.deepStrictEqual(yield* preferences.load, next)
      assert.strictEqual(entries.getItem("forkgame.sound"), "false")
      assert.strictEqual(entries.getItem("forkgame.progress"), '{"first-step":5}')
    }).pipe(Effect.provide(Preferences.layerBrowser))
  )
})
