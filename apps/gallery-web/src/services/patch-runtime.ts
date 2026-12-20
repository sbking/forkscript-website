import type { Json } from "@forkscript-website/forkscript-runtime"
// oxlint-disable-next-line anti-slop-effect/no-service-constructor-imports -- Construct the guest runtime once inside the scoped PatchVm service.
import { makeGuestRuntime } from "@forkscript-website/forkscript-runtime"

import { patchbayProgram } from "../guest/patchbay.guest.bundle.ts"

export const createPatchRuntime = () => {
  const vm = makeGuestRuntime({ timeout: "10 seconds", maxOutputBytes: 2 * 1024 * 1024 })

  return (config: Json) => vm.execute(patchbayProgram, { bindings: { config } })
}
