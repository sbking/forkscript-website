import type { HtmlServer } from "@effect/ui/html"
import { layerHttp } from "@effect/ui/html/HtmlServerHttp"
import { Layer } from "effect"

import { App } from "./app.ts"
import { AppRoute } from "./routes.ts"
import type { FlowVm } from "./services/flow-vm.ts"
import { SaveLinks } from "./services/save-links.ts"
import { layerServer } from "./services/server-flow-vm.ts"

export const renderBudget = "8 seconds"

export const serverPages = (options: {
  readonly document: (rendered: HtmlServer.Rendered<unknown>) => string
  readonly base?: string | undefined
  readonly vm?: Layer.Layer<FlowVm> | undefined
}) =>
  layerHttp(App, {
    routes: AppRoute,
    document: options.document,
    base: options.base,
    budget: renderBudget,
  }).pipe(Layer.provide(Layer.mergeAll(options.vm ?? layerServer, SaveLinks.layerMemory())))
