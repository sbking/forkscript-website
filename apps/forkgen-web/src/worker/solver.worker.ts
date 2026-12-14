import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { attachWorkerEndpoint } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect } from "effect"

import { SolverEngine } from "../services/solver-engine.ts"
import { SolverProtocol } from "../services/solver-protocol.ts"

installBrowserYieldShim()

const serve = Effect.gen(function* runServe() {
  const engine = yield* SolverEngine
  yield* attachWorkerEndpoint(SolverProtocol, { Solve: (request) => engine.solve(request) })

  return yield* Effect.never
})

Effect.runFork(serve.pipe(Effect.scoped, Effect.provide(SolverEngine.layer)))
