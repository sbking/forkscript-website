import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { attachWorkerEndpoint } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect } from "effect"

import { PatchProtocol } from "../domain/patchbay.ts"
import { PatchVm } from "../services/patch-vm.ts"

installBrowserYieldShim()

const serve = Effect.gen(function* servePatchWorker() {
  const vm = yield* PatchVm

  yield* attachWorkerEndpoint(PatchProtocol, {
    RunPatch: (request) => vm.runPatch(request),
  })

  return yield* Effect.never
}).pipe(Effect.scoped, Effect.provide(PatchVm.layerInline))

Effect.runFork(serve)
