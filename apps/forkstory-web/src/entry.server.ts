import { layerHttp } from "@effect/ui/html/HtmlServerHttp"
import { Layer } from "effect"
import { document } from "virtual:@effect/ui/document"

import { App } from "./app.ts"
import { AppRouteSchema } from "./routes.ts"
import { Bookmarks } from "./services/bookmarks.ts"
import { StoryVmInline } from "./services/inline-story-vm.ts"

export const ServerPlatform = Layer.mergeAll(StoryVmInline, Bookmarks.layerMemory())

export default layerHttp(App, {
  routes: AppRouteSchema,
  document,
  base: import.meta.env.BASE_URL,
  budget: "5 seconds",
}).pipe(Layer.provide(ServerPlatform))

export const prerender = [AppRouteSchema.Home.href({ search: {} })]
