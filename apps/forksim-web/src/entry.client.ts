import { Router } from "@effect/ui"
import { BrowserRouter, HtmlHydrate } from "@effect/ui/html"
import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { Effect, Layer, Option, Schema } from "effect"

import { App } from "./app.ts"
import { AppRoute } from "./routes.ts"
import { layerBrowserEngine } from "./worker/sim-client.ts"

installBrowserYieldShim()

const HydrationState = Schema.fromJsonString(
  Schema.StructWithRest(
    Schema.Struct({
      "~deferred": Schema.optionalKey(Schema.Array(Schema.String)),
      "~reported": Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
      "~static": Schema.optionalKey(Schema.Boolean),
      "~key": Schema.optionalKey(Schema.String),
    }),
    [Schema.Record(Schema.String, Schema.Unknown)]
  )
)

type Hydrated = typeof HydrationState.Type

const HydratedSimEntry = Schema.TupleWithRest(
  Schema.Tuple([Schema.String, Schema.Int, Schema.Struct({ vmKind: Schema.String, rustAvailable: Schema.Boolean })]),
  [Schema.Unknown]
)

const HydratedSimulations = Schema.Struct({
  "~query": Schema.Struct({ "forksim/Simulation": Schema.Array(HydratedSimEntry) }),
})

const decodeHydratedSimulations = Schema.decodeUnknownOption(HydratedSimulations)

const hydratedRustAvailability = (state: Hydrated): Option.Option<boolean> => {
  const decoded = decodeHydratedSimulations(state)

  if (Option.isNone(decoded)) {
    return Option.none()
  }

  for (const [, status, run] of decoded.value["~query"]["forksim/Simulation"]) {
    if (status === 0 && (run.vmKind === "rust-native" || run.vmKind === "server-ts")) {
      return Option.some(run.vmKind === "rust-native" || run.rustAvailable)
    }
  }

  return Option.none()
}

const hydrate = Effect.gen(function* hydrate() {
  const state = yield* Schema.decodeEffect(HydrationState)(document.querySelector("#state")?.textContent ?? "{}")
  const container = document.querySelector("#app")

  if (container === null) {
    return yield* Effect.die(new Error("The page has no #app element to hydrate"))
  }

  const options = Option.match(hydratedRustAvailability(state), {
    onNone: () => ({}),
    onSome: (rustAvailable) => ({ rustAvailable }),
  })

  const services = yield* Layer.build(layerBrowserEngine(options))

  const root = yield* HtmlHydrate.hydrateEffect(App, Router.props(AppRoute), container, state).pipe(
    Effect.provide(services)
  )

  yield* root.adopted
  document.documentElement.dataset.hydrated = "true"

  return yield* Effect.never
}).pipe(Effect.scoped, Effect.provide(BrowserRouter.layer({ routes: AppRoute, base: import.meta.env.BASE_URL })))

Effect.runFork(hydrate)
