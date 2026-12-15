import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { syncGuestBundle } from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Console, Effect } from "effect"

import { bundleUrl, guestBundleOptions } from "./guest-bundle.ts"

const check = process.argv.includes("--check")

const build = guestBundleOptions.pipe(
  Effect.flatMap((options) => syncGuestBundle({ ...options, bundle: bundleUrl, check })),
  Effect.flatMap((status) => Console.log(`workflow.guest.bundle.ts is ${status}`)),
  Effect.provide(NodeServices.layer)
)

NodeRuntime.runMain(build)
