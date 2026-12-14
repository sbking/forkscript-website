import { Router } from "@effect/ui"
import { BrowserRouter, HtmlHydrate } from "@effect/ui/html"
import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { Effect, Schema } from "effect"

import { App } from "./app.ts"
import { AppRoute } from "./routes.ts"
import { SolverClient } from "./services/solver-client.ts"

installBrowserYieldShim()

const spawnSolver = () =>
  new Worker(new URL("worker/solver.worker.ts", import.meta.url), { type: "module", name: "forkgen-solver" })

const PageState = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))

const PageKeys = Schema.Struct({
  "~deferred": Schema.optionalKey(Schema.Array(Schema.String)),
  "~reported": Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  "~static": Schema.optionalKey(Schema.Boolean),
  "~key": Schema.optionalKey(Schema.String),
})

const hydrate = Effect.gen(function* runHydrate() {
  const state = yield* Schema.decodeEffect(PageState)(document.querySelector("#state")?.textContent ?? "{}")
  yield* Schema.decodeEffect(PageKeys)(state)
  const app = document.querySelector("#app")

  if (app === null) {
    return yield* Effect.die(new Error("The page has no #app element"))
  }

  const root = yield* HtmlHydrate.hydrateEffect(App, Router.props(AppRoute), app, state)
  yield* root.adopted
  document.documentElement.dataset.hydrated = "true"

  return yield* Effect.never
}).pipe(
  Effect.scoped,
  Effect.provide([
    BrowserRouter.layer({ routes: AppRoute, base: import.meta.env.BASE_URL }),
    SolverClient.layerBrowser(spawnSolver),
  ])
)

Effect.runFork(hydrate)
