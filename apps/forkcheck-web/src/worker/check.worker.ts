import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { Effect } from "effect"

import { attachChecker, CheckerClient } from "#services/checker-client"

installBrowserYieldShim()

Effect.runFork(
  attachChecker().pipe(Effect.andThen(Effect.never), Effect.scoped, Effect.provide(CheckerClient.layerInline))
)
