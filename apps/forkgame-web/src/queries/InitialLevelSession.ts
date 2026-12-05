import { Query } from "@effect/ui"
import { Effect, Option, Schema } from "effect"

import { GameVmError, Insight, InvalidLevelError, InvalidSaveTokenError, TimelineNode } from "#domain/GameState"
import { Level } from "#domain/Level"
import { SealToken } from "#domain/SealToken"
import { insightOf } from "#domain/Timeline"

import { ForkGameVm } from "../services/ForkGameVm.ts"

/**
 * What the first response shows: the opening board (or the turn a `?save=` token wakes to), and for a level's
 * opening board, what Foresight proved about it. `insight` is `null` for a woken save, or when proving failed.
 */
export const InitialSnapshot = Schema.Struct({
  root: TimelineNode,
  insight: Schema.NullOr(Insight),
})
export type InitialSnapshot = typeof InitialSnapshot.Type

/**
 * A level's opening board as the ForkScript rules report it (or the paused turn a `?save=` token wakes to), so the
 * server renders the whole game on the first response: the board, the level's name and turn counter, the root
 * timeline node, the controls, and Foresight's verdict for turn 0.
 *
 * The board comes from `ForkGameVm.peekSession` and the verdict from `ForkGameVm.proveLevel`: temporary guests owned
 * by this fetch, closed when it returns or is interrupted, with a budget of seconds. A server render never leaves a
 * guest running, whatever `?save=` it was handed. The page opens its own live session once it runs.
 */
export class InitialLevelSession extends Query.Service<InitialLevelSession>()("forkgame/InitialLevelSession", {
  args: { level: Level, token: Schema.NullOr(SealToken) },
  success: InitialSnapshot,
  error: Schema.Union([InvalidLevelError, InvalidSaveTokenError, GameVmError]),
  staleTime: "1 hour",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* ForkGameVm
      return ({ level, token }) =>
        Effect.gen(function* () {
          const root = yield* vm.peekSession(level, Option.fromNullishOr(token))
          if (token !== null) return { root, insight: null }
          // A verdict the page can do without: a failed proof leaves the panel to search once the session opens.
          const insight = yield* vm.proveLevel(level, Option.none()).pipe(
            Effect.map((report) => insightOf(report, root.turn)),
            Effect.orElseSucceed(() => null)
          )
          return { root, insight }
        })
    })
  )
}
