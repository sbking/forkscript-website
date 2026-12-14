import { Router } from "@effect/ui"
import { BrowserRouter, HtmlHydrate } from "@effect/ui/html"
import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { Effect, Schema } from "effect"

import { DeckVm } from "#services/deck-vm"
import { SoundEngine } from "#services/sound-engine"

import { App } from "./app.ts"
import { AppRoutes } from "./routes.ts"

installBrowserYieldShim()

const spawnVm = () =>
  new Worker(new URL("worker/deck.worker.ts", import.meta.url), { type: "module", name: "forkdeck-vm" })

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

const hydrate = Effect.gen(function* runHydrate() {
  const state = yield* Schema.decodeEffect(HydrationState)(document.querySelector("#state")?.textContent ?? "{}")
  const container = document.querySelector("#app")

  if (container === null) {
    return yield* Effect.die(new Error("The page has no #app element to hydrate"))
  }

  const root = yield* HtmlHydrate.hydrateEffect(App, Router.props(AppRoutes), container, state)
  yield* root.adopted
  document.documentElement.dataset.hydrated = "true"

  return yield* Effect.never
}).pipe(
  Effect.scoped,
  Effect.provide([
    BrowserRouter.layer({ routes: AppRoutes, base: import.meta.env.BASE_URL }),
    DeckVm.layerWorker(spawnVm),
    SoundEngine.layerBrowser,
  ])
)

Effect.runFork(hydrate)
