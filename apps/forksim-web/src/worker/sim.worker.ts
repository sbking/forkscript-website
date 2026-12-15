import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { attachWorkerEndpoint } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect } from "effect"

import { SimProtocol } from "../domain/sim.ts"
import { layerInline } from "../services/sim-engine-typescript.ts"
import { SimEngine } from "../services/sim-engine.ts"

installBrowserYieldShim()

const serve = Effect.gen(function* serve() {
  const engine = yield* SimEngine
  yield* attachWorkerEndpoint(SimProtocol, { Run: (request) => engine.run(request) })

  return yield* Effect.never
}).pipe(Effect.scoped, Effect.provide(layerInline("browser-ts-worker")))

Effect.runFork(serve)
