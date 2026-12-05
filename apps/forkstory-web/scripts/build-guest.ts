/**
 * Regenerates the two guest bundles from their typed sources, with the shared `syncGuestBundle` (what they are made
 * of is in `guest-bundle.ts`).
 *
 *   node scripts/build-guest.ts           write the bundles when they changed
 *   node scripts/build-guest.ts --check   fail when a checked-in bundle is stale
 */
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { syncGuestBundle } from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Console, Effect } from "effect"

import { guestBundles } from "./guest-bundle.ts"

const check = process.argv.includes("--check")

const program = Effect.gen(function* () {
  for (const options of yield* guestBundles) {
    const done = yield* syncGuestBundle({ ...options, check })
    yield* Console.log(`${options.bundle.pathname.split("/").pop()} is ${done}`)
  }
})

program.pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain)
