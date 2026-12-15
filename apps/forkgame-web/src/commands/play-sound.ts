import { Command } from "@effect/ui"
import { Duration, Effect, Schema } from "effect"

import { SoundCueSchema, SoundEngine } from "#services/sound-engine"

export class PlaySound extends Command.Service<PlaySound>()("forkgame/PlaySound", {
  args: { cue: SoundCueSchema, arg: Schema.NullOr(Schema.Finite), delayMs: Schema.Int },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runPlaySound() {
      const sound = yield* SoundEngine

      return ({ arg, cue, delayMs }) =>
        Effect.andThen(
          delayMs > 0 ? Effect.sleep(Duration.millis(delayMs)) : Effect.void,
          sound.play(cue, arg ?? undefined)
        )
    })
  )
}
