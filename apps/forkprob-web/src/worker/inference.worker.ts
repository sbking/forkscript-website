/**
 * The inference worker: the inline engine behind the shared `WorkerChannel` endpoint, so a long enumeration runs off
 * the page's thread. Each call runs in its own fiber; the page's cancellation interrupts it, which aborts the VM run.
 */
import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { attachWorkerEndpoint } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect } from "effect"

import { InferenceProtocol } from "../domain/Inference.ts"
import { ProbEngine } from "../services/ProbEngine.ts"

// The VM yields between bytecode slices with `setImmediate`, which a Worker lacks: install it before the VM starts.
installBrowserYieldShim()

const serve = Effect.gen(function* () {
  const engine = yield* ProbEngine
  yield* attachWorkerEndpoint(InferenceProtocol, { Infer: (request) => engine.run(request) })
  return yield* Effect.never
}).pipe(Effect.scoped, Effect.provide(ProbEngine.layerInline))

Effect.runFork(serve)
