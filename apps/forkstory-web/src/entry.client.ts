import { Router } from "@effect/ui"
import { BrowserRouter, HtmlHydrate } from "@effect/ui/html"
/**
 * The browser entry: adopts the page the server rendered, with its Model and its `LoadInitialStage` result, then
 * opens live sessions in the ForkScript VM, which runs in a module Web Worker.
 */
import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { Effect, Layer, Schema } from "effect"

import { App } from "./App.ts"
import { AppRoute } from "./routes.ts"
import { Bookmarks } from "./services/Bookmarks.ts"
import { StoryVm } from "./services/StoryVm.ts"

// The ForkScript VM yields with `setImmediate`, which browsers lack; the inline fallback needs it on this thread.
installBrowserYieldShim()

// Vite bundles the worker from this `new Worker(new URL(...))` expression, so it stays in the browser entry.
const spawnVm = () =>
  new Worker(new URL("./worker/story.worker.ts", import.meta.url), { type: "module", name: "forkstory-vm" })

const BrowserPlatform = Layer.mergeAll(StoryVm.layerWorker(spawnVm), Bookmarks.layerBrowser)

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
  const root = document.getElementById("app")
  if (root === null) return yield* Effect.die("The page has no #app element")
  const state = yield* Schema.decodeEffect(PageState)(document.getElementById("state")?.textContent ?? "{}")
  yield* Schema.decodeEffect(PageKeys)(state)
  const app = yield* HtmlHydrate.hydrateEffect(App, Router.props(AppRoute), root, state)
  yield* app.adopted
  document.documentElement.dataset["hydrated"] = "true"
  return yield* Effect.never
}).pipe(
  Effect.scoped,
  Effect.provide([BrowserRouter.layer({ routes: AppRoute, base: import.meta.env.BASE_URL }), BrowserPlatform])
)

Effect.runFork(hydrate)
