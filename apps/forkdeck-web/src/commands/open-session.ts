import { Command } from "@effect/ui"
import { Effect, Schema } from "effect"

import { PuzzleIdSchema } from "#domain/puzzles"
import { DeckVm } from "#services/deck-vm"

import { Messages } from "../app-message.ts"

export class OpenSession extends Command.Service<OpenSession>()("forkdeck/OpenSession", {
  args: { puzzleId: PuzzleIdSchema, request: Schema.Int },
  success: Messages,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeOpenCommand() {
      const vm = yield* DeckVm

      return ({ puzzleId, request }) =>
        vm.openSession(puzzleId).pipe(
          Effect.match({
            onSuccess: (session) => Messages.SucceededOpenSession({ request, session }),
            onFailure: (error) => Messages.FailedOpenSession({ request, message: error.message }),
          })
        )
    })
  )
}
