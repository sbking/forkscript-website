import { Command } from "@effect/ui"
import { Effect, Option, Schema } from "effect"

import { NodeIdSchema, SessionIdSchema } from "#domain/game-state"
import { LevelSchema, LevelIdSchema } from "#domain/level"
import { formatSaveLink } from "#domain/seal-token"
import { ForkGameVm } from "#services/fork-game-vm"
import { SaveLinks } from "#services/save-links"

import { Messages } from "../app-message.ts"

export class SealSave extends Command.Service<SealSave>()("forkgame/SealSave", {
  args: {
    sessionId: SessionIdSchema,
    nodeId: NodeIdSchema,
    levelId: LevelIdSchema,
    custom: Schema.NullOr(LevelSchema),
    turn: Schema.Int,
  },
  success: Messages,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runSealSave() {
      const vm = yield* ForkGameVm
      const links = yield* SaveLinks

      return ({ custom, levelId, nodeId, sessionId, turn }) =>
        vm.sealSave(sessionId, nodeId).pipe(
          Effect.flatMap((token) => {
            const hash = formatSaveLink(token, levelId, Option.fromNullishOr(custom))

            return Effect.map(links.hrefOf(hash), (href) =>
              Messages.SucceededSealSave({ sessionId, token, hash, href, turn })
            )
          }),
          Effect.catchTag(["GameVmError", "SessionNotFoundError"], (failure) =>
            Effect.succeed(Messages.FailedSealSave({ sessionId, message: failure.message }))
          )
        )
    })
  )
}
