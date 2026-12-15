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
import type { StoryId } from "./seal-token.ts"
import { StoryCatalog } from "./story-catalog.ts"
import { instrumentStoryLocals } from "./story-locals.ts"

export const ContinuationKeys: Readonly<Record<StoryId, string>> = {
  "glass-ledger": "Forkstory / The Glass Ledger / public demo v2",
  "room-4b": "Forkstory / Room 4B / public demo v1",
}

export const canonicalStoryJs = (story: StoryId): string =>
  story === "glass-ledger" ? glassLedgerSource : room4bSource

export const canonicalStoryTypeScript = (story: StoryId): string =>
  story === "glass-ledger" ? glassLedgerTypeScript : room4bTypeScript

export const entryFunctionOf = (story: StoryId): string => StoryCatalog[story].entryName

export const StoryHostNames = ["exchange", "cancelled", "rootToken", "path", "maxStates", "source", "tell"] as const

export type StoryHostName = (typeof StoryHostNames)[number]

export const storyBindings = (bindings: Readonly<Partial<Record<StoryHostName, Json>>>): GuestBindings => bindings

const unitNames = {
  storyUnit: true,
  hardenIntrinsics: true,
  watchHostInputs: true,
  watchedDate: true,
} as const satisfies Record<keyof StoryUnitEntries | keyof HardenEntries, true>

const storyShadowed: readonly string[] = [...StoryHostNames, ...Object.keys(unitNames)]

export const storyUnitProgram = (story: StoryId, storyJs: string): string => {
  const entry = entryFunctionOf(story)

  return (
    `return storyUnit()(watchedDate(), function (Date, ${storyShadowed.join(", ")}) { return (function () { ${instrumentStoryLocals(storyJs, entry)}\n` +
    `; return ${entry} })() })\n${storyUnitSource}\n${hardenSource}`
  )
}

export const storyDiagnoseProgram = (story: StoryId, storyJs: string): string => {
  const entry = entryFunctionOf(story)

  return (
    `return storyUnit(true)(watchedDate(), function (Date, ${storyShadowed.join(", ")}) { return (function () { ${instrumentStoryLocals(storyJs, entry)}\n` +
    `; return ${entry} })() })\n${storyUnitSource}\n${hardenSource}`
  )
}

export const storyDriverProgram = `${storyHandlerSource}\n${hardenSource}\nawait driveStory(rootToken);\nreturn null`

export const storyReplayProgram = `${storyHandlerSource}\n${hardenSource}\nreturn replayStory(rootToken, path)`

const stepType = `type Step =
  | {
      readonly op: "ask"
      readonly passage: string
      readonly choices: readonly string[]
      readonly k: Continuation<number, Step>
    }
  | { readonly op: "end"; readonly ending: string }

const Story = Fx.define<{
  ask(
    passage: string,
    choices: readonly string[],
  ): number
}>("Story")

const stepHandler = Fx.handler(Story, {
  ask: (passage, choices, k): Step => ({
    op: "ask",
    passage,
    choices,
    k,
  }),
  return: (ending: string): Step => ({
    op: "end",
    ending,
  }),
})`

const runFirst = (story: StoryId) => `const root = Fx.use(stepHandler).run(() =>
  ${entryFunctionOf(story)}(Story),
)`

export const storyEffect = (story: StoryId) => `${stepType}

// Each beat keeps its own continuation.
${runFirst(story)}

// Fork twice from the same pause.
// Each branch writes to its own copy of the locals.
if (root.op === "ask") {
  const branchA = root.k.resume(0)
  const branchB = root.k.resume(1)
  const sealed: Uint8Array = root.k.toBytes()
}`

export const proverHandler = (story: StoryId) => `// Explore choices breadth first.
function proveAll(first: Step) {
  const endings = new Map<string, number[]>()
  const queue: Array<{
    step: Step
    path: number[]
  }> = [{ step: first, path: [] }]

  for (let i = 0; i < queue.length; i += 1) {
    const entry = queue[i]
    if (!entry || entry.step.op !== "ask") continue
    const { step, path } = entry

    // Wake an isolated copy for each choice.
    const bytes = step.k.toBytes()
    for (let c = 0; c < step.choices.length; c += 1) {
      const k = Fx.deserialize<number, Step>(bytes)
      const next = k.resume(c)
      const nextPath = [...path, c]
      if (next.op === "end") {
        if (!endings.has(next.ending)) {
          endings.set(next.ending, nextPath)
        }
      } else {
        queue.push({ step: next, path: nextPath })
      }
    }
  }
  return endings
}

${stepType}

${runFirst(story)}
const witnesses = proveAll(root)`
