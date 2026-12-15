import { Router } from "@effect/ui"
import { BrowserRouter, HtmlHydrate } from "@effect/ui/html"
import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { Effect, Schema } from "effect"

import { CheckerClient } from "#services/checker-client"
import { Clipboard } from "#services/clipboard"
import { Preferences } from "#services/preferences"
import { SoundEngine } from "#services/sound-engine"

import { App } from "./app.ts"
import { AppRoute } from "./routes.ts"

installBrowserYieldShim()

const spawnChecker = () => new Worker(new URL("worker/check.worker.ts", import.meta.url), { type: "module" })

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

const hydrate = Effect.gen(function* hydrateStudio() {
  const state = yield* Schema.decodeEffect(HydrationState)(document.querySelector("#state")?.textContent ?? "{}")
  const container = document.querySelector("#app")

  if (container === null) {
    return yield* Effect.die(new Error("The page has no #app element to hydrate"))
  }

  const root = yield* HtmlHydrate.hydrateEffect(App, Router.props(AppRoute), container, state)
  yield* root.adopted
  document.documentElement.dataset.hydrated = "true"

  return yield* Effect.never
}).pipe(
  Effect.scoped,
  Effect.provide([
    BrowserRouter.layer({ routes: AppRoute, base: import.meta.env.BASE_URL }),
    CheckerClient.layerBrowser(spawnChecker),
    Clipboard.layerBrowser,
    Preferences.layerBrowser,
    SoundEngine.layerBrowser,
  ])
)

Effect.runFork(hydrate)
