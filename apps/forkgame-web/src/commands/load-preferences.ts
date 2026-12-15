import { Command } from "@effect/ui"
import { Effect } from "effect"

import { Preferences } from "#services/preferences"

import { Messages } from "../app-message.ts"

export class LoadPreferences extends Command.Service<LoadPreferences>()("forkgame/LoadPreferences", {
  success: Messages,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runLoadPreferences() {
      const preferences = yield* Preferences

      return () =>
        preferences.load.pipe(Effect.map((loaded) => Messages.CompletedLoadPreferences({ preferences: loaded })))
    })
  )
}
