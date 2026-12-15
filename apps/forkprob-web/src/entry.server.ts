import { layerHttp } from "@effect/ui/html/HtmlServerHttp"
import { Layer } from "effect"
import { document } from "virtual:@effect/ui/document"

import { ProbEngine } from "#services/prob-engine"

import { App } from "./app.ts"
import { AppRoute } from "./routes.ts"

export default layerHttp(App, {
  routes: AppRoute,
  document,
  base: import.meta.env.BASE_URL,
  budget: "20 seconds",
}).pipe(Layer.provide(ProbEngine.layerInline))

export const prerender = [AppRoute.Lab.href()]
