import { Router } from "@effect/ui"
import { BrowserRouter, HtmlHydrate } from "@effect/ui/html"
import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { Effect, Layer, Option, Schema } from "effect"

import { WorkflowIdSchema } from "#domain/flow"
import type { WorkflowId } from "#domain/flow"
import { SealTokenSchema } from "#domain/seal-token"
import type { SealToken } from "#domain/seal-token"

import { App } from "./app.ts"
import { AppRoute } from "./routes.ts"
import { SaveLinks } from "./services/save-links.ts"
import { layerWorker } from "./services/worker-flow-vm.ts"

installBrowserYieldShim()

const spawnVm = () =>
  new Worker(new URL("worker/flow.worker.ts", import.meta.url), { type: "module", name: "forkflow-vm" })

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

const SeededInitialEntry = Schema.TupleWithRest(
  Schema.Tuple([
    Schema.String,
    Schema.Int,
    Schema.Struct({ workflowId: WorkflowIdSchema, woken: Schema.Boolean, rootToken: Schema.NullOr(SealTokenSchema) }),
  ]),
  [Schema.Unknown]
)

const HydratedInitials = Schema.Struct({
  "~query": Schema.Struct({ "forkflow/InitialWorkflowState": Schema.Array(SeededInitialEntry) }),
})

const decodeHydratedInitials = Schema.decodeUnknownOption(HydratedInitials)

const seededRootsFrom = (state: Hydrated): ReadonlyMap<WorkflowId, SealToken> => {
  const roots = new Map<WorkflowId, SealToken>()
  const decoded = decodeHydratedInitials(state)

  if (Option.isSome(decoded)) {
    for (const [, status, value] of decoded.value["~query"]["forkflow/InitialWorkflowState"]) {
      if (status === 0 && !value.woken && value.rootToken !== null) {
        roots.set(value.workflowId, value.rootToken)
      }
    }
  }

  return roots
}

const hydrate = Effect.gen(function* runHydrate() {
  const state = yield* Schema.decodeEffect(HydrationState)(document.querySelector("#state")?.textContent ?? "{}")
  const container = document.querySelector("#app")

  if (container === null) {
    return yield* Effect.die(new Error("The page has no #app element to hydrate"))
  }

  const services = yield* Layer.build(
    Layer.mergeAll(layerWorker(spawnVm, seededRootsFrom(state)), SaveLinks.layerBrowser)
  )

  const root = yield* HtmlHydrate.hydrateEffect(App, Router.props(AppRoute), container, state).pipe(
    Effect.provide(services)
  )

  yield* root.adopted
  document.documentElement.dataset.hydrated = "true"

  return yield* Effect.never
}).pipe(Effect.scoped, Effect.provide(BrowserRouter.layer({ routes: AppRoute, base: import.meta.env.BASE_URL })))

Effect.runFork(hydrate)
