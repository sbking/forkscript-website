/**
 * The server entry `@effect/ui/html/HtmlServerVite` loads: in `vite dev` it renders every page, and in `vite build`
 * it becomes `dist/server/index.js`, the web handler `src/server.ts` serves.
 *
 * The server checks the bundled model in-process, so the first response already shows the verdict, swimlane and
 * decision tree; the client adopts that check instead of running it again. The clipboard and the stored
 * preferences are the browser's: the server renders with in-memory stand-ins that nothing reads.
 */
import { layerHttp } from "@effect/ui/html/HtmlServerHttp"
import { Layer } from "effect"
import { document } from "virtual:@effect/ui/document"

import { App } from "./App.ts"
import { AppRoute } from "./routes.ts"
import { CheckerClient } from "./services/CheckerClient.ts"
import { Clipboard } from "./services/Clipboard.ts"
import { Preferences } from "./services/Preferences.ts"

export default layerHttp(App, {
  routes: AppRoute,
  document,
  base: import.meta.env.BASE_URL,
  // The slowest bundled model checks in well under this; an edited model never reaches the server.
  budget: "20 seconds",
}).pipe(Layer.provide([CheckerClient.layerInline, Clipboard.layerMemory, Preferences.layerMemory()]))

/** Written to `dist/client/index.html`, for a static host. `src/server.ts` renders `/` live instead. */
export const prerender = [AppRoute.Studio.href()]
