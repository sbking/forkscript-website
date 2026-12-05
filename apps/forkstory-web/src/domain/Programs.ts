/**
 * The programs the VM runs, composed from the guest bundle's string literals. Nothing here is compiled at run time
 * except the reader's own edit of a story, which `TypeScriptStripper` strips line for line before it is joined to
 * the story's unit.
 */
import type { GuestBindings, Json } from "@forkscript-website/forkscript-runtime"

import type { HardenEntries } from "../guest/harden.guest.ts"
import {
  glassLedgerSource,
  glassLedgerTypeScript,
  hardenSource,
  room4bSource,
  room4bTypeScript,
  storyHandlerSource,
  storyUnitSource,
} from "../guest/story.guest.bundle.ts"
import type { StoryUnitEntries } from "../guest/story.guest.ts"
import { StoryCatalog } from "./GlassLedger.ts"
import type { StoryId } from "./SealToken.ts"
import { instrumentStoryLocals } from "./StoryLocals.ts"

/**
 * Per-story continuation keys. They are public on purpose so any bookmark opens in any browser, while keeping
 * Story I (`glass-ledger`) and Story II (`room-4b`) envelopes cleanly separated.
 */
export const ContinuationKeys: Readonly<Record<StoryId, string>> = {
  "glass-ledger": "Forkstory / The Glass Ledger / public demo v2",
  "room-4b": "Forkstory / Room 4B / public demo v1",
}

/** The canonical story's JavaScript, as the guest bundle ships it. */
export const canonicalStoryJs = (story: StoryId): string =>
  story === "glass-ledger" ? glassLedgerSource : room4bSource

/** The canonical story's TypeScript, shown in Read mode and edited in Verify mode. */
export const canonicalStoryTypeScript = (story: StoryId): string =>
  story === "glass-ledger" ? glassLedgerTypeScript : room4bTypeScript

/** The top-level function name the story declares (`glassLedger` or `room4b`). */
export const entryFunctionOf = (story: StoryId): string => StoryCatalog[story].entryName

/**
 * Every name a story program's VM binds beside ForkScript's own globals. The story's scope declares each of them
 * unset so a reader's session, the prover's walk, and a witness replay all present the exact same environment.
 */
export const StoryHostNames = ["exchange", "cancelled", "rootToken", "path", "maxStates", "source", "tell"] as const

export type StoryHostName = (typeof StoryHostNames)[number]

/** A story program's bindings: only names a story's scope shadows (see `StoryHostNames`). */
export const storyBindings = (bindings: { readonly [Name in StoryHostName]?: Json }): GuestBindings => bindings

const unitNames = {
  storyUnit: true,
  hardenIntrinsics: true,
  watchHostInputs: true,
  watchedDate: true,
} as const satisfies Record<keyof StoryUnitEntries | keyof HardenEntries, true>

const storyShadowed: ReadonlyArray<string> = [...StoryHostNames, ...Object.keys(unitNames)]

/**
 * Seals the opening moment of a story given as JavaScript that declares `function <entryName>(story)`, answering
 * `{ token, sharedState, nondeterministic }`. The story starts on line 1 so VM errors name the exact editor line.
 */
export const storyUnitProgram = (story: StoryId, storyJs: string): string => {
  const entry = entryFunctionOf(story)
  return (
    `return storyUnit()(watchedDate(), function (Date, ${storyShadowed.join(", ")}) { return (function () { ${instrumentStoryLocals(storyJs, entry)}\n` +
    `; return ${entry} })() })\n${storyUnitSource}\n${hardenSource}`
  )
}

/** Diagnostic variant that steps to the first passage inside the original compilation unit for exact line numbers. */
export const storyDiagnoseProgram = (story: StoryId, storyJs: string): string => {
  const entry = entryFunctionOf(story)
  return (
    `return storyUnit(true)(watchedDate(), function (Date, ${storyShadowed.join(", ")}) { return (function () { ${instrumentStoryLocals(storyJs, entry)}\n` +
    `; return ${entry} })() })\n${storyUnitSource}\n${hardenSource}`
  )
}

/** The story's interactive handler and prover. Binds `rootToken`. */
export const storyDriverProgram = `${storyHandlerSource}\n${hardenSource}\nawait driveStory(rootToken);\nreturn null`

/** Replays one of a proof's witnesses from the story's sealed opening. Binds `rootToken` and `path`. */
export const storyReplayProgram = `${storyHandlerSource}\n${hardenSource}\nreturn replayStory(rootToken, path)`
