import { NodeServices } from "@effect/platform-node"
import { layerHttp } from "@effect/ui/html/HtmlServerHttp"
import { Layer } from "effect"
import { document } from "virtual:@effect/ui/document"

import { App } from "./app.ts"
import { AppRoute } from "./routes.ts"
import { RustSimRunner } from "./services/rust-sim-runner.ts"
import * as SimEngineServer from "./services/sim-engine-server.ts"

export default layerHttp(App, {
  routes: AppRoute,
  document,
  base: import.meta.env.BASE_URL,
  budget: "20 seconds",
}).pipe(
  Layer.provide(SimEngineServer.layerServer),
  Layer.provide(RustSimRunner.layer),
  Layer.provide(NodeServices.layer)
)

export const prerender = [AppRoute.Console.href()]
