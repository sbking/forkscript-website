import { TypeScriptStripper } from "@forkscript-website/forkscript-runtime"
import { Effect, Layer } from "effect"

import { RunBudget, timeoutOf } from "../domain/domains.ts"
import { SimFailed } from "../domain/sim.ts"
import type { SimRequest, SimRun } from "../domain/sim.ts"
import { RustSimRunner } from "./rust-sim-runner.ts"
import type { RustRunnerFailure } from "./rust-sim-runner.ts"
import { executeTypeScript } from "./sim-engine-typescript.ts"
import { SimEngine } from "./sim-engine.ts"
import { compileSim, settleSim } from "./sim-program.ts"

export const failedAfterStart = (reason: RustRunnerFailure): boolean =>
  reason === "ExitedAbnormally" || reason === "MalformedOutput" || reason === "Hung"

export const editedPolicyRefused = (
  request: SimRequest,
  why: string,
  rustAvailable: boolean,
  executed = false
): SimFailed => {
  const details = {
    reason: "engine",
    message:
      `${why}. The server runs edited policies only in the isolated Rust VM process, never in-process: ` +
      "switch the engine to TS Sandbox to run this edit in an isolated browser sandbox.",
    line: null,
    vmKind: request.engine === "rust" ? "rust-native" : "server-ts",
    elapsedMs: 0,
    timeoutMs: timeoutOf(request),
    rustAvailable,
  } as const

  return new SimFailed(executed ? { ...details, mayHaveExecuted: true } : details)
}

export const layerServer: Layer.Layer<SimEngine, never, RustSimRunner> = SimEngine.layer(
  Effect.gen(function* makeServer() {
    const runner = yield* RustSimRunner
    const stripper = yield* TypeScriptStripper

    const ts = (request: SimRequest, fallback: string | null = null) =>
      executeTypeScript("server-ts", stripper, request, fallback)

    const withAvailability = (run: SimRun): SimRun =>
      run.rustAvailable === runner.available ? run : { ...run, rustAvailable: runner.available }

    const rust = Effect.fn("SimEngine.runRust")(function* rust(request: SimRequest) {
      yield* Effect.annotateCurrentSpan({ domain: request.domain, mode: request.mode, edited: request.source !== null })

      const compiled = yield* compileSim(stripper, request, { vmKind: "rust-native", rustAvailable: true })

      const output = yield* runner.execute(compiled.program, {
        bindings: compiled.bindings,
        timeoutMs: compiled.timeoutMs,
        maxHeapBytes: RunBudget.maxHeapBytes,
        maxOutputBytes: RunBudget.maxOutputBytes,
      })

      return yield* settleSim(request, compiled, output.result, {
        vmKind: "rust-native",
        elapsedMs: output.elapsedMs,
        rustAvailable: true,
        fallback: null,
        maxHeapBytes: RunBudget.maxHeapBytes,
      })
    })

    const run = Effect.fn("SimEngine.runOnServer")((request: SimRequest): Effect.Effect<SimRun, SimFailed> => {
      const edited = request.source !== null

      if (request.engine !== "rust") {
        return edited
          ? Effect.fail(
              editedPolicyRefused(request, "The server's TypeScript VM runs only bundled templates", runner.available)
            )
          : Effect.map(ts(request), withAvailability)
      }

      if (!runner.available) {
        return edited
          ? Effect.fail(editedPolicyRefused(request, "The Rust runner isn't built on this server", false))
          : Effect.map(ts(request, "Rust runner not built on this server · ran the server TS VM"), withAvailability)
      }

      return rust(request).pipe(
        Effect.catchTag("RustRunnerError", (failure) =>
          edited
            ? Effect.fail(
                editedPolicyRefused(
                  request,
                  `The Rust runner failed (${failure.reason})`,
                  false,
                  failedAfterStart(failure.reason)
                )
              )
            : Effect.map(ts(request, `Rust runner ${failure.reason} · ran the server TS VM`), (fallback): SimRun => ({
                ...fallback,
                rustAvailable: false,
              }))
        )
      )
    })

    return run
  })
).pipe(Layer.provide(TypeScriptStripper.layer))
