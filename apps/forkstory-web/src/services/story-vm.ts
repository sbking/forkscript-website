import { Cause, Context, Effect, Exit, Layer, Scope, Semaphore } from "effect"

import type { InvalidBookmarkError } from "#domain/invalid-bookmark-error"
import type { ScriptCompileError } from "#domain/script-compile-error"
import type { SessionNotFoundError } from "#domain/session-not-found-error"
import type {
  StoryNode,
  StoryNodeId,
  StoryOpened,
  StoryProof,
  StoryProofOptions,
  StorySeal,
  StoryPeek,
} from "#domain/story-types"
import type { StoryVmError } from "#domain/story-vm-error"

import type { SealToken, SessionId, StoryId } from "../domain/seal-token.ts"

export interface StoryVmApi {
  readonly openStory: (
    story: StoryId,
    source: string | null,
    token: SealToken | null
  ) => Effect.Effect<StoryOpened, StoryVmError | InvalidBookmarkError | ScriptCompileError>
  readonly peekStory: (
    story: StoryId,
    token: SealToken | null
  ) => Effect.Effect<StoryPeek, StoryVmError | InvalidBookmarkError>
  readonly chooseStory: (
    sessionId: SessionId,
    from: StoryNodeId,
    choice: number
  ) => Effect.Effect<StoryNode, StoryVmError | SessionNotFoundError>
  readonly pathStory: (
    sessionId: SessionId,
    from: StoryNodeId,
    choices: readonly number[]
  ) => Effect.Effect<readonly StoryNode[], StoryVmError | SessionNotFoundError>
  readonly sealStory: (
    sessionId: SessionId,
    node: StoryNodeId
  ) => Effect.Effect<StorySeal, StoryVmError | SessionNotFoundError>
  readonly proveStory: (
    story: StoryId,
    source: string | null,
    options?: StoryProofOptions
  ) => Effect.Effect<StoryProof, StoryVmError | ScriptCompileError>
  readonly closeSession: (sessionId: SessionId) => Effect.Effect<void>
}

export class StoryVm extends Context.Service<StoryVm, StoryVmApi>()("@forkscript-website/forkstory-web/story-vm") {
  static readonly layerOnDemand = (
    worker: Layer.Layer<StoryVm, StoryVmError>,
    fallback: Layer.Layer<StoryVm>
  ): Layer.Layer<StoryVm> =>
    Layer.effect(
      StoryVm,
      Effect.gen(function* connectOnDemand() {
        const owner = yield* Effect.scope

        const connection = yield* Semaphore.make(1)
        let connected: StoryVmApi | undefined

        const connect = Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* connectStoryVm() {
            const startup = yield* Scope.fork(owner)
            const started = yield* restore(Layer.build(worker)).pipe(Scope.provide(startup), Effect.exit)

            if (Exit.isSuccess(started)) {
              return Context.get(started.value, StoryVm)
            }

            yield* Scope.close(startup, started)

            if (Cause.hasInterruptsOnly(started.cause)) {
              return yield* Effect.interrupt
            }

            yield* Effect.logWarning(
              "The story VM worker is unavailable. Running the VM inline.",
              Cause.pretty(started.cause)
            )
            const context = yield* restore(Layer.build(fallback)).pipe(Scope.provide(owner))

            return Context.get(context, StoryVm)
          })
        )

        const service = connection.withPermits(1)(
          Effect.suspend(() => {
            if (connected !== undefined) {
              return Effect.succeed(connected)
            }

            return connect.pipe(
              Effect.tap((vm) =>
                Effect.sync(() => {
                  connected = vm
                })
              )
            )
          })
        )

        return StoryVm.of({
          openStory: (...args) => service.pipe(Effect.flatMap((vm) => vm.openStory(...args))),
          peekStory: (...args) => service.pipe(Effect.flatMap((vm) => vm.peekStory(...args))),
          chooseStory: (...args) => service.pipe(Effect.flatMap((vm) => vm.chooseStory(...args))),
          pathStory: (...args) => service.pipe(Effect.flatMap((vm) => vm.pathStory(...args))),
          sealStory: (...args) => service.pipe(Effect.flatMap((vm) => vm.sealStory(...args))),
          proveStory: (...args) => service.pipe(Effect.flatMap((vm) => vm.proveStory(...args))),
          closeSession: (...args) => service.pipe(Effect.flatMap((vm) => vm.closeSession(...args))),
        })
      })
    )
}
