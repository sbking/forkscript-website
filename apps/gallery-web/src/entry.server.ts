import { layerHttp } from "@effect/ui/html/HtmlServerHttp"
import { Layer } from "effect"
import { document } from "virtual:@effect/ui/document"

import { WorkbenchApi } from "./alchemy/workbench-api.ts"
import { App } from "./app.ts"
import { AppRouteSchema } from "./routes.ts"
import { PatchVm } from "./services/patch-vm.ts"

export default layerHttp(App, {
  routes: AppRouteSchema,
  document,
  base: import.meta.env.BASE_URL,
  budget: "10 seconds",
}).pipe(Layer.provide([PatchVm.layerInline, WorkbenchApi.layerMemory]))

export const prerender = [AppRouteSchema.Rack.href(), AppRouteSchema.Alchemy.href()]
