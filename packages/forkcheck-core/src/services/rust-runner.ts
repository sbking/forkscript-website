import { settleVmResult, VmBudgetExceededError, VmResult } from "@forkscript-website/forkscript-runtime"
import type { VmError } from "@forkscript-website/forkscript-runtime"
import { Config, Context, Duration, Effect, FileSystem, Layer, Match, Option, Path, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

import { RustRunnerError } from "../domain/errors/rust-runner-error.ts"

export interface RustExecuteOptions {
  readonly timeout: Duration.Input
  readonly maxStdoutBytes?: number
  readonly maxStderrBytes?: number
}

const decodeRunnerOutput = Schema.decodeEffect(Schema.fromJsonString(VmResult))

const HANG_GRACE = Duration.seconds(5)

const MAX_STDOUT_BYTES = 64 * 1024 * 1024

const MAX_STDERR_BYTES = 256 * 1024

const binaryName = "forkcheck-rust-runner"

const resolveBinary = Effect.gen(function* resolveBinary() {
  const path = yield* Path.Path
  const explicit = yield* Config.option(Config.String("FORKCHECK_RUST_RUNNER"))

  if (Option.isSome(explicit)) {
    return path.resolve(explicit.value)
  }

  const targetDir = yield* Config.option(Config.String("CARGO_TARGET_DIR"))

  const target = Option.isSome(targetDir)
    ? path.resolve(targetDir.value)
    : yield* path.fromFileUrl(new URL(import.meta.url)).pipe(
        Effect.map((file) => path.resolve(path.dirname(file), "../../../../forkcheck/rust-runner/target")),
        Effect.mapError(
          (cause) =>
            new RustRunnerError({
              reason: "UnreadableBinary",
              message: `Can't locate the Rust runner: ${cause.message}`,
              cause,
            })
        )
      )

  return path.join(target, "release", binaryName)
})

const unreadableBinary = (binary: string, cause: Error) =>
  new RustRunnerError({ reason: "UnreadableBinary", message: `Can't run ${binary}: ${cause.message}`, cause })

const checkBinary = Effect.fn("RustRunner.checkBinary")(function* checkBinary(
  fs: FileSystem.FileSystem,
  binary: string
) {
  const info = yield* fs.stat(binary).pipe(
    Effect.mapError((cause) =>
      Match.value(cause.reason).pipe(
        Match.tag(
          "NotFound",
          () =>
            new RustRunnerError({
              reason: "MissingBinary",
              message:
                `Rust runner not built: ${binary}. Run \`pnpm build:rust\` from the workspace root ` +
                "(cargo build --release --locked in forkcheck/rust-runner), or set FORKCHECK_RUST_RUNNER.",
              cause,
            })
        ),
        Match.orElse(() => unreadableBinary(binary, cause))
      )
    )
  )

  if (info.type !== "File") {
    return yield* new RustRunnerError({
      reason: "UnreadableBinary",
      message: `Can't run ${binary}: expected a file, found ${info.type}`,
      cause: { type: info.type, mode: info.mode },
    })
  }

  return yield* fs.access(binary, { readable: true }).pipe(Effect.mapError((cause) => unreadableBinary(binary, cause)))
})

const readOutput = Effect.fnUntraced(function* readOutput<E>(
  stream: Stream.Stream<Uint8Array, E>,
  channel: "stdout" | "stderr",
  limit: number
) {
  const decoder = new TextDecoder()
  let remaining = Number.isSafeInteger(limit) && limit > 0 ? limit : 0
  let text = ""
  let truncated = false

  yield* Stream.runForEach(stream, (bytes) => {
    if (truncated) {
      return Effect.void
    }

    if (bytes.byteLength > remaining) {
      if (channel === "stdout") {
        return Effect.fail(
          new VmBudgetExceededError({ budget: "output", message: `Rust runner stdout exceeded ${limit} bytes` })
        )
      }

      truncated = true
    }

    const kept = bytes.subarray(0, remaining)
    remaining -= kept.byteLength
    text += decoder.decode(kept, { stream: true })

    return Effect.void
  })

  return truncated ? `${text}… [stderr truncated]` : text + decoder.decode()
})

export class RustRunner extends Context.Service<
  RustRunner,
  {
    readonly binary: string
    readonly execute: (
      program: string,
      options: RustExecuteOptions
    ) => Effect.Effect<unknown, VmError | RustRunnerError>
  }
>()("@forkscript-website/forkcheck-core/RustRunner") {
  static readonly layer: Layer.Layer<
    RustRunner,
    Config.ConfigError | RustRunnerError,
    FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
  > = Layer.effect(
    RustRunner,
    Effect.gen(function* layer() {
      const fs = yield* FileSystem.FileSystem
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const binary = yield* resolveBinary

      const run = Effect.fnUntraced(function* run(payload: string, options: RustExecuteOptions) {
        const handle = yield* spawner.spawn(
          ChildProcess.make(binary, [], {
            stdin: { stream: Stream.encodeText(Stream.make(payload)) },
            forceKillAfter: "1 second",
          })
        )

        return yield* Effect.all(
          {
            stdout: readOutput(handle.stdout, "stdout", options.maxStdoutBytes ?? MAX_STDOUT_BYTES),
            stderr: readOutput(handle.stderr, "stderr", options.maxStderrBytes ?? MAX_STDERR_BYTES),
            exitCode: handle.exitCode,
          },
          { concurrency: "unbounded" }
        )
      }, Effect.scoped)

      const execute = Effect.fn("RustRunner.execute")(function* execute(program: string, options: RustExecuteOptions) {
        yield* checkBinary(fs, binary)

        const timeout = Duration.fromInputUnsafe(options.timeout)
        const payload = JSON.stringify({ source: program, options: { timeoutMs: Duration.toMillis(timeout) } })

        const output = yield* run(payload, options).pipe(
          Effect.catchTag("PlatformError", (cause) =>
            Effect.fail(
              Match.value(cause.reason).pipe(
                Match.tag("PermissionDenied", () => unreadableBinary(binary, cause)),
                Match.orElse(() => new RustRunnerError({ reason: "SpawnFailed", message: cause.message, cause }))
              )
            )
          ),
          Effect.timeoutOrElse({
            duration: Duration.sum(timeout, HANG_GRACE),
            orElse: () =>
              Effect.fail(new VmBudgetExceededError({ budget: "time", message: "The Rust runner stopped responding" })),
          })
        )

        if (output.exitCode !== ChildProcessSpawner.ExitCode(0)) {
          return yield* new RustRunnerError({
            reason: "ExitedAbnormally",
            message: `Rust runner exited ${output.exitCode}: ${output.stderr.trim()}`,
            cause: { exitCode: output.exitCode, stderr: output.stderr },
          })
        }

        const result = yield* decodeRunnerOutput(output.stdout).pipe(
          Effect.mapError((cause) => new RustRunnerError({ reason: "MalformedOutput", message: cause.message, cause }))
        )

        return yield* settleVmResult(result)
      })

      return RustRunner.of({ binary, execute })
    })
  )

  static readonly layerUnavailable: Layer.Layer<RustRunner> = Layer.succeed(
    RustRunner,
    RustRunner.of({
      binary: binaryName,
      execute: () => Effect.fail(RustRunnerError.unavailable()),
    })
  )
}
