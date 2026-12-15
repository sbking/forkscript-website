import { Query } from "@effect/ui"
import { Effect, Option, Schema } from "effect"

import {
  GameVmError,
  InsightSchema,
  InvalidLevelError,
  InvalidSaveTokenError,
  TimelineNodeSchema,
} from "#domain/game-state"
import { LevelSchema } from "#domain/level"
import { SealTokenSchema } from "#domain/seal-token"
import { insightOf } from "#domain/timeline"
import { ForkGameVm } from "#services/fork-game-vm"

export const InitialSnapshotSchema = Schema.Struct({
  root: TimelineNodeSchema,
  insight: Schema.NullOr(InsightSchema),
})

export type InitialSnapshot = typeof InitialSnapshotSchema.Type

export class InitialLevelSession extends Query.Service<InitialLevelSession>()("forkgame/InitialLevelSession", {
  args: { level: LevelSchema, token: Schema.NullOr(SealTokenSchema) },
  success: InitialSnapshotSchema,
  error: Schema.Union([InvalidLevelError, InvalidSaveTokenError, GameVmError]),
  staleTime: "1 hour",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runInitialLevelSession() {
      const vm = yield* ForkGameVm

      return ({ level, token }) =>
        Effect.gen(function* inspectOpening() {
          const root = yield* vm.peekSession(level, Option.fromNullishOr(token))

          if (token !== null) {
            return { root, insight: null }
          }

          const insight = yield* vm.proveLevel(level, Option.none()).pipe(
            Effect.map((report) => insightOf(report, root.turn)),
            Effect.orElseSucceed(() => null)
          )

          return { root, insight }
        })
    })
  )
}
