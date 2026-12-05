/**
 * The simulation worker: the in-thread TypeScript VM engine behind the shared `WorkerChannel` endpoint, so a stress
 * pass or an auto-tune sweep never blocks the page. Each call runs in its own fiber; the page's cancellation
 * interrupts it, which aborts the VM run.
 */
import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { attachWorkerEndpoint } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect } from "effect"

import { SimProtocol } from "../domain/Sim.ts"
import { SimEngine } from "../services/SimEngine.ts"

// The VM yields between bytecode slices with `setImmediate`, which a Worker lacks: install it before the VM starts.
installBrowserYieldShim()

const serve = Effect.gen(function* () {
  const engine = yield* SimEngine
  yield* attachWorkerEndpoint(SimProtocol, { Run: (request) => engine.run(request) })
  return yield* Effect.never
}).pipe(Effect.scoped, Effect.provide(SimEngine.layerInline("browser-ts-worker")))

Effect.runFork(serve)
