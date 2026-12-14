import { Duration, Effect, Schema } from "effect"
import type { Types } from "effect"
import { Host, Runtime, toBytes } from "forkscript/effect"
import type { Json, SnapshotError } from "forkscript/effect"

import type { VmError } from "./errors.ts"
import { settleVmResult, VmResult } from "./vm-result.ts"
import { VmSnapshotError } from "./vm-snapshot-error.ts"
import { VmSuspendError } from "./vm-suspend-error.ts"

export { Host }

export type { Json }

export type GuestBindings = Readonly<Record<string, Json>>

export type GuestGlobals = Runtime.Globals

export type GuestServices<G extends GuestGlobals> = Runtime.Services<G>

export type NoGuestGlobals = Readonly<Record<string, never>>

export interface GuestRuntimeOptions<G extends GuestGlobals = NoGuestGlobals> {
  readonly typescript?: boolean | undefined
  readonly translate?: Runtime.Translate | undefined
  readonly continuationKey?: string | Uint8Array | undefined
  readonly timeout?: Duration.Input | undefined
  readonly maxOutputBytes?: number | undefined
  readonly globals?: (() => G) | undefined
}

export interface GuestRunOptions {
  readonly typescript?: boolean | undefined
  readonly bindings?: GuestBindings | undefined
}

const CompletedOutcome = Schema.TaggedStruct("Completed", { value: Schema.Unknown })

const SuspendedOutcome = Schema.TaggedStruct("Suspended", { state: Schema.Uint8Array })

export type GuestOutcome = typeof CompletedOutcome.Type | typeof SuspendedOutcome.Type

export interface GuestSuspendOptions {
  readonly maxBytes?: number | undefined
}

export interface GuestProgram<R = never> {
  readonly run: () => Effect.Effect<GuestOutcome, VmError | VmSnapshotError, R>
  readonly suspend: (options?: GuestSuspendOptions) => Effect.Effect<GuestOutcome, VmError | VmSuspendError>
}

export interface GuestRuntime<R = never> {
  readonly execute: (program: string, options?: GuestRunOptions) => Effect.Effect<unknown, VmError, R>
  readonly program: (program: string, options?: GuestRunOptions) => GuestProgram<R>
  readonly resume: (state: Uint8Array) => GuestProgram<R>
}

const decodeRunnerResult = Schema.decodeEffect(VmResult)

export const settleRun = (result: Runtime.Result): Effect.Effect<unknown, VmError> =>
  decodeRunnerResult(result).pipe(Effect.orDie, Effect.flatMap(settleVmResult))

const settleOutcome = (outcome: Runtime.Outcome): Effect.Effect<GuestOutcome, VmError> =>
  outcome.ok === "suspended"
    ? Effect.succeed(SuspendedOutcome.make({ state: toBytes(outcome.state) }))
    : Effect.map(settleRun(outcome), (value) => CompletedOutcome.make({ value }))

const timeoutMillis = (timeout: Duration.Input | undefined): number | undefined => {
  if (timeout === undefined) {
    return undefined
  }

  const millis = Duration.toMillis(Duration.fromInputUnsafe(timeout))

  return Number.isFinite(millis) ? Math.max(1, Math.ceil(millis)) : undefined
}

const limitsOf = (options: GuestRuntimeOptions<GuestGlobals>): Runtime.Limits => {
  const limits: Types.Mutable<Runtime.Limits> = {}
  const timeoutMs = timeoutMillis(options.timeout)

  if (timeoutMs !== undefined) {
    limits.timeoutMs = timeoutMs
  }

  if (options.maxOutputBytes !== undefined) {
    limits.maxOutputBytes = options.maxOutputBytes
  }

  return limits
}

const suspendOptionsOf = (options: GuestSuspendOptions | undefined): Runtime.SuspendOptions | undefined =>
  options?.maxBytes === undefined ? undefined : { maxBytes: options.maxBytes }

const programOptionsOf = (run: GuestRunOptions | undefined): Runtime.ProgramOptions => ({
  bindings: run?.bindings,
  typescript: run?.typescript,
})

const toSuspendError = (cause: Runtime.SuspendError) =>
  new VmSuspendError({ message: cause.message, stage: "suspend", running: cause.running, cause })

const toSnapshotError = (cause: SnapshotError) =>
  new VmSnapshotError({ message: cause.message, stage: "resume", cause })

const neverFails = (impossible: never): never => impossible

const wrapProgram = <R, E>(
  program: Runtime.Program<R, E>,
  toRunError: (failure: E) => VmSnapshotError
): GuestProgram<R> => ({
  run: () => program.run().pipe(Effect.mapError(toRunError), Effect.flatMap(settleOutcome)),
  suspend: (options) =>
    program.suspend(suspendOptionsOf(options)).pipe(Effect.mapError(toSuspendError), Effect.flatMap(settleOutcome)),
})

export const makeGuestRuntime = <const G extends GuestGlobals = NoGuestGlobals>(
  options: GuestRuntimeOptions<G> = {}
): GuestRuntime<GuestServices<G>> => {
  const runtime = Runtime.make({
    typescript: options.typescript ?? false,
    translate: options.translate,
    limits: limitsOf(options),
    continuationKey: options.continuationKey,
    globals: options.globals,
  })

  return {
    execute: (program, run) => runtime.execute(program, programOptionsOf(run)).pipe(Effect.flatMap(settleRun)),
    program: (program, run) => wrapProgram(runtime.program(program, programOptionsOf(run)), neverFails),
    resume: (state) => wrapProgram(runtime.resume(state), toSnapshotError),
  }
}
