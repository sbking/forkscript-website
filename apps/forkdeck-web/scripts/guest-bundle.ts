/**
 * What `deck.guest.bundle.ts` is built from: the one guest program, the programs that call into it, and `playTurn`'s
 * TypeScript for the rules dialog. `build-guest.ts` writes it; `test/GuestBundle.test.ts` checks it is fresh.
 */
import type { SyncGuestBundleOptions } from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Effect, FileSystem, Path } from "effect"

export const guestUrl = new URL("../src/guest/deck.guest.ts", import.meta.url)
export const bundleUrl = new URL("../src/guest/deck.guest.bundle.ts", import.meta.url)
export const regenerate = "pnpm --filter @forkscript-website/forkdeck-web build:guest"

/** The guest's top-level entry functions, which the programs below call. */
export const guestEntries = [
  "playTurn",
  "openTurn",
  "solveOptimal",
  "solveExpectimax",
  "settleDraws",
  "solvePuzzle",
  "driveSession",
] as const

/**
 * `const Turn = Fx.define<{ ... }>("Turn")`, `playTurn(...)`, and `openTurn(...)` through `openTurn`'s closing brace,
 * exactly as written in the TypeScript source.
 */
export const playTurnExcerpt = (source: string): string => {
  const lines = source.split("\n")
  const start = lines.findIndex((line) => line.startsWith("const Turn = Fx.define<"))
  const openStart = lines.findIndex((line, index) => index > start && line.startsWith("function openTurn("))
  const end = lines.findIndex((line, index) => index > openStart && line === "}")
  return start < 0 || openStart < 0 || end < 0 ? "" : lines.slice(start, end + 1).join("\n")
}

/** The bundle's programs and appendix, read from the guest source. */
export const guestBundleOptions: Effect.Effect<
  Omit<SyncGuestBundleOptions, "bundle" | "check">,
  never,
  FileSystem.FileSystem | Path.Path
> = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const source = yield* path.fromFileUrl(guestUrl).pipe(
    Effect.flatMap((file) => fs.readFileString(file)),
    Effect.orElseSucceed(() => "")
  )
  return {
    regenerate,
    description:
      "ForkDeck's guest as plain JavaScript, line for line with `deck.guest.ts`: one combat engine " +
      "(`playTurn`) and the three handlers that drive it. String literals, so every host build (Node, Vitest, SSR, " +
      "minified browser bundles and the worker) ships them byte for byte.",
    programs: [
      {
        name: "deckGuestSource",
        source: guestUrl,
        requires: guestEntries,
        doc: "Every entry function of `deck.guest.ts`, stripped of types.",
      },
    ],
    appendix: [
      "/** One-shot: binds `puzzle`, `mode`, `objective` and `maxStates`; evaluates to the first decision and its solve. */",
      "export const solveProgram: string = `${deckGuestSource}\\nreturn solvePuzzle(puzzle, mode, objective, maxStates)`",
      "",
      "/** The interactive driver: binds `puzzle` and serves the host's commands through `exchange`. */",
      "export const driverProgram: string = `${deckGuestSource}\\nawait driveSession(puzzle);\\nreturn null`",
      "",
      "/** `playTurn` as written in TypeScript, for the rules dialog. */",
      `export const playTurnTypeScript: string = ${JSON.stringify(playTurnExcerpt(source))}`,
    ],
  }
})
