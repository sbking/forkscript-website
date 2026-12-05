import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Console, Effect } from "effect"

import { syncProbGuestBundle } from "./guest-bundle.ts"

const check = process.argv.includes("--check")

NodeRuntime.runMain(
  syncProbGuestBundle(check).pipe(
    Effect.flatMap((status) => Console.log(`prob.guest.bundle.ts is ${status}`)),
    Effect.provide(NodeServices.layer)
  )
)
