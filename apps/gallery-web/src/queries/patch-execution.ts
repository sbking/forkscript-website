import { Query } from "@effect/ui"
import { Effect } from "effect"

import { PatchFailed, PatchRunRequestSchema, PatchRunSchema } from "#domain/patchbay"

import { PatchVm } from "../services/patch-vm.ts"

export class PatchExecution extends Query.Service<PatchExecution>()("gallery/PatchExecution", {
  args: PatchRunRequestSchema.fields,
  success: PatchRunSchema,
  error: PatchFailed,
  staleTime: "Infinity",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* buildPatchExecution() {
      const vm = yield* PatchVm

      return (request) => vm.runPatch(request)
    })
  )
}
