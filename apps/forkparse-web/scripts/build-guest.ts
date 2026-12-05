/**
 * Regenerates `src/guest/parse.guest.bundle.ts` from the engine.
 *
 *   node scripts/build-guest.ts           write the bundle when it changed
 *   node scripts/build-guest.ts --check   fail when the checked-in bundle is stale or missing
 */
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { syncGuestBundle } from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Console, Effect } from "effect"

import { bundleOptions } from "./guest-bundle.ts"

const check = process.argv.includes("--check")

bundleOptions.pipe(
  Effect.flatMap((options) => syncGuestBundle({ ...options, check })),
  Effect.flatMap((status) => Console.log(`parse.guest.bundle.ts is ${status}`)),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain
)
