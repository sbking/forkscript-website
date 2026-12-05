/**
 * The ForkScript Rust VM, run as the `forksim-rust-runner` binary (`rust-runner/`). The program and its bindings go in
 * on stdin as `{ source, bindings, options: { timeoutMs, maxHeapBytes, maxOutputBytes } }`; the result comes back on
 * stdout as one line in the shared `VmResult` shape plus the runner's own `elapsedMs`, measured around the VM run.
 *
 * Each run is one child process in its own Scope: interrupting `execute` (a client that disconnected from the API,
 * an SSR render that was abandoned) closes the Scope, which terminates the process, and kills it a second later if
 * it hasn't exited. The VM enforces the time budget itself; a grace period past it bounds a runner that hangs.
 */
import { type GuestBindings, VmDiagnostic, type VmResult } from "@forkscript-website/forkscript-runtime"
import { Config, Context, Duration, Effect, FileSystem, Layer, Option, Path, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

export const RustRunnerFailure = Schema.Literals([
  "Unavailable",
  "SpawnFailed",
  "ExitedAbnormally",
  "MalformedOutput",
  "Hung",
])
export type RustRunnerFailure = typeof RustRunnerFailure.Type

/** The runner couldn't produce a VM result: not built, failed to start, crashed, hung, or printed garbage. */
export class RustRunnerError extends Schema.TaggedError<RustRunnerError, { readonly brand: unique symbol }>()(
  "RustRunnerError",
  { reason: RustRunnerFailure, message: Schema.String }
) {}

export interface RustRunOptions {
  readonly bindings: GuestBindings
  readonly timeoutMs: number
  readonly maxHeapBytes: number
  readonly maxOutputBytes: number
}

export interface RustRunOutput {
  readonly result: VmResult
  /** The runner's wall clock around `execute_with`, so process start-up isn't counted. */
  readonly elapsedMs: number
}

/** One line of runner output: a `VmResult` plus `elapsedMs`. */
const RunnerLine = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    value: Schema.Unknown,
    valueTruncated: Schema.optionalKey(Schema.Boolean),
    elapsedMs: Schema.Number,
  }),
  Schema.Struct({ ok: Schema.Literal(false), error: VmDiagnostic, elapsedMs: Schema.Number }),
])
const decodeRunnerLine = Schema.decodeUnknownEffect(Schema.fromJsonString(RunnerLine))

// The VM stops the program at its own budget; past that plus this grace, the runner itself is stuck.
const HANG_GRACE = Duration.seconds(3)

export const binaryName = "forksim-rust-runner"

/** A platform failure's own words, with the underlying cause (a signal that killed the child, say) when it has one. */
const detailOf = (error: { readonly message: string; readonly cause?: unknown }): string =>
  error.cause instanceof Error && error.cause.message !== ""
    ? `${error.message} (${error.cause.message})`
    : error.message

/**
 * Where the binary is: `FORKSIM_RUST_RUNNER`, else `$CARGO_TARGET_DIR/release`, else this app's own
 * `rust-runner/target/release`, found from this module in the source tree or in the built SSR bundle.
 */
const resolveBinary = Effect.gen(function* () {
  const path = yield* Path.Path
  const fs = yield* FileSystem.FileSystem
  const explicit = yield* Config.option(Config.String("FORKSIM_RUST_RUNNER"))
  if (Option.isSome(explicit) && explicit.value.trim() !== "") return path.resolve(explicit.value)
  const targetDir = yield* Config.option(Config.String("CARGO_TARGET_DIR"))
  if (Option.isSome(targetDir) && targetDir.value.trim() !== "") {
    return path.join(path.resolve(targetDir.value), "release", binaryName)
  }
  // This module is `src/services/RustSimRunner.ts` in the source tree and inlined into `dist/server/index.js` in the
  // build; the app root is two directories up from either. The path is built from this module's own URL at run time,
  // never written as a `new URL(literal, import.meta.url)`, which a bundler would copy into the client's assets.
  const here = yield* path.fromFileUrl(new URL(import.meta.url)).pipe(Effect.orElseSucceed(() => ""))
  if (here === "") return binaryName
  const files = [2, 3].map((up) =>
    path.resolve(
      path.dirname(here),
      ...Array.from({ length: up }, () => ".."),
      "rust-runner",
      "target",
      "release",
      binaryName
    )
  )
  for (const file of files) {
    if (yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false))) return file
  }
  return files[0] ?? binaryName
})

