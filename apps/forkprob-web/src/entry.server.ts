/**
 * The server entry `@effect/ui/html/HtmlServerVite` loads: in `vite dev` it renders every page, and in `vite build`
 * it becomes `dist/server/index.js`, the web handler `src/server.ts` serves.
 *
 * The server runs the route's inference in-process on the ForkScript VM, so the first response already holds the
 * real posterior, telemetry and survival tree; the client adopts that run instead of running it again.
 */
import { layerHttp } from "@effect/ui/html/HtmlServerHttp"
import { Layer } from "effect"
import { document } from "virtual:@effect/ui/document"

import { App } from "./App.ts"
import { AppRoute } from "./routes.ts"
import { ProbEngine } from "./services/ProbEngine.ts"

export default layerHttp(App, {
  routes: AppRoute,
  document,
  base: import.meta.env.BASE_URL,
  // The slowest bundled run (exact TrueSkill, 2,401 worlds) takes well under a second.
  budget: "20 seconds",
}).pipe(Layer.provide(ProbEngine.layerInline))

/** Written to `dist/client/index.html`, for a static host. `src/server.ts` renders `/` live instead. */
export const prerender = [AppRoute.Lab.href()]
