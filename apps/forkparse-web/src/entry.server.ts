import { layerHttp } from "@effect/ui/html/HtmlServerHttp"
import { Layer } from "effect"
import { document } from "virtual:@effect/ui/document"

import { App } from "./app.ts"
import { AppRoute } from "./routes.ts"
import { ParseEngine } from "./services/parse-engine.ts"

export default layerHttp(App, {
  routes: AppRoute,
  document,
  base: import.meta.env.BASE_URL,
  budget: "20 seconds",
}).pipe(Layer.provide(ParseEngine.layerInline))

export const prerender = [AppRoute.Atlas.href()]
