import { layerHttp } from "@effect/ui/html/HtmlServerHttp"
import { Layer } from "effect"
import { document } from "virtual:@effect/ui/document"

import { CheckerClient } from "#services/checker-client"
import { Clipboard } from "#services/clipboard"
import { Preferences } from "#services/preferences"
import { SoundEngine } from "#services/sound-engine"

import { App } from "./app.ts"
import { AppRoute } from "./routes.ts"

export default layerHttp(App, {
  routes: AppRoute,
  document,
  base: import.meta.env.BASE_URL,

  budget: "20 seconds",
}).pipe(
  Layer.provide([CheckerClient.layerInline, Clipboard.layerMemory, Preferences.layerMemory, SoundEngine.layerNoop])
)

export const prerender = [AppRoute.Studio.href()]
