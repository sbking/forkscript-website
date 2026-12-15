import { Command } from "@effect/ui"
import { Effect, Option, Result, Schema } from "effect"

import { BuiltinLevels, findBuiltin } from "#domain/level"
import { parseSaveLink, parseSealToken, saveHashOf } from "#domain/seal-token"
import { ForkGameVm } from "#services/fork-game-vm"

import { Messages } from "../app-message.ts"

export class WakeSave extends Command.Service<WakeSave>()("forkgame/WakeSave", {
  args: { link: Schema.String, request: Schema.Int },
  success: Messages,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runWakeSave() {
      const vm = yield* ForkGameVm

      return ({ link, request }) =>
        Option.match(parseSaveLink(saveHashOf(link)), {
          onNone: () =>
            parseSealToken(link).pipe(
              Effect.match({
                onSuccess: () =>
                  Messages.FailedWakeSave({ request, message: "Save did not resume: unreadable save link" }),
                onFailure: (error) =>
                  Messages.FailedWakeSave({ request, message: `Save did not resume: ${error.message}` }),
              })
            ),
          onSome: ({ custom, levelId, token }) =>
            Effect.gen(function* runOnSome() {
              const named = levelId.pipe(Option.flatMap((id) => Option.fromNullishOr(findBuiltin(id))))

              const requested = Option.orElse(custom, () => named)
              const candidates = Option.isSome(requested) ? [requested.value] : BuiltinLevels

              let failure = "unreadable save link"

              for (const level of candidates) {
                const woken = yield* Effect.result(vm.wakeSave(level, token))

                if (Result.isSuccess(woken)) {
                  return Messages.SucceededWakeSave({ request, session: woken.success, level, token })
                }

                failure = woken.failure.message
              }

              return Messages.FailedWakeSave({ request, message: `Save did not resume: ${failure}` })
            }),
        })
    })
  )
}
