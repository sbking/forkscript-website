import { layerHttp } from "@effect/ui/html/HtmlServerHttp"
import { Layer } from "effect"
import { document } from "virtual:@effect/ui/document"

import { DeckVm } from "#services/deck-vm"
import { SoundEngine } from "#services/sound-engine"

import { App } from "./app.ts"
import { AppRoutes } from "./routes.ts"

export default layerHttp(App, {
  routes: AppRoutes,
  document,
  base: import.meta.env.BASE_URL,
  budget: "8 seconds",
}).pipe(Layer.provide([DeckVm.layerInline, SoundEngine.layerNoop]))

export const prerender = [AppRoutes.Table.href()]
