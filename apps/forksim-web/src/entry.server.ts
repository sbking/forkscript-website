/**
 * The server entry `@effect/ui/html/HtmlServerVite` loads: in `vite dev` it renders every page, and in `vite build`
 * it becomes `dist/server/index.js`, the web handler `src/server.ts` serves.
 *
 * The server runs the console's first stress pass itself, on the Rust VM when the `forksim-rust-runner` binary is
 * built and on the in-process TypeScript VM otherwise, so the first response already holds the real 50-cell matrix,
 * gate and telemetry; the client adopts that run instead of running it again.
 */
import { NodeServices } from "@effect/platform-node"
import { layerHttp } from "@effect/ui/html/HtmlServerHttp"
import { Layer } from "effect"
import { document } from "virtual:@effect/ui/document"

import { App } from "./App.ts"
import { AppRoute } from "./routes.ts"
import { RustSimRunner } from "./services/RustSimRunner.ts"
import * as SimEngineServer from "./services/SimEngineServer.ts"

export default layerHttp(App, {
  routes: AppRoute,
  document,
  base: import.meta.env.BASE_URL,
  // A stress pass takes milliseconds; an injected loop is confined at its own 450 ms budget.
  budget: "20 seconds",
}).pipe(
  Layer.provide(SimEngineServer.layerServer),
  Layer.provide(RustSimRunner.layer),
  Layer.provide(NodeServices.layer)
)

/** Written to `dist/client/index.html`, for a static host. `src/server.ts` renders `/` live instead. */
export const prerender = [AppRoute.Console.href()]
