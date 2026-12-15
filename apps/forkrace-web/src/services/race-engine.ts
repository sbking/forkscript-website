import { makeGuestRuntime, TypeScriptStripper } from "@forkscript-website/forkscript-runtime"
import type { ModelCompileError, VmError } from "@forkscript-website/forkscript-runtime"
import { makeWorkerChannel } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import type { WorkerPort, WorkerPortEvent } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Clock, Context, Effect, Exit, Layer, Predicate, Random, Schema, Scope } from "effect"

import { bundledSource } from "#domain/bundled-source"
import { ctxMethods, MAX_BRANCHES, prepareProgram, prLineOf } from "#domain/source-transform"

import { RaceProtocol } from "../domain/race-protocol.ts"
import { RaceFailed, RaceReportSchema } from "../domain/race.ts"
import type { RaceRequest, RaceRun } from "../domain/race.ts"

const RunBudget = { timeout: "20 seconds", maxOutputBytes: 16 * 1024 * 1024 } as const

export const hookNonce = Effect.gen(function* hookNonce() {
  const random = yield* Random.next
  const time = yield* Clock.currentTimeMillis

  return `${random.toString(36).slice(2)}_${time.toString(36)}`
})

const compileFailure = (error: ModelCompileError): RaceFailed =>
  new RaceFailed({
    message: Predicate.isTagged(error, "MissingModelExportError")
      ? "The PR needs a default export: `export default async function (ctx, arg) { ... }`."
      : error.message,
    line: Predicate.isTagged(error, "MissingModelExportError") ? null : (error.location?.line ?? null),
  })

const vmFailure =
  (prLines: number) =>
  (error: VmError): RaceFailed => {
    if (Predicate.isTagged(error, "VmBudgetExceededError")) {
      return new RaceFailed({
        message:
          error.budget === "time"
            ? "The race ran past its 20 second budget: does the PR loop forever?"
            : "The race's report outgrew the output budget.",
        line: null,
      })
    }

    const line = error.location === undefined ? null : prLineOf(error.location.line, prLines)

    const message = error.message
      .replace(/\s*\(line \d+, col \d+\)\s*$/u, "")
      .replaceAll(/\.__at\((?:\d+|\.\.\.)\)/gu, "")

    return new RaceFailed({ message: `${error.kind}: ${message}`, line })
  }

const GuestResult = Schema.Union([
  Schema.Struct({ failure: Schema.Struct({ message: Schema.String, line: Schema.NullOr(Schema.Int) }) }),
  RaceReportSchema,
])

const decodeResult = Schema.decodeUnknownEffect(GuestResult)

export interface RaceOperations {
  readonly kind: "worker" | "inline"

  readonly run: (request: RaceRequest) => Effect.Effect<RaceRun, RaceFailed>
}

export const makeInlineEngine = Effect.gen(function* makeInlineEngine() {
  const stripper = yield* TypeScriptStripper

  const run = Effect.fn("RaceEngine.run", { attributes: { kind: "inline" } })(function* runRace(request: RaceRequest) {
    yield* Effect.annotateCurrentSpan({
      scenario: request.scenario,
      variant: request.variant,
      edited: request.source !== null,
    })
    const started = yield* Clock.currentTimeMillis
    const source = request.source ?? bundledSource[request.scenario][request.variant]

    const factory = yield* stripper
      .modelFactory(source, { callSiteHook: { hook: "__at", methods: ctxMethods } })
      .pipe(Effect.mapError(compileFailure))

    const { program, hookId, lineOffset } = prepareProgram(source, factory.source, yield* hookNonce)
    const runtime = makeGuestRuntime({ timeout: RunBudget.timeout, maxOutputBytes: RunBudget.maxOutputBytes })

    const value = yield* runtime
      .execute(program, {
        bindings: {
          request: { scenario: request.scenario, source, lineOffset, maxBranches: MAX_BRANCHES },
          [hookId]: {},
        },
      })
      .pipe(Effect.mapError(vmFailure(source.split("\n").length)))

    const result = yield* decodeResult(value).pipe(
      Effect.mapError(
        (error) =>
          new RaceFailed({
            message: `The race's report doesn't fit its Schema: ${error.message.split("\n")[0] ?? "not JSON data"}`,
            line: null,
          })
      )
    )

    if ("failure" in result) {
      return yield* new RaceFailed({
        message: `ExecutionFailure: ${result.failure.message.replaceAll(/\.__at\((?:\d+|\.\.\.)\)/gu, "")}`,
        line: result.failure.line,
      })
    }

    const report = result
    const ended = yield* Clock.currentTimeMillis

    return {
      scenario: request.scenario,
      variant: request.variant,
      edited: request.source !== null,
      source,
      report,
      elapsedMs: Math.max(0, ended - started),
    } satisfies RaceRun
  })

  return { kind: "inline", run } satisfies RaceOperations
})

