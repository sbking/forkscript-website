/**
 * The server entry `@effect/ui/html/HtmlServerVite` loads: in `vite dev` it renders every page, and in `vite build`
 * it becomes `dist/server/index.js`, the web handler `src/server.ts` serves.
 *
 * The render solves in-process (`SolverClient.layerInline`), so the first response already holds the finished
 * blueprint plate, the metrics, the backtrack log and the replay, as plain SVG and HTML.
 */
import { layerHttp } from "@effect/ui/html/HtmlServerHttp"
import { Layer } from "effect"
import { document } from "virtual:@effect/ui/document"

import { App } from "./App.ts"
import { AppRoute } from "./routes.ts"
import { SolverClient } from "./services/SolverClient.ts"

export default layerHttp(App, {
  routes: AppRoute,
  document,
  base: import.meta.env.BASE_URL,
  // A default solve takes tens of milliseconds; the budget only guards a pathological one.
  budget: "5 seconds",
}).pipe(Layer.provide(SolverClient.layerInline))

/** Written to `dist/client/index.html` for a static host. `src/server.ts` renders every page live instead. */
export const prerender = [AppRoute.Studio.href({ search: {} })]
