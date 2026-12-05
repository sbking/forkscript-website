import { Router } from "@effect/ui"
import { BrowserRouter, HtmlHydrate } from "@effect/ui/html"
/**
 * The browser entry: adopts the page the server rendered, with its Model and its `InitialWorkflowState` result, then
 * opens a live session in the ForkScript VM, which runs in a module Web Worker behind the shared `WorkerChannel`.
 */
import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { Effect, Layer, Schema } from "effect"

import { App } from "./App.ts"
import { AppRoute } from "./routes.ts"
import { FlowVm } from "./services/FlowVm.ts"
import { SaveLinks } from "./services/SaveLinks.ts"

// The ForkScript VM yields with `setImmediate`, which browsers lack; the inline fallback needs it on this thread.
installBrowserYieldShim()

// Vite bundles the worker from this `new Worker(new URL(...))` expression, so it stays in the browser entry.
const spawnVm = () =>
  new Worker(new URL("./worker/flow.worker.ts", import.meta.url), { type: "module", name: "forkflow-vm" })

const BrowserPlatform = Layer.mergeAll(FlowVm.layerWorker(spawnVm), SaveLinks.layerBrowser)

/**
 * The page state the server shipped in `<script id="state">`: each instance's state by path, plus the renderer's own
 * `~` keys, checked here. `@effect/ui` decodes each component's part with its own Schemas.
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
  Effect.provide([BrowserRouter.layer({ routes: AppRoute, base: import.meta.env.BASE_URL }), BrowserPlatform])
)

Effect.runFork(hydrate)
