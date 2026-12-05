import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { syncGuestBundle } from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Console, Effect } from "effect"

import { bundleOptions, bundleUrl } from "./guest-bundle.ts"

const check = process.argv.includes("--check")

NodeRuntime.runMain(
  bundleOptions.pipe(
    Effect.flatMap((options) => syncGuestBundle({ ...options, bundle: bundleUrl, check })),
    Effect.flatMap((status) => Console.log(`patchbay.guest.bundle.ts is ${status}`)),
    Effect.provide(NodeServices.layer)
  )
)
