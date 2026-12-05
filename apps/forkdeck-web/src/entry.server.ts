/**
 * The server entry `@effect/ui/html/HtmlServerVite` loads: in `vite dev` it renders every page, and in `vite build` it
 * becomes `dist/server/index.js`, the web handler `src/server.ts` serves.
 *
 * The render runs the ForkScript VM in-process (`DeckVm.layerInline`): the `InitialPuzzleState` query plays the puzzle
 * to its first decision and solves it, so the first response already holds the real boss, hand, relics and the proved
 * verdict. That run is bounded and ends with the fetch; no Command runs on the server, so no session is opened.
 */
import { layerHttp } from "@effect/ui/html/HtmlServerHttp"
import { Layer } from "effect"
import { document } from "virtual:@effect/ui/document"

import { App } from "./App.ts"
import { AppRoute } from "./routes.ts"
import { DeckVm } from "./services/DeckVm.ts"
import { SoundEngine } from "./services/SoundEngine.ts"

export default layerHttp(App, {
  routes: AppRoute,
  document,
  base: import.meta.env.BASE_URL,
  // The slowest proof (Expectimax over Puzzle V) takes well under a second; leave room for a cold VM.
  budget: "8 seconds",
}).pipe(Layer.provide([DeckVm.layerInline, SoundEngine.layerNoop]))

/** Written to `dist/client/index.html` for a static host. `src/server.ts` renders every page live instead. */
export const prerender = [AppRoute.Table.href()]
