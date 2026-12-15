import { GuestBundleError } from "@forkscript-website/forkscript-runtime/GuestBundle"
import type { SyncGuestBundleOptions } from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Effect, FileSystem, Path } from "effect"

export const regenerate = "pnpm --filter @forkscript-website/forkstory-web build:guest"

export const guestUrl = (file: string) => new URL(`../src/guest/${file}`, import.meta.url)

export const leadingFunction = (source: string, file: string) =>
  Effect.gen(function* guestBundleStep1() {
    const lines = source.split("\n")
    const end = lines.indexOf("}")

    if (end === -1) {
      return yield* new GuestBundleError({ message: `${file} has no top-level function to show` })
    }

    return lines.slice(0, end + 1).join("\n")
  })

const readGuest = (file: string) =>
  Effect.gen(function* guestBundleStep2() {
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

export const guestBundles: Effect.Effect<
  readonly Omit<SyncGuestBundleOptions, "check">[],
  GuestBundleError,
  FileSystem.FileSystem | Path.Path
> = Effect.gen(function* guestBundleStep3() {
  const glassLedger = yield* readGuest("story.guest.ts")
  const room4b = yield* readGuest("room4b.guest.ts")

  return [
    {
      bundle: guestUrl("story.guest.bundle.ts"),
      regenerate,
      description:
        "ForkStory's guest programs as plain JavaScript, line for line with their TypeScript sources: The Glass " +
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
