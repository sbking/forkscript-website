import { settleVmResult, VmBudgetExceededError, VmResult } from "@forkscript-website/forkscript-runtime"
import type { VmError } from "@forkscript-website/forkscript-runtime"
import { Config, Context, Duration, Effect, FileSystem, Layer, Option, Path, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

import { RustRunnerError } from "../domain/errors/rust-runner-error.ts"

export interface RustExecuteOptions {
  readonly timeout: Duration.Input
}

const decodeRunnerOutput = Schema.decodeEffect(Schema.fromJsonString(VmResult))

const HANG_GRACE = Duration.seconds(5)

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
    : yield* path.fromFileUrl(new URL("../../../../forkcheck/rust-runner/target", import.meta.url)).pipe(
        Effect.mapError(
          (badUrl) =>
            new RustRunnerError({
              reason: "MissingBinary",
              message: `Can't locate the Rust runner: ${badUrl.message}`,
            })
        )
      )

  return path.join(target, "release", binaryName)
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

      const run = Effect.fnUntraced(function* run(payload: string) {
        const handle = yield* spawner.spawn(
          ChildProcess.make(binary, [], {
            stdin: { stream: Stream.encodeText(Stream.make(payload)) },
            forceKillAfter: "1 second",
          })
        )

        return yield* Effect.all(
          {
            stdout: Stream.mkString(Stream.decodeText(handle.stdout)),
            stderr: Stream.mkString(Stream.decodeText(handle.stderr)),
            exitCode: handle.exitCode,
          },
          { concurrency: "unbounded" }
        )
      }, Effect.scoped)

      const execute = Effect.fn("RustRunner.execute")(function* execute(program: string, options: RustExecuteOptions) {
        const exists = yield* fs.exists(binary).pipe(Effect.orElseSucceed(() => false))

        if (!exists) {
          return yield* new RustRunnerError({
            reason: "MissingBinary",
            message:
              `Rust runner not built: ${binary}. Run \`pnpm build:rust\` from the workspace root ` +
              "(cargo build --release --locked in forkcheck/rust-runner), or set FORKCHECK_RUST_RUNNER.",
          })
        }

        const timeout = Duration.fromInputUnsafe(options.timeout)
        const payload = JSON.stringify({ source: program, options: { timeoutMs: Duration.toMillis(timeout) } })

        const output = yield* run(payload).pipe(
          Effect.mapError(
            (spawnFailure) => new RustRunnerError({ reason: "SpawnFailed", message: spawnFailure.message })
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
          })
        }

        const result = yield* decodeRunnerOutput(output.stdout).pipe(
          Effect.mapError((malformed) => new RustRunnerError({ reason: "MalformedOutput", message: malformed.message }))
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
      execute: () =>
        Effect.fail(
          new RustRunnerError({ reason: "Unavailable", message: "The Rust VM is not available in this environment" })
        ),
    })
  )
}
