/**
 * The race worker: the inline engine behind the shared `WorkerChannel` endpoint, so an exploration runs off the
 * page's thread. Each call runs in its own fiber; the page's cancellation interrupts it, which aborts the VM run.
 */
import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { attachWorkerEndpoint } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect } from "effect"

import { RaceProtocol } from "../domain/RaceProtocol.ts"
import { RaceEngine } from "../services/RaceEngine.ts"

// The VM yields between bytecode slices with `setImmediate`, which a Worker lacks: install it before the VM starts.
installBrowserYieldShim()

const serve = Effect.gen(function* () {
  const engine = yield* RaceEngine
  yield* attachWorkerEndpoint(RaceProtocol, { Race: (request) => engine.run(request) })
  return yield* Effect.never
}).pipe(Effect.scoped, Effect.provide(RaceEngine.layerInline))

Effect.runFork(serve)
