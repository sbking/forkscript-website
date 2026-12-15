import { Context, Effect, Layer, Ref } from "effect"

export const soundKey = "forkcheck.sound"

interface StoragePreferences {
  readonly sound: Effect.Effect<boolean>
  readonly store: (enabled: boolean) => Effect.Effect<void>
}

export class Preferences extends Context.Service<Preferences, StoragePreferences>()(
  "@forkscript-website/forkcheck-web/Preferences"
) {
  static readonly layerBrowser = Layer.succeed(
    Preferences,
    Preferences.of({
      sound: Effect.try(() => globalThis.localStorage?.getItem(soundKey) !== "false").pipe(
        Effect.orElseSucceed(() => true)
      ),
      store: (enabled) =>
        Effect.try(() => {
          globalThis.localStorage?.setItem(soundKey, String(enabled))
        }).pipe(Effect.ignore),
    })
  )

  static readonly layerMemory = Layer.effect(
    Preferences,
    Effect.gen(function* memoryPreferences() {
      const sound = yield* Ref.make(true)

      return Preferences.of({ sound: Ref.get(sound), store: (enabled) => Ref.set(sound, enabled) })
    })
  )
}
