/**
 * forkprob's inference engine entrypoint: the guest program that runs inside the ForkScript VM.
 *
 * The engine is organized into focused guest modules under `src/guest/engine/`:
 * - `types.ts` — shared internal types built on canonical `@forkscript-website/forkscript-runtime` VM types
 * - `primitives.guest.ts` — math, choice builders, posterior aggregation, and shared VM context
 * - `exact.guest.ts` — Exact enumeration handler and Continuation Survival Tree builder
 * - `importance.guest.ts` — Importance sampling handler and convergence trace
 * - `smc.guest.ts` — Sequential Monte Carlo particle filter with mid-loop `k.clone()` / `k.abort()`
 *
 * `scripts/build-guest.ts` strips each module's TypeScript types line for line and assembles them
 * into `prob.guest.bundle.ts`. The host appends the compiled model factory and runs `runInference`.
 */
import type { EngineReport, EngineRequest } from "../domain/Engine.ts"
import type { ExactModule } from "./engine/exact.guest.ts"
import type { ImportanceModule } from "./engine/importance.guest.ts"
import type { PrimitivesModule } from "./engine/primitives.guest.ts"
import type { SmcModule } from "./engine/smc.guest.ts"
import type { ModelFactory } from "./engine/types.ts"

declare const createEngineContext: PrimitivesModule["createEngineContext"]
declare const runExact: ExactModule["runExact"]
declare const runImportance: ImportanceModule["runImportance"]
declare const runSmc: SmcModule["runSmc"]

/** The engine entrypoint. `modelFactory` instantiates the compiled model; `request` is bound by the host. */
function runInference(modelFactory: ModelFactory, request: EngineRequest): EngineReport {
  const context = createEngineContext(modelFactory, request)
  if (request.mode === "exact") return runExact(context)
  if (request.mode === "importance") return runImportance(context)
  return runSmc(context)
}

/** The entry function, by the name the program `ProbEngine` builds calls it. */
export interface GuestEntries {
  readonly runInference: typeof runInference
}
