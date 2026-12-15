import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { attachWorkerEndpoint } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect } from "effect"

import { ProbEngine } from "#services/prob-engine"

import { InferenceProtocol } from "../domain/inference.ts"

installBrowserYieldShim()

const serve = Effect.gen(function* serve() {
  const engine = yield* ProbEngine
  yield* attachWorkerEndpoint(InferenceProtocol, { Infer: (request) => engine.run(request) })

  return yield* Effect.never
}).pipe(Effect.scoped, Effect.provide(ProbEngine.layerInline))

Effect.runFork(serve)
