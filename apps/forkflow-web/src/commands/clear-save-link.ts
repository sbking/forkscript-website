import { Command } from "@effect/ui"
import { Effect } from "effect"

import { SaveLinks } from "../services/save-links.ts"

export class ClearSaveLink extends Command.Service<ClearSaveLink>()("forkflow/ClearSaveLink", {}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runClearSaveLink() {
      const links = yield* SaveLinks

      return () => links.clearHash
    })
  )
}
