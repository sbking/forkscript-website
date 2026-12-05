import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { defaultPreferences, Preferences } from "../src/services/Preferences.ts"

const withLocalStorage = <A, E>(descriptor: PropertyDescriptor, effect: Effect.Effect<A, E>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage")
      Object.defineProperty(globalThis, "localStorage", { configurable: true, ...descriptor })
      return original
    }),
    () => effect,
    (original) =>
      Effect.sync(() => {
        if (original === undefined) Reflect.deleteProperty(globalThis, "localStorage")
        else Object.defineProperty(globalThis, "localStorage", original)
      })
  )

const deniedStorage: PropertyDescriptor = {
  get: () => {
    throw new DOMException("The operation is insecure.", "SecurityError")
  },
}

const memoryStorage = (entries: Map<string, string>): PropertyDescriptor => ({
  value: {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => void entries.set(key, value),
  },
})

describe("Preferences.layerBrowser", () => {
  it.effect("loads the defaults and saves nothing when the localStorage getter throws", () =>
    withLocalStorage(
      deniedStorage,
      Effect.gen(function* () {
        const preferences = yield* Preferences
        assert.deepStrictEqual(yield* preferences.load, defaultPreferences)
        yield* preferences.save({ sound: false, progress: { "level-1": 3 } })
        assert.deepStrictEqual(yield* preferences.load, defaultPreferences)
      }).pipe(Effect.provide(Preferences.layerBrowser))
    )
  )

  it.effect("round-trips sound and progress through working storage under Forkgame's keys", () => {
    const entries = new Map<string, string>()
    return withLocalStorage(
      memoryStorage(entries),
      Effect.gen(function* () {
        const preferences = yield* Preferences
        yield* preferences.save({ sound: false, progress: { "level-1": 3 } })
        assert.deepStrictEqual(yield* preferences.load, { sound: false, progress: { "level-1": 3 } })
        assert.deepStrictEqual([...entries.keys()].sort(), ["forkgame.progress", "forkgame.sound"])
      }).pipe(Effect.provide(Preferences.layerBrowser))
    )
  })
})
