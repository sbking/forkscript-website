import { Command } from "@effect/ui"
import { Effect, Option, Schema } from "effect"

import { LevelSchema } from "#domain/level"
import { SealTokenSchema } from "#domain/seal-token"
import { ForkGameVm } from "#services/fork-game-vm"

import { Messages } from "../app-message.ts"

export class OpenSession extends Command.Service<OpenSession>()("forkgame/OpenSession", {
  args: { level: LevelSchema, token: Schema.NullOr(SealTokenSchema), request: Schema.Int },
  success: Messages,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runOpenSession() {
      const vm = yield* ForkGameVm

      return ({ level, request, token }) =>
        vm.openSession(level, Option.fromNullishOr(token)).pipe(
          Effect.match({
            onSuccess: (session) => Messages.SucceededOpenSession({ request, session }),
            onFailure: (error) => Messages.FailedOpenSession({ request, message: error.message }),
          })
        )
    })
  )
}
