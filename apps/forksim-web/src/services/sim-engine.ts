import { Context, Effect, Layer } from "effect"

import type { SimFailed, SimRequest, SimRun } from "../domain/sim.ts"

export interface SimEngineService {
  readonly run: (request: SimRequest) => Effect.Effect<SimRun, SimFailed>
}

export class SimEngine extends Context.Service<SimEngine, SimEngineService>()(
  "@forkscript-website/forksim-web/SimEngine"
) {
  static readonly layer = <E, R>(makeRun: Effect.Effect<SimEngineService["run"], E, R>) =>
    Layer.effect(SimEngine, makeRun.pipe(Effect.map((run) => SimEngine.of({ run }))))
}
