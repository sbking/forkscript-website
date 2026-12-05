/**
 * The guests reach the VM as string literals generated from `src/guest/*.guest.ts`, never as
 * `Function.prototype.toString` of bundled code. These tests keep the checked-in bundle in step with its sources,
 * and both stories' displayed TypeScript in step line-for-line with what runs in the VM.
 */
import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import { compileGuestBundle, syncGuestBundle } from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Effect, FileSystem, Path } from "effect"

import { guestBundles, guestUrl } from "../scripts/guest-bundle.ts"
import { storyDriverProgram } from "../src/domain/Programs.ts"
import {
  glassLedgerSource,
  glassLedgerTypeScript,
  room4bSource,
  room4bTypeScript,
  storyHandlerSource,
} from "../src/guest/story.guest.bundle.ts"

const readSource = (url: URL) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    return yield* fs.readFileString(yield* path.fromFileUrl(url))
  })

layer(NodeServices.layer)("guest bundles", (it) => {
  it.effect("are exactly what the guest sources compile to (run `build:guest` after editing a guest)", () =>
    Effect.gen(function* () {
      for (const options of yield* guestBundles) {
        assert.strictEqual(yield* readSource(options.bundle), yield* compileGuestBundle(options))
        assert.strictEqual(yield* syncGuestBundle({ ...options, check: true }), "up to date")
      }
    })
  )

  it.effect("keep each program line for line with its source, so a guest error's line is the source's line", () =>
    Effect.gen(function* () {
      const glassFile = yield* readSource(guestUrl("story.guest.ts"))
      assert.strictEqual(glassLedgerSource.split("\n").length, glassFile.split("\n").length)
      const roomFile = yield* readSource(guestUrl("room4b.guest.ts"))
      assert.strictEqual(room4bSource.split("\n").length, roomFile.split("\n").length)
      assert.strictEqual(
        storyHandlerSource.split("\n").length,
        (yield* readSource(guestUrl("story.handler.guest.ts"))).split("\n").length
      )
      assert.match(storyDriverProgram, /await driveStory\(rootToken\);\nreturn null$/)
    })
  )

  it.effect("show the reader the exact code the VM runs for both The Glass Ledger and Room 4B", () =>
    Effect.gen(function* () {
      assert.match(glassLedgerTypeScript, /^function glassLedger\(story: Story\): string \{/)
      assert.include(glassLedgerTypeScript, `return "The Ghost Ledger"`)
      assert.include(glassLedgerTypeScript, `return "Rung Out at Three"`)
      assert.include(glassLedgerTypeScript, "function crackVaultLatch(")
      const glassShown = glassLedgerTypeScript.split("\n")
      const glassRuns = glassLedgerSource.split("\n")
      assert.match(glassRuns[0]!, /^function glassLedger\(story\) \{/)
      assert.strictEqual(glassRuns[glassShown.length - 1], "}")
      assert.isTrue(glassRuns.slice(glassShown.length).every((line) => line.trim() === ""))

      assert.match(room4bTypeScript, /^function room4b\(story: Story\): string \{/)
      assert.include(room4bTypeScript, `return "The Wiretap Flip"`)
      assert.include(room4bTypeScript, `return "Full Confession on Tape"`)
      assert.include(room4bTypeScript, "function pressContradiction(")
      const roomShown = room4bTypeScript.split("\n")
      const roomRuns = room4bSource.split("\n")
      assert.match(roomRuns[0]!, /^function room4b\(story\) \{/)
      assert.strictEqual(roomRuns[roomShown.length - 1], "}")
      assert.isTrue(roomRuns.slice(roomShown.length).every((line) => line.trim() === ""))
    })
  )
})
