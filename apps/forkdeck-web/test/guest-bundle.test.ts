import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import {
  compileGuestBundle,
  stripGuestSource,
  syncGuestBundle,
} from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Effect, FileSystem, Path } from "effect"

import {
  bundleUrl,
  guestBundleOptions,
  guestEntries,
  guestUrl,
  handlersExcerpt,
  playTurnExcerpt,
} from "../scripts/guest-bundle.ts"
import {
  deckGuestSource,
  driverProgram,
  handlersTypeScript,
  playTurnTypeScript,
  solveProgram,
} from "../src/guest/deck.guest.bundle.ts"
import { required } from "./fixtures.ts"

const readSource = (url: URL) =>
  Effect.gen(function* runReadSource() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    return yield* fs.readFileString(yield* path.fromFileUrl(url))
  })

layer(NodeServices.layer)("guest bundle", (it) => {
  it.effect("is exactly what deck.guest.ts compiles to (run `build:guest` after editing the guest)", () =>
    Effect.gen(function* rebuildGuest() {
      const options = yield* guestBundleOptions
      assert.strictEqual(yield* readSource(bundleUrl), yield* compileGuestBundle(options))
      assert.strictEqual(yield* syncGuestBundle({ ...options, bundle: bundleUrl, check: true }), "up to date")
    })
  )

  it.effect("keeps the program line for line with the source, so a guest error's line is the source's line", () =>
    Effect.gen(function* preserveSourceLines() {
      const source = yield* readSource(guestUrl)
      assert.strictEqual(deckGuestSource, yield* stripGuestSource(source, "deck.guest.ts"))
      assert.strictEqual(deckGuestSource.split("\n").length, source.split("\n").length)
      const lines = deckGuestSource.split("\n")

      for (const entry of guestEntries) {
        const at = lines.findIndex(
          (line) => line.startsWith(`function ${entry}(`) || line.startsWith(`async function ${entry}(`)
        )

        assert.isAtLeast(at, 0, entry)
        assert.include(required(source.split("\n")[at]), `function ${entry}(`)
      }

      assert.match(solveProgram, /\nreturn solvePuzzle\(puzzle, mode, objective, maxStates\)$/u)
      assert.match(driverProgram, /\nawait driveSession\(puzzle\);\nreturn null$/u)
    })
  )

  it.effect(
    "ships Turn, playTurn, and openTurn TypeScript for the rules dialog: idiomatic Fx.define, no undoMove",
    () =>
      Effect.gen(function* exposeTypedExcerpts() {
        const source = yield* readSource(guestUrl)
        assert.strictEqual(playTurnTypeScript, playTurnExcerpt(source))
        assert.strictEqual(handlersTypeScript, handlersExcerpt(source))
        assert.include(handlersTypeScript, "async function driveSession(")
        assert.include(handlersTypeScript, "function solveExpectimax(")
        assert.notInclude(handlersTypeScript, "function playTurn(")
        assert.notInclude(handlersTypeScript, "function solveOptimal(")
        assert.match(
          playTurnTypeScript,
          /^const Turn = Fx\.define<\{\n {2}chooseCard\(view: TurnView\): string\n {2}drawCard\(req: DrawRequest\): number\n\}>\("Turn"\)\n/u
        )
        assert.include(playTurnTypeScript, "function playTurn(puzzle: PuzzleSpec): Ended {")
        assert.include(playTurnTypeScript, "Turn.chooseCard(")
        assert.include(playTurnTypeScript, "Turn.drawCard(")
        assert.include(playTurnTypeScript, "Fx.handler(Turn,")
        assert.include(playTurnTypeScript, "Fx.use(handler).run(playTurn, puzzle)")
        assert.include(playTurnTypeScript, "hero.energy -= rules.cost")
        assert.include(playTurnTypeScript, "hand.splice(index, 1)")
        assert.notInclude(playTurnTypeScript, "Fx.perform")
        assert.notInclude(playTurnTypeScript, "Fx.handle(")
        assert.notInclude(playTurnTypeScript, "undoMove")
        assert.notInclude(playTurnTypeScript, "structuredClone")
        assert.notInclude(playTurnTypeScript, "!.")
      })
  )
})
