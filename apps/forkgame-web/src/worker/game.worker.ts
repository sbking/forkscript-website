import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { Effect } from "effect"

import { ForkGameVm } from "#services/fork-game-vm"
import { serveGame } from "#services/worker-game-vm"

installBrowserYieldShim()

const program = Effect.gen(function* runGameWorker() {
  const vm = yield* ForkGameVm
  yield* serveGame(vm)

  return yield* Effect.never
})

Effect.runFork(program.pipe(Effect.scoped, Effect.provide(ForkGameVm.layerInline)))
