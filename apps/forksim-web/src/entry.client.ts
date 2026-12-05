import { Router } from "@effect/ui"
import { BrowserRouter, HtmlHydrate } from "@effect/ui/html"
/**
 * The browser entry: adopts the console the server rendered, with its Model and its first stress pass, and runs
 * later simulations on the Rust VM over the server's API or the TypeScript VM in a Web Worker. It provides the
 * browser's platform Layers: the Router and the engine.
 */
import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { Effect, Schema } from "effect"

import { App } from "./App.ts"
import { AppRoute } from "./routes.ts"
import { SimEngine } from "./services/SimEngine.ts"

// The ForkScript VM yields between slices with `setImmediate`, which browsers lack. Runs normally happen in the
// worker, which installs its own; the main thread needs it for the in-page fallback.
installBrowserYieldShim()

// Vite bundles the worker from this `new Worker(new URL(...))` expression, so it stays in the browser entry.
const spawnSimulation = () => new Worker(new URL("./worker/sim.worker.ts", import.meta.url), { type: "module" })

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

const hydrate = Effect.gen(function* () {
  const state = yield* Schema.decodeUnknownEffect(HydrationState)(document.getElementById("state")?.textContent ?? "{}")
  const container = document.getElementById("app")
  if (container === null) return yield* Effect.die(new Error("The page has no #app element to hydrate"))
  const root = yield* HtmlHydrate.hydrateEffect(App, Router.props(AppRoute), container, state)
  yield* root.adopted
  document.documentElement.dataset["hydrated"] = "true"
  return yield* Effect.never
}).pipe(
  Effect.scoped,
  Effect.provide([
    BrowserRouter.layer({ routes: AppRoute, base: import.meta.env.BASE_URL }),
    // A page without Workers gets no spawner: templates still run in the page, and edits are refused there.
    SimEngine.layerBrowser(
      typeof Worker === "undefined" ? null : spawnSimulation,
      `${import.meta.env.BASE_URL}api/run`
    ),
  ])
)

Effect.runFork(hydrate)
