import type { Json, VmError } from "@forkscript-website/forkscript-runtime"
// oxlint-disable-next-line anti-slop-effect/no-service-constructor-imports -- makeGuestRuntime is the synchronous VM boundary wrapped directly by the PatchVm service layer.
import { makeGuestRuntime } from "@forkscript-website/forkscript-runtime"
import { isTerminalWorkerChannelError, makeWorkerChannel } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import type {
  WorkerChannel,
  WorkerChannelError,
  WorkerPort,
} from "@forkscript-website/forkscript-runtime/WorkerChannel"
import type { Duration } from "effect"
import { Clock, Context, Deferred, Effect, Exit, Fiber, Layer, Match, Schema, Scope } from "effect"

import type { PatchRun, PatchRunRequest } from "#domain/patchbay"
import { PatchFailed, PatchProtocol, PatchRunRequestSchema, PatchRunResultSchema } from "#domain/patchbay"

import { patchbayProgram } from "../guest/patchbay.guest.bundle.ts"

const RunBudget = { timeout: "10 seconds", maxOutputBytes: 2 * 1024 * 1024 } as const

export const PatchRunCacheSize = 64

const vmFailure = (error: VmError): PatchFailed =>
  Match.value(error).pipe(
    Match.tag(
      "VmBudgetExceededError",
      (budget) => new PatchFailed({ message: `VM budget exceeded: ${budget.message}` })
    ),
    Match.tag("VmExecutionError", (exec) => new PatchFailed({ message: `${exec.kind}: ${exec.message}` })),
    Match.exhaustive
  )

const decodeResult = Schema.decodeUnknownEffect(PatchRunResultSchema)

const encodeRequest = Schema.encodeSync(PatchRunRequestSchema)

export const patchConfigOf = (request: PatchRunRequest) => {
  const base = {
    programId: request.programId,
    handler: request.handler,
    branchMode: request.branchMode ?? "all",
    middleware: request.middleware,
    budgetLimit: request.budgetLimit,
    samples: request.samples,
    seed: request.seed,
    singleBias: request.singleBias,
    traceScope: request.traceScope ?? true,
  } as const

  if (request.stepChoices === undefined) {
    return base satisfies Json
  }

  return {
    ...base,
    stepChoices: [...request.stepChoices],
  } satisfies Json
}

export const patchRunKeyOf = (request: PatchRunRequest): string => JSON.stringify(encodeRequest(patchConfigOf(request)))

interface PatchRunCache {
  readonly lookup: (key: string, request: PatchRunRequest) => PatchRun | null
  readonly remember: (key: string, run: PatchRun) => void
}

const makePatchRunCache = (capacity: number): PatchRunCache => {
  const runs = new Map<string, PatchRun>()

  return {
    lookup: (key, request) => {
      const hit = runs.get(key)

      if (hit === undefined) {
        return null
      }

      runs.delete(key)
      runs.set(key, hit)

      return { ...hit, request }
    },
    remember: (key, run) => {
      runs.delete(key)
      runs.set(key, run)

      for (const stale of runs.keys()) {
        if (runs.size <= capacity) {
          break
        }

        runs.delete(stale)
      }
    },
  }
}

export interface PatchVmApi {
  readonly kind: "worker" | "inline"
  readonly runPatch: (request: PatchRunRequest) => Effect.Effect<PatchRun, PatchFailed>
}

export const makeInlinePatchVm: Effect.Effect<PatchVmApi> = Effect.sync(() => {
  const vm = makeGuestRuntime({
    timeout: RunBudget.timeout,
    maxOutputBytes: RunBudget.maxOutputBytes,
  })

  const cache = makePatchRunCache(PatchRunCacheSize)

  const runPatch = Effect.fn("PatchVm.runPatch", { attributes: { kind: "inline" } })(function* runInline(
    request: PatchRunRequest
  ) {
    const key = patchRunKeyOf(request)
    const cached = cache.lookup(key, request)

    yield* Effect.annotateCurrentSpan({
      programId: request.programId,
      handler: request.handler,
      middleware: request.middleware,
      budgetLimit: request.budgetLimit,
      cached: cached !== null,
    })

    if (cached !== null) {
      return cached
    }

    const started = yield* Clock.currentTimeMillis

    const raw = yield* vm
      .execute(patchbayProgram, { bindings: { config: patchConfigOf(request) } })
      .pipe(Effect.mapError(vmFailure))

    const result = yield* decodeResult(raw).pipe(
      Effect.mapError(
        (cause) =>
          new PatchFailed({
            message: `Invalid patch report: ${cause.message.split("\n")[0] ?? "unexpected structure"}`,
          })
      )
    )

    const ended = yield* Clock.currentTimeMillis

    const run = {
      request,
      result,
      elapsedMs: Math.max(0, ended - started),
    } satisfies PatchRun

    cache.remember(key, run)

    return run
  })

  return { kind: "inline", runPatch } satisfies PatchVmApi
})

