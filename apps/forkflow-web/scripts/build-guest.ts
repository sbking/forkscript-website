/**
 * Regenerates `src/guest/workflow.guest.bundle.ts` from `src/guest/workflow.guest.ts`.
 *
 *   node scripts/build-guest.ts           write the bundle when it changed
 *   node scripts/build-guest.ts --check   fail when the checked-in bundle is stale
 */
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { syncGuestBundle } from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Console, Effect } from "effect"

import { bundleUrl, guestBundleOptions } from "./guest-bundle.ts"

const check = process.argv.includes("--check")

guestBundleOptions.pipe(
  Effect.flatMap((options) => syncGuestBundle({ ...options, bundle: bundleUrl, check })),
  Effect.flatMap((status) => Console.log(`workflow.guest.bundle.ts is ${status}`)),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain
)
