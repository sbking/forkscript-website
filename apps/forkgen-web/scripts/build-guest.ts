/**
 * Regenerates `src/guest/solver.guest.bundle.ts` from the typed guest sources: the ForkScript solver handler
 * (`solver.guest.ts`) and the four imperative generators it drives (`*.generator.guest.ts`).
 *
 *   node scripts/build-guest.ts           write the bundle when it changed
 *   node scripts/build-guest.ts --check   fail when the checked-in bundle is stale
 */
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { syncGuestBundle } from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Console, Effect } from "effect"

import { guestBundleOptions } from "./guest-bundle.ts"

syncGuestBundle(guestBundleOptions(process.argv.includes("--check"))).pipe(
  Effect.flatMap((status) => Console.log(`solver.guest.bundle.ts is ${status}`)),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain
)
