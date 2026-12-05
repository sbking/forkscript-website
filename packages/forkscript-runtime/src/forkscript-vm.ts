import type { Duration } from "effect"
import { Context, Effect, Layer } from "effect"

import type { VmError } from "./errors.ts"
// oxlint-disable-next-line anti-slop-effect/no-service-constructor-imports -- makeGuestRuntime is a synchronous adapter over the ForkScript VM with no Effect requirements of its own; this Layer is the service that owns it.
import { makeGuestRuntime } from "./guest-runtime.ts"

export interface ExecuteOptions {
  readonly timeout?: Duration.Input | undefined
  readonly maxOutputBytes?: number | undefined
}

export class ForkScriptVm extends Context.Service<
  ForkScriptVm,
  {
    readonly execute: (program: string, options?: ExecuteOptions) => Effect.Effect<unknown, VmError>
  }
>()("@forkscript-website/forkscript-runtime/ForkScriptVm") {
  static readonly layer: Layer.Layer<ForkScriptVm> = Layer.succeed(
    ForkScriptVm,
    ForkScriptVm.of({
      execute: Effect.fn("ForkScriptVm.execute")(function* execute(program: string, options?: ExecuteOptions) {
        const runtime = makeGuestRuntime({ timeout: options?.timeout, maxOutputBytes: options?.maxOutputBytes })

        return yield* runtime.execute(program)
      }),
    })
  )
}
