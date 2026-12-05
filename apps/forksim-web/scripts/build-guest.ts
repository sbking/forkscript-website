import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Console, Effect } from "effect"

import { syncSimGuestBundle } from "./guest-bundle.ts"

const check = process.argv.includes("--check")

NodeRuntime.runMain(
  syncSimGuestBundle(check).pipe(
    Effect.flatMap((status) => Console.log(`sim.guest.bundle.ts is ${status}`)),
    Effect.provide(NodeServices.layer)
  )
)
