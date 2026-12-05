import {
  isTerminalWorkerChannelError,
  makeWorkerChannel,
  type WorkerChannel,
  WorkerChannelError,
  type WorkerPort,
} from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect, Exit, Schema, Scope, Semaphore } from "effect"

import { SessionNotFoundError, StoryVmError } from "../domain/Errors.ts"
import { proofBudget } from "../domain/GlassLedger.ts"
import { SessionId } from "../domain/SealToken.ts"
import type { StoryVmApi } from "./StoryVm.ts"
import { StoryVmProtocol, type StoryVmOperations } from "./StoryVmProtocol.ts"

const startupTimeout = "10 seconds"

const channelFailure = (error: WorkerChannelError): StoryVmError => new StoryVmError({ message: error.message })

interface Generation {
  readonly id: number
  readonly channel: WorkerChannel<StoryVmOperations>
  readonly scope: Scope.Closeable
}

const pageSessionId = (generation: number, sessionId: SessionId): SessionId =>
  SessionId.make(`w${generation}/${sessionId}`)

const workerSessionOf = (
  sessionId: SessionId
): { readonly generation: number; readonly sessionId: SessionId } | null => {
  const match = /^w(\d+)\/(.+)$/.exec(sessionId)
  return match === null ? null : { generation: Number(match[1]), sessionId: SessionId.make(match[2]!) }
}

/**
 * The stories' VM in a module Web Worker (`worker/story.worker.ts`), over `WorkerChannel`.
 */
export const makeWorkerStoryVm = (spawn: () => WorkerPort): Effect.Effect<StoryVmApi, StoryVmError, Scope.Scope> =>
  Effect.gen(function* () {
    if (typeof Worker === "undefined") return yield* new StoryVmError({ message: "Web Workers are unavailable" })
    const outer = yield* Effect.scope
    const slot = yield* Semaphore.make(1)
    let current: Generation | null = null
    let generations = 0

    const spawnGeneration = Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const scope = yield* Scope.fork(outer)
        const started = yield* restore(
          Effect.gen(function* () {
            const channel = yield* makeWorkerChannel(StoryVmProtocol, spawn, { name: "forkstory-vm" }).pipe(
              Effect.mapError(channelFailure),
              Scope.provide(scope)
            )
            yield* channel.ready.pipe(
              Effect.mapError(channelFailure),
              Effect.timeoutOrElse({
                duration: startupTimeout,
                orElse: () => Effect.fail(new StoryVmError({ message: "The story VM worker didn't answer" })),
              }),
              Effect.withSpan("StoryVm.worker.ready")
            )
            return channel
          })
        ).pipe(Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))))
        const generation: Generation = { id: ++generations, channel: started, scope }
        current = generation
        return generation
      })
    )

    const acquire = slot.withPermits(1)(
      Effect.suspend(() => {
        const held = current
        if (held === null) return spawnGeneration
        return held.channel.ready.pipe(
          Effect.matchEffect({
            onSuccess: () => Effect.succeed(held),
            onFailure: () =>
              Effect.suspend(() => {
                current = null
                return Scope.close(held.scope, Exit.void)
              }).pipe(Effect.andThen(spawnGeneration)),
          })
        )
      })
    )

    const discard = (generation: Generation) =>
      slot.withPermits(1)(
        Effect.suspend(() => {
          if (current?.id === generation.id) current = null
          return Scope.close(generation.scope, Exit.void)
        })
      )

    const onWorker = <A, E, E2>(
      call: (generation: Generation) => Effect.Effect<A, E | WorkerChannelError>,
      ended: (error: WorkerChannelError) => E2
    ): Effect.Effect<A, E | E2 | StoryVmError> =>
      Effect.flatMap(acquire, (generation) =>
        call(generation).pipe(
          Effect.matchEffect({
            onSuccess: (value) => Effect.succeed(value),
            onFailure: (error: E | WorkerChannelError): Effect.Effect<never, E | E2 | StoryVmError> =>
              !Schema.is(WorkerChannelError)(error)
                ? Effect.fail(error)
                : isTerminalWorkerChannelError(error)
                  ? Effect.andThen(discard(generation), Effect.fail(ended(error)))
                  : Effect.fail(channelFailure(error)),
          })
        )
      )

    const stateless = <A, E>(call: (channel: Generation["channel"]) => Effect.Effect<A, E | WorkerChannelError>) =>
      onWorker((generation) => call(generation.channel), channelFailure)

    const onSession = <A, E>(
      sessionId: SessionId,
      call: (channel: Generation["channel"], workerSession: SessionId) => Effect.Effect<A, E | WorkerChannelError>
    ): Effect.Effect<A, E | SessionNotFoundError | StoryVmError> =>
      Effect.suspend(() => {
        const owner = workerSessionOf(sessionId)
        if (owner === null || current?.id !== owner.generation) return Effect.fail(SessionNotFoundError.of(sessionId))
        return onWorker(
          (generation): Effect.Effect<A, E | SessionNotFoundError | WorkerChannelError> =>
            generation.id === owner.generation
              ? call(generation.channel, owner.sessionId)
              : Effect.fail(SessionNotFoundError.of(sessionId)),
          (error) =>
            new SessionNotFoundError({
              sessionId,
              message: `The story VM worker stopped, and session ${sessionId} with it: ${error.message.replace(/\.$/, "")}`,
            })
        )
      })

    const opened = <A extends { readonly sessionId: SessionId }, E>(
      call: (channel: Generation["channel"]) => Effect.Effect<A, E | WorkerChannelError>
    ) =>
      onWorker(
        (generation) =>
          Effect.map(call(generation.channel), (value) => ({
            ...value,
            sessionId: pageSessionId(generation.id, value.sessionId),
          })),
        channelFailure
      )

    yield* acquire

    return {
      openStory: (story, source, token) =>
        opened((channel) =>
          channel.call(
            "OpenStory",
            { story, source, token },
            {
              release: ({ sessionId }) => ({ operation: "CloseSession", payload: { sessionId } }),
            }
          )
        ),
      peekStory: (story, token) => stateless((channel) => channel.call("PeekStory", { story, token })),
      chooseStory: (sessionId, from, choice) =>
        onSession(sessionId, (channel, id) => channel.call("ChooseStory", { sessionId: id, from, choice })),
      pathStory: (sessionId, from, choices) =>
        onSession(sessionId, (channel, id) => channel.call("PathStory", { sessionId: id, from, choices })),
      sealStory: (sessionId, node) =>
        onSession(sessionId, (channel, id) => channel.call("SealStory", { sessionId: id, node })),
      proveStory: (story, source, options) =>
        stateless((channel) => channel.call("ProveStory", { story, source, maxStates: proofBudget(options) })).pipe(
          Effect.withSpan("StoryVm.worker.proveStory")
        ),
      closeSession: (sessionId) =>
        onSession(sessionId, (channel, id) => channel.call("CloseSession", { sessionId: id })).pipe(Effect.ignore),
    } satisfies StoryVmApi
  })
