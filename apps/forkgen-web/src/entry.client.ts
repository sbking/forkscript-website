import { Router } from "@effect/ui"
import { BrowserRouter, HtmlHydrate } from "@effect/ui/html"
/**
 * The browser entry: adopts the page the server rendered, with its Model and its `InitialSolve` result, so the
 * opening plate is never solved twice. Later solves run in a module Web Worker.
 */
import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { Effect, Schema } from "effect"

import { App } from "./App.ts"
import { AppRoute } from "./routes.ts"
import { SolverClient } from "./services/SolverClient.ts"

// The ForkScript VM yields with `setImmediate`, which browsers lack; the inline fallback needs it on this thread.
installBrowserYieldShim()

// Vite bundles the worker from this `new Worker(new URL(...))` expression, so it stays in the browser entry.
const spawnSolver = () =>
  new Worker(new URL("./worker/solver.worker.ts", import.meta.url), { type: "module", name: "forkgen-solver" })

/**
 * The page state the server shipped in `<script id="state">`: a JSON object of each instance's state by path, plus
 * the renderer's own `~` keys, checked here. `@effect/ui` decodes each component's part with its own Schemas.
 */
const PageState = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))
const PageKeys = Schema.Struct({
  "~deferred": Schema.optionalKey(Schema.Array(Schema.String)),
  "~reported": Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  "~static": Schema.optionalKey(Schema.Boolean),
  "~key": Schema.optionalKey(Schema.String),
})

const hydrate = Effect.gen(function* () {
  const state = yield* Schema.decodeUnknownEffect(PageState)(document.getElementById("state")?.textContent ?? "{}")
  yield* Schema.decodeUnknownEffect(PageKeys)(state)
  const app = document.getElementById("app")
  if (app === null) return yield* Effect.die(new Error("The page has no #app element"))
  const root = yield* HtmlHydrate.hydrateEffect(App, Router.props(AppRoute), app, state)
  yield* root.adopted
  document.documentElement.dataset["hydrated"] = "true"
  return yield* Effect.never
}).pipe(
  Effect.scoped,
  Effect.provide([
    BrowserRouter.layer({ routes: AppRoute, base: import.meta.env.BASE_URL }),
    SolverClient.layerBrowser(spawnSolver),
  ])
)

Effect.runFork(hydrate)
