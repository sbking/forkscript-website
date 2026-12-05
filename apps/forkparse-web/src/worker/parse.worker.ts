/**
 * The parse worker: the inline engine behind the shared `WorkerChannel` endpoint, so a catastrophic search runs off
 * the page's thread. Each call runs in its own fiber; the page's cancellation interrupts it, which aborts the VM run.
 */
import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { attachWorkerEndpoint } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect } from "effect"

import { ParseProtocol } from "../domain/Parse.ts"
import { ParseEngine } from "../services/ParseEngine.ts"

// The VM yields between bytecode slices with `setImmediate`, which a Worker lacks: install it before the VM starts.
installBrowserYieldShim()

const serve = Effect.gen(function* () {
  const engine = yield* ParseEngine
  yield* attachWorkerEndpoint(ParseProtocol, { Parse: (request) => engine.run(request) })
  return yield* Effect.never
}).pipe(Effect.scoped, Effect.provide(ParseEngine.layerInline))

Effect.runFork(serve)
