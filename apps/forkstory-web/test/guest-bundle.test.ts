import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import { compileGuestBundle, syncGuestBundle } from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Effect, FileSystem, Path } from "effect"

import { declaredEndingsOf, endingsOf } from "#domain/story-catalog"

import { guestBundles, guestUrl } from "../scripts/guest-bundle.ts"
import { storyDriverProgram, storyEffect, proverHandler } from "../src/domain/programs.ts"
import {
  glassLedgerSource,
  glassLedgerTypeScript,
  room4bSource,
  room4bTypeScript,
  storyHandlerSource,
} from "../src/guest/story.guest.bundle.ts"
import { present } from "./fixtures.ts"

const readSource = (url: URL) =>
  Effect.gen(function* guestBundleStep1() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    return yield* fs.readFileString(yield* path.fromFileUrl(url))
  })

layer(NodeServices.layer)("guest bundles", (it) => {
  it.effect("declares only the entry functions' endings, excluding nested helper returns", () =>
    Effect.sync(() => {
      assert.sameMembers(
        [...declaredEndingsOf(glassLedgerTypeScript)],
        endingsOf("glass-ledger").map((ending) => ending.name)
      )
      assert.sameMembers(
        [...declaredEndingsOf(room4bTypeScript, "room4b")],
        endingsOf("room-4b").map((ending) => ending.name)
      )
    })
  )

  it.effect("reads multiline edited endings with typed constants, ignoring quoted braces and callbacks", () =>
    Effect.sync(() => {
      const source = [
        'const label: string = "Quiet" + " Way"',
        "function glassLedger(story: Story): string {",
        '  function helper() { return "not an ending }" }',
        '  const other = () => { return "also not an ending" }',
        '  const exit = (label + " Out") satisfies string',
        '  return story.ask("door", ["A", "B"])',
        "    ? exit",
        '    : helper() === other() ? "Detour" : "Closed"',
        "}",
      ].join("\n")

      assert.deepStrictEqual(declaredEndingsOf(source), ["Quiet Way Out", "Detour", "Closed"])
    })
  )

  it.effect("keeps every displayed script within 54 columns", () =>
    Effect.sync(() => {
      for (const source of [
        glassLedgerTypeScript,
        room4bTypeScript,
        storyEffect("glass-ledger"),
        storyEffect("room-4b"),
        proverHandler("glass-ledger"),
        proverHandler("room-4b"),
      ]) {
        for (const line of source.split("\n")) {
          assert.isAtMost(line.length, 54, line)
        }
      }
    })
  )

  it.effect("are exactly what the guest sources compile to (run `build:guest` after editing a guest)", () =>
    Effect.gen(function* guestBundleStep2() {
      for (const options of yield* guestBundles) {
        assert.strictEqual(yield* readSource(options.bundle), yield* compileGuestBundle(options))
        assert.strictEqual(yield* syncGuestBundle({ ...options, check: true }), "up to date")
      }
    })
  )

  it.effect("keep each program line for line with its source, so a guest error's line is the source's line", () =>
    Effect.gen(function* guestBundleStep3() {
      const glassFile = yield* readSource(guestUrl("story.guest.ts"))
      assert.strictEqual(glassLedgerSource.split("\n").length, glassFile.split("\n").length)
      const roomFile = yield* readSource(guestUrl("room4b.guest.ts"))
      assert.strictEqual(room4bSource.split("\n").length, roomFile.split("\n").length)
      assert.strictEqual(
        storyHandlerSource.split("\n").length,
        (yield* readSource(guestUrl("story.handler.guest.ts"))).split("\n").length
      )
      assert.match(storyDriverProgram, /await driveStory\(rootToken\);\nreturn null$/u)
    })
  )

  it.effect("show the reader the exact code the VM runs for both The Glass Ledger and Room 4B", () =>
    Effect.sync(() => {
      assert.match(glassLedgerTypeScript, /^function glassLedger\(story: Story\): string \{/u)
      assert.include(glassLedgerTypeScript, `return "The Ghost Ledger"`)
      assert.include(glassLedgerTypeScript, `return "Rung Out at Three"`)
      assert.include(glassLedgerTypeScript, "function crackVaultLatch(")
      const glassShown = glassLedgerTypeScript.split("\n")
      const glassRuns = glassLedgerSource.split("\n")
      assert.match(present(glassRuns[0]), /^function glassLedger\(story\) \{/u)
      assert.strictEqual(glassRuns[glassShown.length - 1], "}")
      assert.isTrue(glassRuns.slice(glassShown.length).every((line) => line.trim() === ""))

      assert.match(room4bTypeScript, /^function room4b\(story: Story\): string \{/u)
      assert.include(room4bTypeScript, `return "The Wiretap Flip"`)
      assert.include(room4bTypeScript, `return "Full Confession on Tape"`)
      assert.include(room4bTypeScript, "function pressContradiction(")
      const roomShown = room4bTypeScript.split("\n")
      const roomRuns = room4bSource.split("\n")
      assert.match(present(roomRuns[0]), /^function room4b\(story\) \{/u)
      assert.strictEqual(roomRuns[roomShown.length - 1], "}")
      assert.isTrue(roomRuns.slice(roomShown.length).every((line) => line.trim() === ""))
    })
  )
})
