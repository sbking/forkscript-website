import { Context, Effect, Layer, Option, Ref, Schema } from "effect"

/**
 * What a visitor chose last time, kept between visits: the theme and the rhythm grid mode. The browser entry
 * provides `layerBrowser` (local storage), the server entry and the tests `layerMemory`, so the studio never reads
 * `localStorage` itself.
 */
import { RhythmGridMode, ThemeMode } from "#domain/StudioState"

export const THEME_STORAGE_KEY = "forkcheck-theme"
export const GRID_STORAGE_KEY = "forkcheck-rhythm-grid"

/** The saved choices. `null` is a choice never made, or one storage couldn't give back. */
export const StoredPreferences = Schema.Struct({
  theme: Schema.NullOr(ThemeMode),
  grid: Schema.NullOr(RhythmGridMode),
})
export type StoredPreferences = typeof StoredPreferences.Type

export const noStoredPreferences: StoredPreferences = { theme: null, grid: null }

export class Preferences extends Context.Service<
  Preferences,
  {
    /** The saved choices. Never fails: storage that throws, or holds something else, reads as nothing saved. */
    readonly load: Effect.Effect<StoredPreferences>
    /** Saves both choices. Never fails: storage that refuses them keeps nothing, and the next visit starts over. */
    readonly save: (preferences: { readonly theme: ThemeMode; readonly grid: RhythmGridMode }) => Effect.Effect<void>
  }
>()("@forkscript-website/forkcheck-web/Preferences") {
  /** `localStorage`, which can be missing, disabled or full. */
  static readonly layerBrowser: Layer.Layer<Preferences> = Layer.sync(Preferences, () => {
    const read = <A>(schema: Schema.Decoder<A>, key: string): Effect.Effect<A | null> =>
      Effect.try(() => globalThis.localStorage?.getItem(key)).pipe(
        Effect.map((raw) => Option.getOrNull(Schema.decodeUnknownOption(schema)(raw))),
        Effect.orElseSucceed(() => null)
      )
    return Preferences.of({
      load: Effect.all({
        theme: read(ThemeMode, THEME_STORAGE_KEY),
        grid: read(RhythmGridMode, GRID_STORAGE_KEY),
      }).pipe(Effect.withSpan("Preferences.load")),
      save: ({ grid, theme }) =>
        Effect.try(() => {
          globalThis.localStorage?.setItem(THEME_STORAGE_KEY, theme)
          globalThis.localStorage?.setItem(GRID_STORAGE_KEY, grid)
        }).pipe(
          Effect.ignore({ log: "Debug", message: "Storage refused the studio preferences" }),
          Effect.withSpan("Preferences.save")
        ),
    })
  })

  /** Preferences in memory, starting from `initial`. For the server and the tests. */
  static readonly layerMemory = (initial: StoredPreferences = noStoredPreferences): Layer.Layer<Preferences> =>
    Layer.effect(
      Preferences,
      Effect.map(Ref.make(initial), (stored) =>
        Preferences.of({
          load: Ref.get(stored),
          save: (preferences) => Ref.set(stored, preferences),
        })
      )
    )
}