export const WorkerReadyTimeout: Duration.Input = "3 seconds"

export interface WorkerPatchVmOptions {
  readonly readyTimeout?: Duration.Input | undefined
}

type PatchChannel = WorkerChannel<(typeof PatchProtocol)["operations"]>

const settleChannelError =
  <A>(fallback: Effect.Effect<A, PatchFailed>) =>
  (error: WorkerChannelError) =>
    isTerminalWorkerChannelError(error) && error.reason !== "Closed"
      ? fallback
      : Effect.fail(new PatchFailed({ message: error.message }))

interface PatchJob {
  readonly key: string
  readonly request: PatchRunRequest
  readonly settled: Deferred.Deferred<PatchRun, PatchFailed>
  waiters: number
  fiber: Fiber.Fiber<void> | null
}

const isLive = (job: PatchJob | null, key: string): job is PatchJob =>
  job !== null && job.key === key && !Deferred.isDoneUnsafe(job.settled)

export const latestWinsPatchVm = (
  kind: PatchVmApi["kind"],
  execute: (request: PatchRunRequest) => Effect.Effect<PatchRun, PatchFailed>
): Effect.Effect<PatchVmApi, never, Scope.Scope> =>
  Effect.gen(function* buildLatestWins() {
    const jobs = yield* Scope.fork(yield* Scope.Scope)
    const cache = makePatchRunCache(PatchRunCacheSize)
    let running: PatchJob | null = null
    let queued: PatchJob | null = null
    let closed = false

    yield* Effect.addFinalizer(() =>
      Effect.suspend(() => {
        closed = true
        const pending = [queued, running]
        queued = null
        running = null

        return Effect.forEach(pending, (job) => (job === null ? Effect.void : Deferred.interrupt(job.settled)), {
          discard: true,
        })
      })
    )

    const stop = (job: PatchJob): Effect.Effect<void> =>
      job.fiber === null ? Deferred.interrupt(job.settled).pipe(Effect.asVoid) : Fiber.interrupt(job.fiber)

    const finish = (job: PatchJob): Effect.Effect<void> =>
      Effect.suspend(() => {
        if (running === job) {
          running = null
        }

        const next = queued

        return Deferred.interrupt(job.settled).pipe(
          Effect.andThen(next === null || running !== null || closed ? Effect.void : start(next))
        )
      })

    const start = (job: PatchJob): Effect.Effect<void> =>
      Effect.suspend(() => {
        if (queued === job) {
          queued = null
        }

        if (closed) {
          return Deferred.interrupt(job.settled).pipe(Effect.asVoid)
        }

        running = job

        return execute(job.request).pipe(
          Effect.tap((run) =>
            Effect.sync(() => {
              cache.remember(job.key, run)
            })
          ),
          Effect.exit,
          Effect.flatMap((exit) => Deferred.done(job.settled, exit)),
          Effect.asVoid,
          Effect.onExit(() => finish(job)),
          Effect.forkIn(jobs, { startImmediately: true }),
          Effect.flatMap((fiber) =>
            Effect.sync(() => {
              job.fiber = Deferred.isDoneUnsafe(job.settled) ? null : fiber
            })
          )
        )
      })

    const advance = (job: PatchJob, current: PatchJob | null): Effect.Effect<void> => {
      if (current === null) {
        return start(job)
      }

      return current.waiters === 0 ? stop(current) : Effect.void
    }

    const enqueue = (key: string, request: PatchRunRequest): Effect.Effect<PatchJob> =>
      Effect.suspend(() => {
        const joined = isLive(running, key) ? running : queued

        if (isLive(joined, key)) {
          joined.waiters += 1

          return Effect.succeed(joined)
        }

        const job: PatchJob = {
          key,
          request,
          settled: Deferred.makeUnsafe<PatchRun, PatchFailed>(),
          waiters: 1,
          fiber: null,
        }

        const superseded = queued
        const current = running
        queued = job

        return (superseded === null ? Effect.void : stop(superseded)).pipe(
          Effect.andThen(advance(job, current)),
          Effect.as(job)
        )
      })

    const release = (job: PatchJob): Effect.Effect<void> =>
      Effect.suspend(() => {
        job.waiters -= 1

        if (job.waiters > 0 || Deferred.isDoneUnsafe(job.settled)) {
          return Effect.void
        }

        if (queued === job) {
          queued = null

          return stop(job)
        }

        return running === job && queued !== null ? stop(job) : Effect.void
      })

    const runPatch = Effect.fn("PatchVm.runPatch", { attributes: { kind } })(function* runLatest(
      request: PatchRunRequest
    ) {
      const key = patchRunKeyOf(request)
      const cached = cache.lookup(key, request)

      yield* Effect.annotateCurrentSpan({ budgetLimit: request.budgetLimit, cached: cached !== null })

      if (cached !== null) {
        return cached
      }

      return yield* Effect.uninterruptibleMask((restore) =>
        enqueue(key, request).pipe(
          Effect.flatMap((job) =>
            restore(Deferred.await(job.settled)).pipe(
              Effect.map((run) => (run.request === request ? run : { ...run, request })),
              Effect.onExit(() => release(job))
            )
          )
        )
      )
    })

    return { kind, runPatch } satisfies PatchVmApi
  })

