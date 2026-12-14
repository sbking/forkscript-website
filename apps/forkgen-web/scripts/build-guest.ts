import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { syncGuestBundle } from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Console, Effect } from "effect"

import { guestBundleOptions } from "./guest-bundle.ts"

const program = syncGuestBundle(guestBundleOptions(process.argv.includes("--check"))).pipe(
  Effect.flatMap((status) => Console.log(`solver.guest.bundle.ts is ${status}`)),
  Effect.provide(NodeServices.layer)
)

NodeRuntime.runMain(program)
