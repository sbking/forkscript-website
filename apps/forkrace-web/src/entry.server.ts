/**
 * The server entry `@effect/ui/html/HtmlServerVite` loads: in `vite dev` it renders every page, and in `vite build`
 * it becomes `dist/server/index.js`, the web handler `src/server.ts` serves.
 *
 * The server explores the route's PR in-process on the ForkScript VM, so the first response already holds every
 * interleaving, every camera and the incident on program; the client adopts that exploration instead of running it
 * again.
 */
import { layerHttp } from "@effect/ui/html/HtmlServerHttp"
import { Layer } from "effect"
import { document } from "virtual:@effect/ui/document"

import { App } from "./App.ts"
import { AppRoute } from "./routes.ts"
import { RaceEngine } from "./services/RaceEngine.ts"

export default layerHttp(App, {
  routes: AppRoute,
  document,
  base: import.meta.env.BASE_URL,
  // The largest bundled exploration (24 schedules) takes well under a second.
  budget: "20 seconds",
}).pipe(Layer.provide(RaceEngine.layerInline))

/** Written to `dist/client/index.html`, for a static host. `src/server.ts` renders `/` live instead. */
export const prerender = [AppRoute.Lab.href()]