const viaChannel = (channel: PatchChannel, inline: PatchVmApi): Effect.Effect<PatchVmApi, never, Scope.Scope> =>
  latestWinsPatchVm("worker", (request) =>
    channel
      .call("RunPatch", request)
      .pipe(Effect.catchTag("WorkerChannelError", settleChannelError(inline.runPatch(request))))
  )

export const makeWorkerPatchVm = (
  spawn: () => WorkerPort,
  inline: PatchVmApi,
  options?: WorkerPatchVmOptions
): Effect.Effect<PatchVmApi, never, Scope.Scope> =>
  Effect.gen(function* buildWorkerVm() {
    const backend = yield* Deferred.make<PatchVmApi>()

    yield* Effect.addFinalizer(() => Deferred.succeed(backend, inline).pipe(Effect.asVoid))

    const scope = yield* Scope.Scope
    const startup = yield* Scope.fork(scope)

    const fallBack = (why: string) =>
      Scope.close(startup, Exit.void).pipe(
        Effect.andThen(Effect.logWarning(`Patchbay VM running inline: ${why}`)),
        Effect.andThen(Deferred.succeed(backend, inline))
      )

    yield* makeWorkerChannel(PatchProtocol, spawn, { name: "patchbay" }).pipe(
      Scope.provide(startup),
      Effect.tap((channel) => channel.ready.pipe(Effect.timeout(options?.readyTimeout ?? WorkerReadyTimeout))),
      Effect.matchEffect({
        onFailure: (error) =>
          Match.value(error).pipe(
            Match.tag("TimeoutError", () => fallBack("worker did not announce ready in time")),
            Match.tag("WorkerChannelError", (channelError) => fallBack(channelError.message)),
            Match.exhaustive
          ),
        onSuccess: (channel) =>
          viaChannel(channel, inline).pipe(
            Scope.provide(scope),
            Effect.flatMap((vm) => Deferred.succeed(backend, vm))
          ),
      }),
      Effect.forkScoped
    )

    const runPatch = Effect.fn("PatchVm.runPatch", { attributes: { kind: "worker" } })(function* runInWorker(
      request: PatchRunRequest
    ) {
      const vm = yield* Deferred.await(backend)

      return yield* vm.runPatch(request)
    })

    return { kind: "worker", runPatch } satisfies PatchVmApi
  })

export class PatchVm extends Context.Service<PatchVm, PatchVmApi>()("@forkscript-website/gallery-web/PatchVm") {
  static readonly layerInline: Layer.Layer<PatchVm> = Layer.effect(PatchVm, makeInlinePatchVm)

  static readonly layerBrowser = (spawn: () => WorkerPort): Layer.Layer<PatchVm> =>
    Layer.effect(
      PatchVm,
      Effect.gen(function* buildBrowserVm() {
        const inline = yield* makeInlinePatchVm

        if (globalThis.Worker === undefined) {
          return inline
        }

        return yield* makeWorkerPatchVm(spawn, inline)
      })
    )
}
