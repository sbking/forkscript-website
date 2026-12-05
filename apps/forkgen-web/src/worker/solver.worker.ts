import { TypeScriptStripper } from "@forkscript-website/forkscript-runtime"
/**
 * The solver's module Web Worker: the inline engine behind `SolverProtocol`. Each call runs in its own fiber; the
 * page's cancellation interrupts it, which aborts the run inside the ForkScript VM.
 */
import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { attachWorkerEndpoint } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect } from "effect"

import { makeSolverEngine } from "../services/SolverEngine.ts"
import { SolverProtocol } from "../services/SolverProtocol.ts"

// The VM yields between bytecode slices with `setImmediate`, which a Worker lacks: install it before the VM starts.
installBrowserYieldShim()

const serve = Effect.gen(function* () {
  const engine = yield* makeSolverEngine
  yield* attachWorkerEndpoint(SolverProtocol, { Solve: (request) => engine.solve(request) })
  return yield* Effect.never
})

Effect.runFork(serve.pipe(Effect.scoped, Effect.provide(TypeScriptStripper.layer)))
