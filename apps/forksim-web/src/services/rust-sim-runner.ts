import { VmDiagnostic } from "@forkscript-website/forkscript-runtime"
import type { GuestBindings, VmResult } from "@forkscript-website/forkscript-runtime"
import { Config, Context, Duration, Effect, FileSystem, Layer, Option, Path, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

import { RustRunnerError } from "#domain/rust-runner-error"

export { RustRunnerError } from "#domain/rust-runner-error"

export type { RustRunnerFailure } from "#domain/rust-runner-error"

export interface RustRunOptions {
  readonly bindings: GuestBindings
  readonly timeoutMs: number
  readonly maxHeapBytes: number
  readonly maxOutputBytes: number
}

export interface RustRunOutput {
  readonly result: VmResult
  readonly elapsedMs: number
}

const RunnerLine = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    value: Schema.Unknown,
    valueTruncated: Schema.optionalKey(Schema.Boolean),
    elapsedMs: Schema.Finite,
  }),
  Schema.Struct({ ok: Schema.Literal(false), error: VmDiagnostic, elapsedMs: Schema.Finite }),
])

const runnerResult = (line: typeof RunnerLine.Type): VmResult => {
  if (!line.ok) {
    return { ok: false, error: line.error }
  }

  return line.valueTruncated === undefined
    ? { ok: true, value: line.value }
    : { ok: true, value: line.value, valueTruncated: line.valueTruncated }
}

const decodeRunnerLine = Schema.decodeUnknownEffect(Schema.fromJsonString(RunnerLine))

const HANG_GRACE = Duration.seconds(3)

export const binaryName = "forksim-rust-runner"

const detailOf = (error: { readonly message: string; readonly cause?: unknown }): string =>
  error.cause instanceof Error && error.cause.message !== ""
    ? `${error.message} (${error.cause.message})`
    : error.message

const resolveBinary = Effect.gen(function* resolveBinary() {
  const path = yield* Path.Path
  const fs = yield* FileSystem.FileSystem
  const explicit = yield* Config.option(Config.String("FORKSIM_RUST_RUNNER"))

  if (Option.isSome(explicit) && explicit.value.trim() !== "") {
    const value = explicit.value.trim()

    return value === "off" || value === "none" || value === "disabled" ? "" : path.resolve(value)
  }

  const targetDir = yield* Config.option(Config.String("CARGO_TARGET_DIR"))

  if (Option.isSome(targetDir) && targetDir.value.trim() !== "") {
    return path.join(path.resolve(targetDir.value), "release", binaryName)
  }

  const here = yield* path.fromFileUrl(new URL(import.meta.url)).pipe(Effect.orElseSucceed(() => ""))

  if (here === "") {
    return binaryName
  }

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
    if (yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false))) {
      return file
    }
  }

  return files[0] ?? binaryName
})

export class RustSimRunner extends Context.Service<
  RustSimRunner,
  {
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
    Effect.gen(function* layer() {
      const fs = yield* FileSystem.FileSystem
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const binary = yield* resolveBinary.pipe(Effect.orElseSucceed(() => binaryName))
      const available = binary !== "" && (yield* fs.exists(binary).pipe(Effect.orElseSucceed(() => false)))

      const spawn = Effect.fnUntraced(function* spawn(payload: string) {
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

      const execute = Effect.fn("RustSimRunner.execute")(function* execute(program: string, options: RustRunOptions) {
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

        return { result: runnerResult(line), elapsedMs: line.elapsedMs }
      })

      return RustSimRunner.of({ available, binary, execute })
    })
  )

  static readonly layerUnavailable: Layer.Layer<RustSimRunner> = Layer.succeed(
    RustSimRunner,
    RustSimRunner.of({
      available: false,
      binary: binaryName,
      execute: Effect.fn("RustSimRunner.unavailable")(() =>
        Effect.fail(
          new RustRunnerError({ reason: "Unavailable", message: "The Rust VM isn't available in this environment" })
        )
      ),
    })
  )
}
