import { Route } from "@effect/ui"
import { Effect, Schema } from "effect"

import { DemoId } from "#domain/Demos"
import { EngineMode } from "#domain/Engine"

/**
 * The companion plates beside each figure: the solver's figure with the model's code, the editor, and `peek`, the
 * active solver's own code, which older links still open.
 */
export const Plate = Schema.Literals(["tree", "model", "peek"])
export type Plate = typeof Plate.Type

/**
 * The monograph's one page. Its search holds what a link should reproduce: the demo, the solver and the companion
 * plate. Each field has a default, so `/` is Wordle under the exact solver with its decision tree, and `print` leaves
 * defaults out of the URL.
 */
export const AppRoute = Route.union({
  Lab: Route.make("/", {
    search: {
      demo: DemoId.pipe(Schema.withDecodingDefaultKey(Effect.succeed("wordle" as const))),
      engine: EngineMode.pipe(Schema.withDecodingDefaultKey(Effect.succeed("exact" as const))),
      plate: Plate.pipe(Schema.withDecodingDefaultKey(Effect.succeed("tree" as const))),
    },
  }),
  NotFound: Route.make("/*"),
})
export type AppRoute = typeof AppRoute.Type
