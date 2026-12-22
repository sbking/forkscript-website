import { Router } from "@effect/ui"
import { TestHost } from "@effect/ui/testing"
import { Context, Effect, Layer, Schema } from "effect"

import type { PatchFailed, PatchRun, PatchRunRequest } from "#domain/patchbay"
import { DefaultBudgetLimit, DefaultSamples, PatchRunRequestSchema } from "#domain/patchbay"

import { WorkbenchApi } from "../src/alchemy/workbench-api.ts"
import { AppRouteSchema } from "../src/routes.ts"
import { PatchVm } from "../src/services/patch-vm.ts"

const encodeRequest = Schema.encodeSync(PatchRunRequestSchema)

export const requestKey = (request: PatchRunRequest): string => JSON.stringify(encodeRequest(request))

export const defaultRequest: PatchRunRequest = {
  programId: "maze",
  handler: "branchAll",
  middleware: "budgetCap",
  budgetLimit: DefaultBudgetLimit,
  samples: DefaultSamples,
  seed: 42,
  singleBias: "low",
  traceScope: true,
}

export interface PrecomputedRunsApi {
  readonly initial: PatchRun
  readonly monteCarlo: PatchRun
  readonly directBranch: PatchRun
}

export class PrecomputedRuns extends Context.Service<PrecomputedRuns, PrecomputedRunsApi>()(
  "@forkscript-website/gallery-web/test/PrecomputedRuns"
) {
  static readonly layer: Layer.Layer<PrecomputedRuns, PatchFailed> = Layer.effect(
    PrecomputedRuns,
    Effect.gen(function* buildRuns() {
      const vm = yield* PatchVm
      const initial = yield* vm.runPatch(defaultRequest)
      const monteCarlo = yield* vm.runPatch({ ...defaultRequest, handler: "monteCarlo" })
      const directBranch = yield* vm.runPatch({ ...defaultRequest, middleware: "none" })

      return { initial, monteCarlo, directBranch }
    })
  ).pipe(Layer.provide(PatchVm.layerInline))
}

export const PrecomputedVm: Layer.Layer<PatchVm | PrecomputedRuns, PatchFailed> = Layer.effect(
  PatchVm,
  Effect.gen(function* buildPrecomputedVm() {
    const inline = yield* PatchVm
    const runs = yield* PrecomputedRuns

    const byKey = new Map(
      [runs.initial, runs.monteCarlo, runs.directBranch].map((run) => [requestKey(run.request), run])
    )

    return PatchVm.of({
      kind: "inline",
      runPatch: (request) => {
        const hit = byKey.get(requestKey(request))

        return hit === undefined ? inline.runPatch(request) : Effect.succeed(hit)
      },
    })
  })
).pipe(Layer.provideMerge(PrecomputedRuns.layer), Layer.provide(PatchVm.layerInline))

export const appAt = (url: string, options?: { readonly flush?: TestHost.Flush }) =>
  Layer.mergeAll(Router.memory({ routes: AppRouteSchema, url }), PrecomputedVm, WorkbenchApi.layerMemory).pipe(
    Layer.provideMerge(TestHost.layer(options?.flush === undefined ? undefined : { flush: options.flush }))
  )
