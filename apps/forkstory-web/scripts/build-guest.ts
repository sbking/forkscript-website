import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { syncGuestBundle } from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Console, Effect } from "effect"

import { guestBundles } from "./guest-bundle.ts"

const check = process.argv.includes("--check")

const program = Effect.gen(function* buildGuestStep1() {
  for (const options of yield* guestBundles) {
    const done = yield* syncGuestBundle({ ...options, check })
    yield* Console.log(`${options.bundle.pathname.split("/").pop()} is ${done}`)
  }
})

NodeRuntime.runMain(program.pipe(Effect.provide(NodeServices.layer)))
