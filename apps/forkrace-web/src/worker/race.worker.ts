import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { attachWorkerEndpoint } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect } from "effect"

import { RaceProtocol } from "../domain/race-protocol.ts"
import { RaceEngine } from "../services/race-engine.ts"

installBrowserYieldShim()

const serve = Effect.gen(function* serve() {
  const engine = yield* RaceEngine
  yield* attachWorkerEndpoint(RaceProtocol, { Race: (request) => engine.run(request) })

  return yield* Effect.never
}).pipe(Effect.scoped, Effect.provide(RaceEngine.layerInline))

Effect.runFork(serve)
