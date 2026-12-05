/**
 * The server entry `@effect/ui/html/HtmlServerVite` loads: in `vite dev` it renders every page, and in `vite build`
 * it becomes `dist/server/index.js`, the web handler `src/server.ts` serves.
 *
 * The render runs the ForkScript VM in-process (`ForkGameVm.layerInline`), so the first response already shows the
 * level's real opening board, its turn counter, the root of the timeline and every control. The page then opens its
 * own live session in a Web Worker.
 */
import { layerHttp } from "@effect/ui/html/HtmlServerHttp"
import { Layer } from "effect"
import { document } from "virtual:@effect/ui/document"

import { App } from "./App.ts"
import { AppRoute } from "./routes.ts"
import { ForkGameVm } from "./services/ForkGameVm.ts"
import { Preferences } from "./services/Preferences.ts"
import { SaveLinks } from "./services/SaveLinks.ts"
import { SoundEngine } from "./services/SoundEngine.ts"

/** What the server render runs with: the VM in-process, and silence, defaults and no hash for the rest. */
export const ServerPlatform = Layer.mergeAll(
  ForkGameVm.layerInline,
  SoundEngine.layerNoop,
  Preferences.layerMemory(),
  SaveLinks.layerMemory()
)

export default layerHttp(App, {
  routes: AppRoute,
  document,
  base: import.meta.env.BASE_URL,
  // Opening a level in the VM takes milliseconds; waking a `?save=` token a little longer.
  budget: "5 seconds",
}).pipe(Layer.provide(ServerPlatform))

/** Written to `dist/client/index.html` for a static host. `src/server.ts` renders every page live instead. */
export const prerender = [AppRoute.Play.href({ search: {} })]
