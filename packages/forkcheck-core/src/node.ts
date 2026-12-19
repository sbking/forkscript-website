import * as NodeServices from "@effect/platform-node/NodeServices"
import { ForkScriptVm, TypeScriptStripper } from "@forkscript-website/forkscript-runtime"
import { Layer } from "effect"

import { ForkCheckEngine } from "./services/fork-check-engine.ts"
import { RustRunner } from "./services/rust-runner.ts"

export const ForkCheckNodeLayer = ForkCheckEngine.layer.pipe(
  Layer.provide(Layer.mergeAll(TypeScriptStripper.layer, ForkScriptVm.layer, RustRunner.layer)),
  Layer.provideMerge(NodeServices.layer)
)
