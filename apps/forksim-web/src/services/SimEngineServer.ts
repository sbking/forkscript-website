/**
 * The server's engine. It lives apart from `SimEngine.ts` so the browser bundle never carries the child-process code
 * or the binary's path.
 *
 * - An edited policy (`request.source !== null`) is untrusted code: the server runs it only in the Rust runner's child
 *   process, never in its own. Without the runner, when the runner breaks, or when the request asks for the
 *   TypeScript VM, the run ends in a typed `SimFailed` (`reason: "engine"`) that says where the edit can run instead:
 *   the browser's TS worker.
 * - A bundled template (`source === null`) is the server's own code: it runs on the Rust runner when the request asks
 *   for it, and falls back to the TypeScript VM in-process when the runner is missing or breaks, with the run saying
 *   where it happened and why. Server rendering relies on this, so a host without the binary still renders.
 */
import { TypeScriptStripper } from "@forkscript-website/forkscript-runtime"
import { Effect, Layer } from "effect"

import { RunBudget } from "../domain/Domains.ts"
import { SimFailed, type SimRequest, type SimRun } from "../domain/Sim.ts"
import { type RustRunnerFailure, RustSimRunner } from "./RustSimRunner.ts"
import { makeTsRun, SimEngine } from "./SimEngine.ts"
import { compileSim, settleSim, timeoutOf } from "./SimProgram.ts"

/**
 * Whether a Rust runner failure came after its process started, so the policy may already have run in it: it exited
 * abnormally, printed something that isn't a report, or stopped answering. `SpawnFailed` never started a process.
 */
export const failedAfterStart = (reason: RustRunnerFailure): boolean =>
  reason === "ExitedAbnormally" || reason === "MalformedOutput" || reason === "Hung"

/**
 * The failure for an edited policy the server won't run in-process: `why` says what stood in the way. `executed`
 * marks a runner that started the edit and then failed (see `SimFailed.mayHaveExecuted`); the elapsed time stays 0,
 * since the server has none it can vouch for.
 */
export const editedPolicyRefused = (
  request: SimRequest,
  why: string,
  rustAvailable: boolean,
  executed: boolean = false
): SimFailed =>
  new SimFailed({
    reason: "engine",
    message:
      `${why}. The server runs edited policies only in the isolated Rust VM process, never in-process: ` +
      "switch the engine to TS Sandbox to run this edit in an isolated browser sandbox.",
    line: null,
    vmKind: request.engine === "rust" ? "rust-native" : "server-ts",
    elapsedMs: 0,
    timeoutMs: timeoutOf(request),
    rustAvailable,
    ...(executed ? { mayHaveExecuted: true } : {}),
  })

export const layerServer: Layer.Layer<SimEngine, never, RustSimRunner> = Layer.effect(
  SimEngine,
  Effect.gen(function* () {
    const runner = yield* RustSimRunner
    const stripper = yield* TypeScriptStripper
    const ts = makeTsRun("server-ts", stripper)
    const withAvailability = (run: SimRun): SimRun =>
      run.rustAvailable === runner.available ? run : { ...run, rustAvailable: runner.available }
    const rust = Effect.fn("SimEngine.runRust")(function* (request: SimRequest) {
      yield* Effect.annotateCurrentSpan({ domain: request.domain, mode: request.mode, edited: request.source !== null })
      const compiled = yield* compileSim(request, { vmKind: "rust-native", rustAvailable: true }).pipe(
        Effect.provideService(TypeScriptStripper, stripper)
      )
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
        // The Rust VM enforced this ceiling (`Limits.max_heap_bytes`).
        maxHeapBytes: RunBudget.maxHeapBytes,
      })
    })
    const run = (request: SimRequest): Effect.Effect<SimRun, SimFailed> => {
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
        Effect.catchTag("RustRunnerError", (error) =>
          edited
            ? Effect.fail(
                editedPolicyRefused(
                  request,
                  `The Rust runner failed (${error.reason})`,
                  false,
                  failedAfterStart(error.reason)
                )
              )
            : Effect.map(ts(request, `Rust runner ${error.reason} · ran the server TS VM`), (run): SimRun => ({
                ...run,
                rustAvailable: false,
              }))
        )
      )
    }
    return SimEngine.of({ run })
  })
).pipe(Layer.provide(TypeScriptStripper.layer))