export class RustSimRunner extends Context.Service<
  RustSimRunner,
  {
    /** Whether the binary was found when the service was built. */
    readonly available: boolean
    readonly binary: string
    readonly execute: (program: string, options: RustRunOptions) => Effect.Effect<RustRunOutput, RustRunnerError>
  }
>()("@forkscript-website/forksim-web/RustSimRunner") {
  static readonly layer: Layer.Layer<
    RustSimRunner,
    never,
    FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
  > = Layer.effect(
    RustSimRunner,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const binary = yield* resolveBinary.pipe(Effect.orElseSucceed(() => binaryName))
      const available = yield* fs.exists(binary).pipe(Effect.orElseSucceed(() => false))

      /**
       * Spawns the runner, writes the request, and drains stdout and stderr together while waiting for its exit. Only a
       * failure to create the process is `SpawnFailed`. Once the process exists the policy may already be running in
       * it, so a failed read or exit (a child killed by a signal fails `exitCode`) is `ExitedAbnormally`.
       */
      const spawn = Effect.fnUntraced(function* (payload: string) {
        const handle = yield* spawner
          .spawn(
            ChildProcess.make(binary, [], {
              stdin: { stream: Stream.encodeText(Stream.make(payload)) },
              forceKillAfter: "1 second",
            })
          )
          .pipe(Effect.mapError((error) => new RustRunnerError({ reason: "SpawnFailed", message: error.message })))
        return yield* Effect.all(
          {
            stdout: Stream.mkString(Stream.decodeText(handle.stdout)),
            stderr: Stream.mkString(Stream.decodeText(handle.stderr)),
            exitCode: handle.exitCode,
          },
          { concurrency: "unbounded" }
        ).pipe(
          Effect.mapError(
            (error) =>
              new RustRunnerError({
                reason: "ExitedAbnormally",
                message: `The Rust runner ended abnormally: ${detailOf(error)}`,
              })
          )
        )
      }, Effect.scoped)

      const execute = Effect.fn("RustSimRunner.execute")(function* (program: string, options: RustRunOptions) {
        if (!available) {
          return yield* new RustRunnerError({
            reason: "Unavailable",
            message: `The Rust runner isn't built (${binaryName}); build it with \`pnpm build:rust\`.`,
          })
        }
        const payload = JSON.stringify({
          source: program,
          bindings: options.bindings,
          options: {
            timeoutMs: options.timeoutMs,
            maxHeapBytes: options.maxHeapBytes,
            maxOutputBytes: options.maxOutputBytes,
          },
        })
        const output = yield* spawn(payload).pipe(
          Effect.timeoutOrElse({
            duration: Duration.sum(Duration.millis(options.timeoutMs), HANG_GRACE),
            orElse: () =>
              Effect.fail(new RustRunnerError({ reason: "Hung", message: "The Rust runner stopped responding" })),
          })
        )
        if (output.exitCode !== ChildProcessSpawner.ExitCode(0)) {
          return yield* new RustRunnerError({
            reason: "ExitedAbnormally",
            message: `The Rust runner exited ${output.exitCode}: ${output.stderr.trim().slice(0, 400)}`,
          })
        }
        const line = yield* decodeRunnerLine(output.stdout.trim()).pipe(
          Effect.mapError((error) => new RustRunnerError({ reason: "MalformedOutput", message: error.message }))
        )
        const result: VmResult = line.ok
          ? line.valueTruncated === undefined
            ? { ok: true, value: line.value }
            : { ok: true, value: line.value, valueTruncated: line.valueTruncated }
          : { ok: false, error: line.error }
        return { result, elapsedMs: line.elapsedMs }
      })

      return RustSimRunner.of({ available, binary, execute })
    })
  )

  /** For hosts without the binary or child processes (browsers, most tests): every run fails with `Unavailable`. */
  static readonly layerUnavailable: Layer.Layer<RustSimRunner> = Layer.succeed(
    RustSimRunner,
    RustSimRunner.of({
      available: false,
      binary: binaryName,
      execute: () =>
        Effect.fail(
          new RustRunnerError({ reason: "Unavailable", message: "The Rust VM isn't available in this environment" })
        ),
    })
  )
}
