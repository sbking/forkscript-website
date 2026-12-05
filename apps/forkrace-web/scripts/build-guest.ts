import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Console, Effect } from "effect"

import { syncRaceGuestBundle } from "./guest-bundle.ts"

const check = process.argv.includes("--check")

const program = syncRaceGuestBundle(check).pipe(
  Effect.flatMap((status) => Console.log(`race.guest.bundle.ts is ${status}`)),
  Effect.provide(NodeServices.layer)
)

NodeRuntime.runMain(program)
