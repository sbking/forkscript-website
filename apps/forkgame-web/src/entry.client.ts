import { Router } from "@effect/ui"
import { BrowserRouter, HtmlHydrate } from "@effect/ui/html"
import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { Effect, Layer, Schema } from "effect"

import { ForkGameVm } from "#services/fork-game-vm"
import { Preferences } from "#services/preferences"
import { SaveLinks } from "#services/save-links"
import { SoundEngine } from "#services/sound-engine"

import { loadAudioBank } from "../client/audio-bank.ts"
import { App } from "./app.ts"
import { AppRoutes } from "./routes.ts"

installBrowserYieldShim()

const spawnVm = () =>
  new Worker(new URL("worker/game.worker.ts", import.meta.url), { type: "module", name: "forkgame-vm" })

const BrowserPlatform = Layer.mergeAll(
  ForkGameVm.layerWorker(spawnVm),
  SoundEngine.layerBrowser(loadAudioBank),
  Preferences.layerBrowser,
  SaveLinks.layerBrowser
)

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
  const container = document.querySelector("#app")

  if (container === null) {
    return yield* Effect.die(new Error("Missing app container"))
  }

  const root = yield* HtmlHydrate.hydrateEffect(App, Router.props(AppRoutes), container, state)
  yield* root.adopted
  document.documentElement.dataset.hydrated = "true"

  return yield* Effect.never
}).pipe(
  Effect.scoped,
  Effect.provide([BrowserRouter.layer({ routes: AppRoutes, base: import.meta.env.BASE_URL }), BrowserPlatform])
)

Effect.runFork(hydrate)
