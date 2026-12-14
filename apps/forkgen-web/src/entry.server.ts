import { layerHttp } from "@effect/ui/html/HtmlServerHttp"
import { Layer } from "effect"
import { document } from "virtual:@effect/ui/document"

import { App } from "./app.ts"
import { AppRoute } from "./routes.ts"
import { SolverClient } from "./services/solver-client.ts"

export default layerHttp(App, {
  routes: AppRoute,
  document,
  base: import.meta.env.BASE_URL,

  budget: "5 seconds",
}).pipe(Layer.provide(SolverClient.layerInline))

export const prerender = [AppRoute.Studio.href({ search: {} })]
