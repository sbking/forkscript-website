import { Router } from "@effect/ui"
import { BrowserRouter, HtmlHydrate } from "@effect/ui/html"
import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { Effect, Schema } from "effect"

import { App } from "./app.ts"
import { AppRoute } from "./routes.ts"
import { RaceEngine } from "./services/race-engine.ts"

installBrowserYieldShim()

const spawnRace = () => new Worker(new URL("worker/race.worker.ts", import.meta.url), { type: "module" })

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

const hydrate = Effect.gen(function* hydrate() {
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
    RaceEngine.layerBrowser(spawnRace),
  ])
)

Effect.runFork(hydrate)
