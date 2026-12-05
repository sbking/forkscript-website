/**
 * The server entry `@effect/ui/html/HtmlServerVite` loads: in `vite dev` it renders every page, and in `vite build`
 * it becomes `dist/server/index.js`, the web handler `src/server.ts` serves.
 *
 * The render runs the ForkScript VM in-process (`StoryVmInline`), so the first response already holds Line 14 paused
 * at its question, a bookmark's hanging sentence, or the Glass Ledger's first passage and proof. The page then opens
 * its own live sessions in a Web Worker.
 */
import { layerHttp } from "@effect/ui/html/HtmlServerHttp"
import { Layer } from "effect"
import { document } from "virtual:@effect/ui/document"

import { App } from "./App.ts"
import { AppRoute } from "./routes.ts"
import { Bookmarks } from "./services/Bookmarks.ts"
import { StoryVmInline } from "./services/InlineStoryVm.ts"

/** What the server render runs with: the VM in-process, and no hash or clipboard. */
export const ServerPlatform = Layer.mergeAll(StoryVmInline, Bookmarks.layerMemory())

export default layerHttp(App, {
  routes: AppRoute,
  document,
  base: import.meta.env.BASE_URL,
  // Running Line 14 to its question takes milliseconds; proving the Glass Ledger takes tens of them.
  budget: "5 seconds",
}).pipe(Layer.provide(ServerPlatform))

/** Written to `dist/client/index.html` for a static host. `src/server.ts` renders every page live instead. */
export const prerender = [AppRoute.Home.href({ search: {} })]
