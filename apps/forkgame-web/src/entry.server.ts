import { layerHttp } from "@effect/ui/html/HtmlServerHttp"
import { Layer } from "effect"
import { document } from "virtual:@effect/ui/document"

import { ForkGameVm } from "#services/fork-game-vm"
import { Preferences } from "#services/preferences"
import { SaveLinks } from "#services/save-links"
import { SoundEngine } from "#services/sound-engine"

import { App } from "./app.ts"
import { AppRoutes } from "./routes.ts"

export const ServerPlatform = Layer.mergeAll(
  ForkGameVm.layerInline,
  SoundEngine.layerNoop,
  Preferences.layerMemory(),
  SaveLinks.layerMemory()
)

export default layerHttp(App, {
  routes: AppRoutes,
  document,
  base: import.meta.env.BASE_URL,

  budget: "5 seconds",
}).pipe(Layer.provide(ServerPlatform))

export const prerender = [AppRoutes.Play.href({ search: {} })]
