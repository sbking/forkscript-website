import { Context, Effect, Layer } from "effect"

import { ApiError } from "./protocol.ts"
import type { Reply, RequestData } from "./protocol.ts"

export interface Client {
  readonly health: Effect.Effect<boolean, ApiError>
  readonly invoices: Effect.Effect<readonly string[], ApiError>
  readonly request: (data: RequestData) => Effect.Effect<Reply, ApiError>
}

export class WorkbenchApi extends Context.Service<WorkbenchApi, Client>()("alchemy/WorkbenchApi") {
  static readonly layerMemory = Layer.succeed(WorkbenchApi, {
    health: Effect.succeed(false),
    invoices: Effect.succeed([]),
    request: () => Effect.fail(new ApiError({ message: "API standby" })),
  })
}