const isReadyMessage = Schema.is(Schema.TaggedStruct("Ready", {}))

export const makeWorkerEngine = (spawn: () => WorkerPort, inline: RaceOperations) =>
  Effect.gen(function* browserEngine() {
    const startChannel = Effect.gen(function* startChannel() {
      const childScope = yield* Scope.make()

      let sawReady = false
      let untrack: (() => void) | undefined

      const trackedSpawn = (): WorkerPort => {
        const port = spawn()

        const onMessage = (event: WorkerPortEvent) => {
          if (!isReadyMessage(event.data)) {
            return
          }

          sawReady = true
          untrack?.()
        }

        const onEnded = () => {
          untrack?.()
        }

        port.addEventListener("message", onMessage)
        port.addEventListener("messageerror", onEnded)
        port.addEventListener("error", onEnded)
        untrack = () => {
          untrack = undefined

          port.removeEventListener("message", onMessage)
          port.removeEventListener("messageerror", onEnded)
          port.removeEventListener("error", onEnded)
        }

        return port
      }

      const close = Effect.sync(() => {
        untrack?.()
      }).pipe(Effect.andThen(Scope.close(childScope, Exit.void)))

      const channel = yield* makeWorkerChannel(RaceProtocol, trackedSpawn, { name: "race" }).pipe(
        Scope.provide(childScope),
        Effect.onError(() => close)
      )

      return { channel, sawReady: () => sawReady, close }
    })

    let active = yield* startChannel
    let needsRespawn = false
    yield* Effect.addFinalizer(() => active.close)

    const run = Effect.fn("RaceEngine.run", { attributes: { kind: "worker" } })(function* runRace(
      request: RaceRequest
    ) {
      if (needsRespawn) {
        yield* active.close
        const restarted = yield* startChannel.pipe(Effect.catchTag("WorkerChannelError", () => Effect.succeed(null)))

        if (restarted === null) {
          return yield* inline.run(request)
        }

        active = restarted
        needsRespawn = false
      }

      const current = active

      const neverReady = yield* current.channel.ready.pipe(
        Effect.as(false),
        Effect.catchTag("WorkerChannelError", () => Effect.sync(() => !current.sawReady()))
      )

      if (neverReady) {
        return yield* inline.run(request)
      }

      return yield* current.channel.call("Race", request).pipe(
        Effect.catchTag("WorkerChannelError", (error) => {
          if (error.reason === "SpawnFailed") {
            return inline.run(request)
          }

          needsRespawn = true

          return Effect.fail(new RaceFailed({ message: `The race worker failed: ${error.message}`, line: null }))
        })
      )
    })

    return { kind: "worker", run } satisfies RaceOperations
  })

export class RaceEngine extends Context.Service<RaceEngine, RaceOperations>()(
  "@forkscript-website/forkrace-web/race-engine"
) {
  static readonly layerInline = Layer.effect(
    RaceEngine,
    makeInlineEngine.pipe(Effect.provide(TypeScriptStripper.layer))
  )

  static readonly layerBrowser = (spawn: () => WorkerPort): Layer.Layer<RaceEngine> =>
    Layer.effect(
      RaceEngine,
      Effect.gen(function* layerBrowser() {
        const inline = yield* makeInlineEngine

        if (!("Worker" in globalThis)) {
          return inline
        }

        return yield* makeWorkerEngine(spawn, inline).pipe(
          Effect.catchTag("WorkerChannelError", () => Effect.succeed(inline))
        )
      })
    ).pipe(Layer.provide(TypeScriptStripper.layer))
}
