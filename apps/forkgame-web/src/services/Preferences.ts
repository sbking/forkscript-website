import { Context, Effect, Layer, Option, Schema } from "effect"

/** What Forkgame remembers between visits: whether sound is on, and the best solve of each built-in level. */
export const PlayerPreferences = Schema.Struct({
  sound: Schema.Boolean,
  progress: Schema.Record(Schema.String, Schema.Int),
})
export type PlayerPreferences = typeof PlayerPreferences.Type

export const defaultPreferences: PlayerPreferences = { sound: true, progress: {} }

const decodeSound = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Boolean))
const decodeProgress = Schema.decodeUnknownOption(Schema.fromJsonString(PlayerPreferences.fields.progress))

/** Preferences storage: `localStorage` in the browser (under the original Forkgame's keys), memory elsewhere. */
export class Preferences extends Context.Service<
  Preferences,
  {
    readonly load: Effect.Effect<PlayerPreferences>
    readonly save: (preferences: PlayerPreferences) => Effect.Effect<void>
  }
>()("@forkscript-website/forkgame-web/Preferences") {
  static readonly layerBrowser: Layer.Layer<Preferences> = Layer.sync(Preferences, () => {
    const read = (key: string) =>
      Effect.try(() => Option.fromNullishOr(globalThis.localStorage?.getItem(`forkgame.${key}`))).pipe(
        Effect.orElseSucceed(() => Option.none<string>())
      )
    // Private browsing or a full quota: the game still plays, it just forgets.
    const write = (key: string, value: string) =>
      Effect.try(() => globalThis.localStorage?.setItem(`forkgame.${key}`, value)).pipe(Effect.ignore())
    return Preferences.of({
      load: Effect.all([read("sound"), read("progress")]).pipe(
        Effect.map(([sound, progress]) => ({
          sound: Option.getOrElse(Option.flatMap(sound, decodeSound), () => defaultPreferences.sound),
          progress: Option.getOrElse(Option.flatMap(progress, decodeProgress), () => defaultPreferences.progress),
        }))
      ),
      save: ({ progress, sound }) =>
        Effect.all([write("sound", JSON.stringify(sound)), write("progress", JSON.stringify(progress))], {
          discard: true,
        }),
    })
  })

  static readonly layerMemory = (initial: PlayerPreferences = defaultPreferences): Layer.Layer<Preferences> =>
    Layer.sync(Preferences, () => {
      let current = initial
      return Preferences.of({
        load: Effect.sync(() => current),
        save: (preferences) =>
          Effect.sync(() => {
            current = preferences
          }),
      })
    })
}
