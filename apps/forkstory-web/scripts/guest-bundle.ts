/**
 * What the story guest bundle is made of, shared by `build-guest.ts` (which writes it) and `GuestBundle.test.ts`
 * (which checks it):
 *
 * - `src/guest/story.guest.bundle.ts` from `story.guest.ts` (The Glass Ledger and the shared story unit),
 *   `room4b.guest.ts` (Room 4B), `story.handler.guest.ts` (the interactive session, prover, and witness replay),
 *   and `harden.guest.ts` (the intrinsics freeze and host-input watches both run before a story's first line).
 *
 * The bundle also exports the canonical TypeScript for both stories so what the reader sees and what the VM runs
 * come line-for-line from the exact same source files.
 */
import { GuestBundleError, type SyncGuestBundleOptions } from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Effect, FileSystem, Path } from "effect"

export const regenerate = "pnpm --filter @forkscript-website/forkstory-web build:guest"
export const guestUrl = (file: string) => new URL(`../src/guest/${file}`, import.meta.url)

/** The first lines of a TypeScript source, up to and including its first line that is exactly `}`. */
export const leadingFunction = (source: string, file: string) =>
  Effect.gen(function* () {
    const lines = source.split("\n")
    const end = lines.findIndex((line) => line === "}")
    if (end < 0) return yield* new GuestBundleError({ message: `${file} has no top-level function to show` })
    return lines.slice(0, end + 1).join("\n")
  })

const readGuest = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const location = yield* path
      .fromFileUrl(guestUrl(file))
      .pipe(Effect.mapError((error) => new GuestBundleError({ message: `Couldn't locate ${file}: ${error.message}` })))
    const text = yield* fs
      .readFileString(location)
      .pipe(Effect.mapError((error) => new GuestBundleError({ message: `Couldn't read ${file}: ${error.message}` })))
    return yield* leadingFunction(text, file)
  })

/** The bundle's options, without `check`: the caller says whether it writes or checks. */
export const guestBundles: Effect.Effect<
  ReadonlyArray<Omit<SyncGuestBundleOptions, "check">>,
  GuestBundleError,
  FileSystem.FileSystem | Path.Path
> = Effect.gen(function* () {
  const glassLedger = yield* readGuest("story.guest.ts")
  const room4b = yield* readGuest("room4b.guest.ts")
  return [
    {
      bundle: guestUrl("story.guest.bundle.ts"),
      regenerate,
      description:
        "Forkstory's guest programs as plain JavaScript, line for line with their TypeScript sources: The Glass " +
        "Ledger, Room 4B, the shared story unit that seals their opening moments, the reader's handler and prover, " +
        "and the intrinsics hardening module. String literals, so every host build runs them byte for byte.",
      programs: [
        {
          name: "glassLedgerSource",
          source: guestUrl("story.guest.ts"),
          isolate: "glassLedger",
          doc: "`function glassLedger(story)`, Story I, with every other line blank.",
        },
        {
          name: "room4bSource",
          source: guestUrl("room4b.guest.ts"),
          isolate: "room4b",
          doc: "`function room4b(story)`, Story II, with every other line blank.",
        },
        {
          name: "storyUnitSource",
          source: guestUrl("story.guest.ts"),
          isolate: "storyUnit",
          doc: "`function storyUnit()`, the story's capability and unit, with every other line blank.",
        },
        {
          name: "storyHandlerSource",
          source: guestUrl("story.handler.guest.ts"),
          requires: ["driveStory", "proveStory", "replayStory"],
          doc: "The handler: the interactive session, the prover, and the prover's witness replay.",
        },
        {
          name: "hardenSource",
          source: guestUrl("harden.guest.ts"),
          requires: ["hardenIntrinsics", "watchHostInputs", "watchedDate"],
          doc:
            "`hardenIntrinsics()`, which freezes the VM's intrinsics so a story can't keep state across branches in " +
            "them, `watchHostInputs()`, which notes a story that reads the clock or randomness, and `watchedDate()`, " +
            "the `Date` a story names in place of the VM's own.",
        },
      ],
      appendix: [
        "/** `glassLedger` as written in `story.guest.ts`: Story I, shown on the page and editable in Verify mode. */",
        `export const glassLedgerTypeScript: string = ${JSON.stringify(glassLedger)}`,
        "",
        "/** `room4b` as written in `room4b.guest.ts`: Story II, shown on the page and editable in Verify mode. */",
        `export const room4bTypeScript: string = ${JSON.stringify(room4b)}`,
      ],
    },
  ]
})
