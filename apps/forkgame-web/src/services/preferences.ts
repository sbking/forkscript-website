import { Context, Effect, Layer, Option, Schema } from "effect"

export const PlayerPreferencesSchema = Schema.Struct({
  sound: Schema.Boolean,
  progress: Schema.Record(Schema.String, Schema.Int),
})

export type PlayerPreferences = typeof PlayerPreferencesSchema.Type

export const defaultPreferences: PlayerPreferences = { sound: true, progress: {} }

const decodeSound = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Boolean))

const decodeProgress = Schema.decodeUnknownOption(Schema.fromJsonString(PlayerPreferencesSchema.fields.progress))

const read = (key: string) =>
  Effect.try(() => Option.fromNullishOr(globalThis.localStorage?.getItem(`forkgame.${key}`))).pipe(
    Effect.orElseSucceed(() => Option.none<string>())
  )

const write = (key: string, value: string) =>
  Effect.try(() => {
    globalThis.localStorage?.setItem(`forkgame.${key}`, value)
  }).pipe(Effect.ignore())

export class Preferences extends Context.Service<
  Preferences,
  {
    readonly load: Effect.Effect<PlayerPreferences>
    readonly save: (preferences: PlayerPreferences) => Effect.Effect<void>
  }
>()("@forkscript-website/forkgame-web/Preferences") {
  static readonly layerBrowser: Layer.Layer<Preferences> = Layer.sync(Preferences, () =>
    Preferences.of({
      load: Effect.all([read("sound"), read("progress")]).pipe(
        Effect.map(([sound, progress]) => ({
          sound: Option.getOrElse(sound.pipe(Option.flatMap(decodeSound)), () => defaultPreferences.sound),
          progress: Option.getOrElse(progress.pipe(Option.flatMap(decodeProgress)), () => defaultPreferences.progress),
        }))
      ),
      save: ({ progress, sound }) =>
        Effect.all([write("sound", JSON.stringify(sound)), write("progress", JSON.stringify(progress))], {
          discard: true,
        }),
    })
  )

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
