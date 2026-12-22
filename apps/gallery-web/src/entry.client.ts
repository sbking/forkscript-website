import { Router } from "@effect/ui"
import { BrowserRouter, HtmlHydrate } from "@effect/ui/html"
import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { Effect, Schema } from "effect"

import { App } from "./app.ts"
import { AppRouteSchema } from "./routes.ts"
import { PatchVm } from "./services/patch-vm.ts"
import { layerBrowser } from "./worker/alchemy-transport.ts"

installBrowserYieldShim()

const spawnPatchWorker = () =>
  new Worker(new URL("worker/patch.worker.ts", import.meta.url), { type: "module", name: "forkscript-patchbay" })

const HydrationState = Schema.fromJsonString(
  Schema.StructWithRest(
    Schema.Struct({
      "~deferred": Schema.optionalKey(Schema.Array(Schema.String)),
      "~reported": Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
      "~static": Schema.optionalKey(Schema.Boolean),
      "~key": Schema.optionalKey(Schema.String),
    }),
    [Schema.Record(Schema.String, Schema.Unknown)]
  )
)

const hydrate = Effect.gen(function* hydrateRack() {
  const state = yield* Schema.decodeEffect(HydrationState)(document.querySelector("#state")?.textContent ?? "{}")
  const container = document.querySelector("#app")

  if (container === null) {
    return yield* Effect.die(new Error("The page has no #app element to hydrate"))
  }

  const root = yield* HtmlHydrate.hydrateEffect(App, Router.props(AppRouteSchema), container, state)

  yield* root.adopted
  document.documentElement.dataset.hydrated = "true"

  return yield* Effect.never
}).pipe(
  Effect.scoped,
  Effect.provide([
    BrowserRouter.layer({ routes: AppRouteSchema, base: import.meta.env.BASE_URL }),
    layerBrowser,
    PatchVm.layerBrowser(spawnPatchWorker),
  ])
)

Effect.runFork(hydrate)
