import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import { makeGuestRuntime, TypeScriptStripper } from "@forkscript-website/forkscript-runtime"
import { Duration, Effect, FileSystem, Layer, Path, Schema } from "effect"

import { FutureSearchSource, PuzzleLoopSource } from "#components/code-modal"
import { highlightLines } from "#domain/highlight"
import { BuiltinLevels, prepareLevel } from "#domain/level"

import { compileGuest, guestBundleUrl, guestEntryUrl, renderGuestBundle } from "../scripts/guest-bundle.ts"
import { driverGuestSource, driverProgram, gameUnitProgram, rulesGuestSource } from "../src/guest/game.guest.bundle.ts"
import { required } from "./required.ts"

const readSource = (url: URL) =>
  Effect.gen(function* verifyReadSource() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    return yield* fs.readFileString(yield* path.fromFileUrl(url))
  })

layer(Layer.mergeAll(NodeServices.layer, TypeScriptStripper.layer))("guest bundle", (it) => {
  it.effect("is exactly what game.guest.ts compiles to (run `build:guest` after editing the guest)", () =>
    Effect.gen(function* verifyIsExactlyWhatGameGuestTsCompilesToRunBuildGu() {
      const programs = yield* compileGuest(yield* readSource(guestEntryUrl))
      assert.strictEqual(yield* readSource(guestBundleUrl), renderGuestBundle(programs))
      assert.strictEqual(rulesGuestSource, programs.rules)
      assert.strictEqual(driverGuestSource, programs.driver)
    })
  )

  it.effect("keeps each program line for line with the source, so a guest error's line is the source's line", () =>
    Effect.gen(function* verifyKeepsEachProgramLineForLineWithTheSourceSoAG() {
      const source = (yield* readSource(guestEntryUrl)).split("\n")
      const rules = rulesGuestSource.split("\n")
      const driver = driverGuestSource.split("\n")
      assert.strictEqual(rules.length, source.length)
      assert.strictEqual(driver.length, source.length)
      const rulesAt = rules.findIndex((line) => line.startsWith("function gameUnit("))
      const driverAt = driver.findIndex((line) => line.startsWith("async function driveSession("))
      assert.isTrue(required(source[rulesAt]).startsWith("function gameUnit("))
      assert.isTrue(required(source[driverAt]).startsWith("async function driveSession("))

      assert.notInclude(rulesGuestSource, "driveSession")
      assert.notInclude(driverGuestSource, "function gameUnit(")
      assert.match(gameUnitProgram, /\nreturn gameUnit\(level\)$/u)
      assert.match(driverProgram, /\nawait driveSession\(level, token\);\nreturn null$/u)
    })
  )

  it.effect("refuses a guest with module syntax the VM's script context can't run", () =>
    Effect.gen(function* verifyRefusesAGuestWithModuleSyntaxTheVMSScriptCon() {
      const error = yield* Effect.flip(compileGuest("export const rules = 1\nfunction gameUnit(level) {\n}\n"))
      assert.strictEqual(error._tag, "GuestBundleError")
      assert.match(error.message, /line 1 is module syntax/u)
      const missing = yield* Effect.flip(compileGuest("function gameUnit(level) {\n}\n"))
      assert.match(missing.message, /no top-level async function driveSession\(/u)
    })
  )

  it.effect("runs the typed CodeModal excerpts in ForkScript and solves First Step at par", () =>
    Effect.gen(function* verifyRunsTheCodeModalExcerptsDirectlyInForkScript() {
      const [first] = BuiltinLevels
      const runtime = makeGuestRuntime({ timeout: Duration.seconds(30) })
      const stripper = yield* TypeScriptStripper
      const source = `${PuzzleLoopSource}\n${FutureSearchSource}`

      for (const line of source.split("\n")) {
        assert.isAtMost(line.length, 66, line)
      }

      const program = `${yield* stripper.strip(source)}\nreturn solve(level)`

      const answer = yield* runtime.execute(program, { bindings: { level: prepareLevel(first) } })

      const result = yield* Schema.decodeUnknownEffect(
        Schema.Struct({ solvable: Schema.Boolean, moves: Schema.Array(Schema.String) })
      )(answer)

      assert.isTrue(result.solvable)
      assert.strictEqual(result.moves.length, first.par)
    })
  )

  it.effect("highlights the CodeModal excerpts' Fx global as a built-in and their pause, capture and fork calls", () =>
    Effect.sync(() => {
      const tokens = [PuzzleLoopSource, FutureSearchSource].flatMap((source) => highlightLines(source).flat())

      const textsOf = (kind: string) => [
        ...new Set(tokens.flatMap((token) => (token.kind === kind ? [token.text] : []))),
      ]

      assert.include(textsOf("builtin"), "Fx")
      assert.sameMembers(textsOf("fork"), ["nextMove", "handler", "resume"])
    })
  )
})
