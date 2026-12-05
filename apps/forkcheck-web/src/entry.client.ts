import { Router } from "@effect/ui"
import { BrowserRouter, HtmlHydrate } from "@effect/ui/html"
/**
 * The browser entry: adopts the page the server rendered, with its Model and its `InitialCheck` result, and runs
 * further checks in Web Workers. It provides the browser's platform Layers: the Router, the check workers, the
 * clipboard and the stored preferences.
 */
import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { Effect, Schema } from "effect"

import { App } from "./App.ts"
import { AppRoute } from "./routes.ts"
import { CheckerClient } from "./services/CheckerClient.ts"
import { Clipboard } from "./services/Clipboard.ts"
import { Preferences } from "./services/Preferences.ts"

// The ForkScript VM yields between slices with `setImmediate`, which browsers lack. Checks normally run in the
// worker, which installs its own; the main thread needs it for the in-process fallback.
installBrowserYieldShim()

// Vite bundles the worker from this `new Worker(new URL(...))` expression, so it stays in the browser entry.
const spawnChecker = () => new Worker(new URL("./worker/check.worker.ts", import.meta.url), { type: "module" })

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
    CheckerClient.layerBrowser(spawnChecker),
    Clipboard.layerBrowser,
    Preferences.layerBrowser,
  ])
)

Effect.runFork(hydrate)
