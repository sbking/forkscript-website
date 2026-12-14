import type { ForkScriptVm, TypeScriptStripper } from "@forkscript-website/forkscript-runtime"
import { Context, Effect, FileSystem, Layer } from "effect"

import { ModelFileError } from "../domain/errors/model-file-error.ts"
import type { CheckOptionsInput } from "../domain/model.ts"
import type { CheckResult } from "../domain/result.ts"
import { RustRunner } from "./rust-runner.ts"
import { sourceCheckOperations } from "./source-check-engine.ts"
import type { CheckError, SourceChecks } from "./source-check-engine.ts"

export const readModelFile = (fs: FileSystem.FileSystem, path: string) =>
  fs.readFileString(path).pipe(Effect.mapError((cause) => new ModelFileError({ path, message: cause.message, cause })))

export class ForkCheckEngine extends Context.Service<
  ForkCheckEngine,
  SourceChecks & {
    readonly checkFile: (
      path: string,
      options?: CheckOptionsInput
    ) => Effect.Effect<CheckResult, CheckError | ModelFileError>
  }
>()("@forkscript-website/forkcheck-core/ForkCheckEngine") {
  static readonly layer: Layer.Layer<
    ForkCheckEngine,
    never,
    TypeScriptStripper | ForkScriptVm | RustRunner | FileSystem.FileSystem
  > = Layer.effect(
    ForkCheckEngine,
    Effect.gen(function* layer() {
      const rust = yield* RustRunner
      const fs = yield* FileSystem.FileSystem
      const checks = yield* sourceCheckOperations(rust.execute)

      const checkFile = Effect.fn("ForkCheckEngine.checkFile")(function* checkFile(
        path: string,
        options?: CheckOptionsInput
      ) {
        const source = yield* readModelFile(fs, path)

        return yield* checks.checkSource(source, options)
      })

      return ForkCheckEngine.of({ ...checks, checkFile })
    })
  )
}
