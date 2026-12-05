/**
 * Regenerates `src/guest/game.guest.bundle.ts` from `src/guest/game.guest.ts`.
 *
 *   node scripts/build-guest.ts           write the bundle when it changed
 *   node scripts/build-guest.ts --check   fail when the checked-in bundle is stale
 */
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { TypeScriptStripper } from "@forkscript-website/forkscript-runtime"
import { Console, Effect, FileSystem, Layer, Path } from "effect"

import { compileGuest, GuestBundleError, guestBundleUrl, guestEntryUrl, renderGuestBundle } from "./guest-bundle.ts"

const check = process.argv.includes("--check")

const program = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const entry = yield* path.fromFileUrl(guestEntryUrl)
  const bundle = yield* path.fromFileUrl(guestBundleUrl)
  const expected = renderGuestBundle(yield* compileGuest(yield* fs.readFileString(entry)))
  const current = yield* fs.readFileString(bundle).pipe(Effect.orElseSucceed(() => ""))
  if (current === expected) return yield* Console.log(`${path.basename(bundle)} is up to date`)
  if (check) {
    return yield* new GuestBundleError({
      message: `${path.basename(bundle)} is stale: run \`pnpm --filter @forkscript-website/forkgame-web build:guest\``,
    })
  }
  yield* fs.writeFileString(bundle, expected)
  yield* Console.log(`wrote ${path.basename(bundle)}`)
})

NodeRuntime.runMain(program.pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, TypeScriptStripper.layer))))
