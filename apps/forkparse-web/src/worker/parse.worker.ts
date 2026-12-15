import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { attachWorkerEndpoint } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect } from "effect"

import { ParseProtocol } from "../domain/parse.ts"
import { ParseEngine } from "../services/parse-engine.ts"

installBrowserYieldShim()

const serve = Effect.gen(function* serve() {
  const engine = yield* ParseEngine
  yield* attachWorkerEndpoint(ParseProtocol, { Parse: (request) => engine.run(request) })

  return yield* Effect.never
}).pipe(Effect.scoped, Effect.provide(ParseEngine.layerInline))

Effect.runFork(serve)
