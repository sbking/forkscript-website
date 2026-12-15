import { Router } from "@effect/ui"
import { BrowserRouter, HtmlHydrate } from "@effect/ui/html"
import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { Effect, Layer, Schema } from "effect"

import { App } from "./app.ts"
import { AppRouteSchema } from "./routes.ts"
import { Bookmarks } from "./services/bookmarks.ts"
import { workerLayer } from "./services/worker-story-vm.ts"

installBrowserYieldShim()

const spawnVm = () =>
  new Worker(new URL("worker/story.worker.ts", import.meta.url), { type: "module", name: "forkstory-vm" })

const BrowserPlatform = Layer.mergeAll(workerLayer(spawnVm), Bookmarks.layerBrowser)

const PageState = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))

const PageKeys = Schema.Struct({
  "~deferred": Schema.optionalKey(Schema.Array(Schema.String)),
  "~reported": Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  "~static": Schema.optionalKey(Schema.Boolean),
  "~key": Schema.optionalKey(Schema.String),
})

const hydrate = Effect.gen(function* entryStep1() {
  const root = document.querySelector("#app")

  if (root === null) {
    return yield* Effect.die("The page has no #app element")
  }

  const state = yield* Schema.decodeEffect(PageState)(document.querySelector("#state")?.textContent ?? "{}")
  yield* Schema.decodeEffect(PageKeys)(state)
  const app = yield* HtmlHydrate.hydrateEffect(App, Router.props(AppRouteSchema), root, state)
  yield* app.adopted
  document.documentElement.dataset.hydrated = "true"

  return yield* Effect.never
}).pipe(
  Effect.scoped,
  Effect.provide([BrowserRouter.layer({ routes: AppRouteSchema, base: import.meta.env.BASE_URL }), BrowserPlatform])
)

Effect.runFork(hydrate)
