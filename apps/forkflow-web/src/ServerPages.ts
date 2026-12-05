/**
 * The server's pages as an `HttpRouter` Layer: ForkFlow rendered at each request's URL under the server's VM. Kept
 * apart from `entry.server.ts`, which only adds Vite's document and base, so the tests serve the very same pages
 * through a web handler.
 */
import type { HtmlServer } from "@effect/ui/html"
import { layerHttp } from "@effect/ui/html/HtmlServerHttp"
import { Layer } from "effect"

import { App } from "./App.ts"
import { AppRoute } from "./routes.ts"
import type { FlowVm } from "./services/FlowVm.ts"
import { SaveLinks } from "./services/SaveLinks.ts"
import { layerServer } from "./services/ServerFlowVm.ts"

/** How long one page may render: sealing an intake and auditing every path take milliseconds; a `?save=` preview has
 * 2.5 seconds once its turn comes. */
export const renderBudget = "8 seconds"

/** The pages, rendered with `vm` (the server's own by default) and a page with no hash. */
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
