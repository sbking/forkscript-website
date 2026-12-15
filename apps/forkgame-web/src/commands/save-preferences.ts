import { Command } from "@effect/ui"
import { Effect } from "effect"

import { PlayerPreferencesSchema, Preferences } from "#services/preferences"

export class SavePreferences extends Command.Service<SavePreferences>()("forkgame/SavePreferences", {
  args: { preferences: PlayerPreferencesSchema },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runSavePreferences() {
      const store = yield* Preferences

      return ({ preferences }) => store.save(preferences)
    })
  )
}
