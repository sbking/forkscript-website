import { Router } from "@effect/ui"
import { BrowserRouter, HtmlHydrate } from "@effect/ui/html"
/**
 * The browser entry: adopts the page the server rendered, with its Model and its `Inference` result, and runs
 * further inference in a Web Worker. It provides the browser's platform Layers: the Router and the engine.
 */
import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { Effect, Schema } from "effect"

import { App } from "./App.ts"
import { AppRoute } from "./routes.ts"
import { ProbEngine } from "./services/ProbEngine.ts"

// The ForkScript VM yields between slices with `setImmediate`, which browsers lack. Runs normally happen in the
// worker, which installs its own; the main thread needs it for the in-process fallback.
installBrowserYieldShim()

// Vite bundles the worker from this `new Worker(new URL(...))` expression, so it stays in the browser entry.
const spawnInference = () => new Worker(new URL("./worker/inference.worker.ts", import.meta.url), { type: "module" })

/**
 * The page state `HtmlServerHttp` writes into `<script id="state">`: each instance's saved state by path, and the
 * `~`-prefixed entries the hydrating runtime reads. `@effect/ui` decodes each instance's Model with its own Schema;
 * this checks the envelope, so malformed JSON fails here, with a message, rather than inside hydration.
 */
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

/**
 * The base the router reads this page's routes under. The standalone server answers both under the build's base and,
 * for a reverse proxy that strips it, at the bare root; a page loaded at the bare root routes from `/`, or the router
 * would find no route there and leave the page inert.
 */
const routerBase = (): string => {
  const configuredBase = import.meta.env.BASE_URL
  const pathname = window.location.pathname
  const atConfiguredBase =
    configuredBase === "/" || pathname === configuredBase.slice(0, -1) || pathname.startsWith(configuredBase)
  return atConfiguredBase ? configuredBase : "/"
}

const hydrate = Effect.gen(function* () {
  const state = yield* Schema.decodeEffect(HydrationState)(document.getElementById("state")?.textContent ?? "{}")
  const container = document.getElementById("app")
  if (container === null) return yield* Effect.die(new Error("The page has no #app element to hydrate"))
  const root = yield* HtmlHydrate.hydrateEffect(App, Router.props(AppRoute), container, state)
  yield* root.adopted
  document.documentElement.dataset["hydrated"] = "true"
  return yield* Effect.never
}).pipe(
  Effect.scoped,
  Effect.provide([
    BrowserRouter.layer({ routes: AppRoute, base: routerBase() }),
    ProbEngine.layerBrowser(spawnInference),
  ])
)

Effect.runFork(hydrate)
