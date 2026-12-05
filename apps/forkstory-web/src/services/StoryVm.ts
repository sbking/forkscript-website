import type { WorkerPort } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Cause, Context, Effect, Exit, Layer, Scope } from "effect"

import type { InvalidBookmarkError, ScriptCompileError, SessionNotFoundError, StoryVmError } from "../domain/Errors.ts"
import type {
  StoryNode,
  StoryNodeId,
  StoryOpened,
  StoryProof,
  StoryProofOptions,
  StorySeal,
  StoryView,
} from "../domain/GlassLedger.ts"
import type { SealToken, SessionId, StoryId } from "../domain/SealToken.ts"
import { makeWorkerStoryVm } from "./WorkerStoryVm.ts"

/** What the stories' VM offers: the shape both the inline and the Web Worker implementations build. */
export interface StoryVmApi {
  /**
   * Opens a story at its first passage (`source` is the reader's edit, `null` the canonical story), or at the
   * passage a bookmark sealed.
   */
  readonly openStory: (
    story: StoryId,
    source: string | null,
    token: SealToken | null
  ) => Effect.Effect<StoryOpened, StoryVmError | InvalidBookmarkError | ScriptCompileError>
  /** The first passage, or a bookmark's, from a session that closes before this returns: what the server renders. */
  readonly peekStory: (
    story: StoryId,
    token: SealToken | null
  ) => Effect.Effect<StoryView, StoryVmError | InvalidBookmarkError>
  /** Resumes a passage's continuation with a choice. Choosing the same thing twice returns the branch it made. */
  readonly chooseStory: (
    sessionId: SessionId,
    from: StoryNodeId,
    choice: number
  ) => Effect.Effect<StoryNode, StoryVmError | SessionNotFoundError>
  /** Takes several choices in a row from a passage, as a proved path to an ending does. */
  readonly pathStory: (
    sessionId: SessionId,
    from: StoryNodeId,
    choices: ReadonlyArray<number>
  ) => Effect.Effect<ReadonlyArray<StoryNode>, StoryVmError | SessionNotFoundError>
  /** Seals a passage's continuation into a portable bookmark token. */
  readonly sealStory: (
    sessionId: SessionId,
    node: StoryNodeId
  ) => Effect.Effect<StorySeal, StoryVmError | SessionNotFoundError>
  /**
   * Proves the story (`null`, the canonical one) by resuming every choice of every reachable state, up to
   * `maxStates` explored pauses (`MaxProofStates`, and never more). A walk cut short reports `truncated`.
   */
  readonly proveStory: (
    story: StoryId,
    source: string | null,
    options?: StoryProofOptions
  ) => Effect.Effect<StoryProof, StoryVmError | ScriptCompileError>
  /** Closes a session, aborting its continuations. */
  readonly closeSession: (sessionId: SessionId) => Effect.Effect<void>
}

/**
 * The ForkScript VM both stories run in. Every passage, branch fork, bookmark, and reachability proof comes directly
 * from the real ForkScript runtime.
 */
export class StoryVm extends Context.Service<StoryVm, StoryVmApi>()("@forkscript-website/forkstory-web/StoryVm") {
  /**
   * The VM in a module Web Worker, so a proof never blocks the page. Falls back to the inline VM when the worker
   * can't start.
   */
  static readonly layerWorker = (spawn: () => WorkerPort): Layer.Layer<StoryVm> =>
    Layer.effect(
      StoryVm,
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const startup = yield* Scope.fork(yield* Effect.scope)
          const started = yield* restore(makeWorkerStoryVm(spawn)).pipe(Scope.provide(startup), Effect.exit)
          if (Exit.isSuccess(started)) return started.value
          yield* Scope.close(startup, started)
          if (Cause.hasInterruptsOnly(started.cause)) return yield* Effect.interrupt
          yield* Effect.logWarning(
            "The story VM worker is unavailable; running the VM inline",
            Cause.pretty(started.cause)
          )
          const inline = yield* Effect.promise(() => import("./InlineStoryVm.ts"))
          return yield* restore(inline.makeInlineStoryVmWithStripper)
        })
      )
    )
}
