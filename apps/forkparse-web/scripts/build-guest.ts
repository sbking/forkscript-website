import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Console, Effect } from "effect"

import { syncParseBundle } from "./guest-bundle.ts"

const check = process.argv.includes("--check")

NodeRuntime.runMain(
  syncParseBundle(check).pipe(
    Effect.flatMap((status) => Console.log(`parse.guest.bundle.ts is ${status}`)),
    Effect.provide(NodeServices.layer)
  )
)
