import type { SyncGuestBundleOptions } from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Effect, FileSystem, Path } from "effect"

export const guestUrl = new URL("../src/guest/deck.guest.ts", import.meta.url)

export const bundleUrl = new URL("../src/guest/deck.guest.bundle.ts", import.meta.url)

export const regenerate = "pnpm --filter @forkscript-website/forkdeck-web build:guest"

export const guestEntries = [
  "playTurn",
  "openTurn",
  "solveOptimal",
  "solveExpectimax",
  "settleDraws",
  "solvePuzzle",
  "driveSession",
] as const

export const playTurnExcerpt = (source: string): string => {
  const lines = source.split("\n")
  const start = lines.findIndex((line) => line.startsWith("const Turn = Fx.define<"))
  const openStart = lines.findIndex((line, index) => index > start && line.startsWith("function openTurn("))
  const end = lines.findIndex((line, index) => index > openStart && line === "}")

  return start === -1 || openStart === -1 || end === -1 ? "" : lines.slice(start, end + 1).join("\n")
}

const functionExcerpt = (source: string, startWith: string): string => {
  const lines = source.split("\n")
  const start = lines.findIndex((line) => line.startsWith(startWith))
  const end = lines.findIndex((line, index) => index > start && line === "}")

  if (start === -1 || end === -1) {
    throw new Error(`Missing guest entry ${startWith}`)
  }

  return lines.slice(start, end + 1).join("\n")
}

export const handlersExcerpt = (source: string) =>
  [functionExcerpt(source, "async function driveSession("), functionExcerpt(source, "function solveExpectimax(")].join(
    "\n\n"
  )

export const guestBundleOptions: Effect.Effect<
  Omit<SyncGuestBundleOptions, "bundle" | "check">,
  never,
  FileSystem.FileSystem | Path.Path
> = Effect.gen(function* runGuestBundleOptions() {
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
      `export const solveProgram: string = \`\${deckGuestSource}\\nreturn solvePuzzle(puzzle, mode, objective, maxStates)\``,
      "",
      "/** The interactive driver: binds `puzzle` and serves the host's commands through `exchange`. */",
      `export const driverProgram: string = \`\${deckGuestSource}\\nawait driveSession(puzzle);\\nreturn null\``,
      "",
      "/** `playTurn` as written in TypeScript, for the rules dialog. */",
      `export const playTurnTypeScript: string = ${JSON.stringify(playTurnExcerpt(source))}`,
      "",
      `export const handlersTypeScript: string = ${JSON.stringify(handlersExcerpt(source))}`,
    ],
  }
})
