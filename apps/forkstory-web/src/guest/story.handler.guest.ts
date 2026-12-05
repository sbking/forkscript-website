/**
 * @effect-diagnostics asyncFunction:off
 * The Glass Ledger's handler: the reader's half of the story, as a ForkScript program.
 *
 * The story (`glassLedger` in `story.guest.ts`, or the reader's edit of it) only calls `story.ask(...)`. The unit's
 * handler hands each paused passage back here with its continuation, and this program keeps every one of them: a
 * choice resumes a passage's continuation, and choosing again at an earlier passage resumes that same continuation
 * a second time, so the new branch gets its own copy of `trust`, `bell` and `pocket` while the old one stays put.
 *
 * The prover is the same move, done for every choice: a breadth-first walk that resumes each passage once per
 * choice and keeps the first path to each ending (the shortest). It prunes nothing: two pauses that show the same
 * passage and locals may still differ in a variable the story never reports, so each is explored on its own until
 * the walk ends or reaches `maxStates`. A walk cut short by the budget says so (`truncated`), and an ending it never
 * reached is then unverified, not unreachable. It polls `cancelled()`, so a superseded proof stops inside the VM.
 *
 * Each choice is resumed from a fresh copy of its passage (`k.toBytes()`, then `Fx.deserialize`), the copy a
 * reader starting afresh down that path would wake. A reader's session forks the live continuation instead, and the
 * two agree: the story's unit runs the story's top level inside its handled function (`storyUnit`), so every variable
 * a story declares, at its top level or in `glassLedger`, and every object it makes, is in the continuation's own
 * world, and each resume of one continuation gets its own copy of it.
 *
 * What no copy can carry is state outside that world, which every branch in one VM shares. A story can reach three
 * kinds. `Fx.shared` asks for it on purpose: a story that reads it (`sharedState`) is never proved. The VM's
 * intrinsics (`Math.flag = true`) are frozen (`harden.guest.ts`) before the story runs a line, in every session as in
 * the unit, so a story that tries gets a `TypeError` on that line in every branch. And the clock and randomness differ
 * between a walk and a fresh start: a story that reads them (`nondeterministic`, see `watchHostInputs`) is never
 * proved either. Every VM that runs the story installs the same watches and freezes the same way (`prepareWorld`),
 * and the story's scope shadows every name a program binds (`StoryHostNames` in `Programs.ts`), so a reader's session,
 * the prover's walk and a witness replay are the same world to it.
 *
 * The walk still checks, as a last line of defence: at each passage with more than one choice it also resumes the
 * live continuation once per choice, siblings in turn first in ascending order and then back down in descending order
 * (so each choice runs after the siblings on both sides of it), and compares each with its fresh copy. The first that
 * differs is reported (`crossBranch`), and the host calls the proof inconclusive. A story that reads `Fx.shared`
 * is one that can differ.
 */

function fromToken(token: string): Uint8Array {
  return Uint8Array.fromBase64(token, { alphabet: "base64url" })
}

function toToken(bytes: Uint8Array): string {
  const encodable: unknown = bytes
  return (encodable as GuestBytes).toBase64({ alphabet: "base64url", omitPadding: true })
}

/** What a story handed `story.ask(...)` that the page can't show. Thrown as a plain object, caught by the prover. */
interface Malformed {
  readonly malformed: string
}

function malformed(where: string, why: string): Malformed {
  return { malformed: "The story's " + where + " is malformed: " + why }
}

function kindOf(value: unknown): string {
  return value === null ? "null" : Array.isArray(value) ? "an array" : typeof value
}

function isScalar(value: unknown): boolean {
  return value === null || typeof value === "number" || typeof value === "string" || typeof value === "boolean"
}

/**
 * A pause's payload, checked against what the page shows: a non-empty `passage` id, `choices` as an array of
 * non-empty strings, and `locals` as a record of scalars or lists of scalars. An edited story that hands `ask`
 * anything else is reported by name, not passed along.
 */
function askOf(step: StoryStep, where: string): AskData {
  const data: unknown = step.data
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw malformed(where, "story.ask(...) paused with " + kindOf(data) + ", not { passage, choices, locals }")
  }
  const fields = data as { readonly passage?: unknown; readonly choices?: unknown; readonly locals?: unknown }
  const passage = fields.passage
  if (typeof passage !== "string" || passage.trim() === "") {
    throw malformed(where, "its passage must be a non-empty string, not " + kindOf(passage))
  }
  const at = "passage " + JSON.stringify(passage) + " (" + where + ")"
  const choices = fields.choices
  if (!Array.isArray(choices)) throw malformed(at, "its choices must be an array of strings, not " + kindOf(choices))
  for (let index = 0; index < choices.length; index++) {
    const choice: unknown = choices[index]
    if (typeof choice !== "string" || choice.trim() === "") {
      throw malformed(at, "choice " + (index + 1) + " must be a non-empty string, not " + kindOf(choice))
    }
  }
  const locals = fields.locals
  if (typeof locals !== "object" || locals === null || Array.isArray(locals)) {
    throw malformed(at, "its locals must be an object, not " + kindOf(locals))
  }
  const record = locals as Record<string, unknown>
  for (const name of Object.keys(record)) {
    const value = record[name]
    const ok = isScalar(value) || (Array.isArray(value) && value.every((item: unknown) => isScalar(item)))
    if (!ok) throw malformed(at, "local " + name + " must be a scalar or a list of scalars, not " + kindOf(value))
  }
  return { passage, choices: choices as Array<string>, locals }
}

function describe(step: StoryStep, where: string): unknown {
  if (step.op === "end") {
    if (typeof step.data !== "string") throw malformed(where, "the story returned " + kindOf(step.data) + ", not an ending's name")
    return typeof step.line === "number"
      ? { kind: "ending", ending: step.data, returnLine: step.line }
      : { kind: "ending", ending: step.data }
  }
  const data = askOf(step, where)
  return typeof step.line === "number"
    ? { kind: "passage", passage: data.passage, choices: data.choices.slice(), locals: data.locals, askLine: step.line }
    : { kind: "passage", passage: data.passage, choices: data.choices.slice(), locals: data.locals }
}

/** What a resume came to, as a string two resumes can be compared by. */
function outcomeKey(step: StoryStep): string {
  return step.op === "end" ? "end " + JSON.stringify(step.data) : "ask " + JSON.stringify(step.data)
}

/**
 * Resumes the live continuation of a passage once per choice, siblings in turn, first in ascending order and then
 * back down (`0, 1, ..., n-1, n-2, ..., 0`), and returns the first choice whose outcome differs from its fresh copy's
 * (`fresh`), or `-1`. Both orders, so a branch's write reaches every sibling on either side of it: ascending alone
 * never runs choice 0 after a choice 1 that writes what choice 0 reads. These resumes are a check, not counted in
 * `resumes`.
 */
function firstLeak(step: StoryStep, fresh: Array<string>): number {
  const order: Array<number> = []
  for (let choice = 0; choice < fresh.length; choice++) order.push(choice)
  for (let choice = fresh.length - 2; choice >= 0; choice--) order.push(choice)
  for (const choice of order) {
    let key: string
    try {
      const twin = step.k!.resume(choice)
      key = outcomeKey(twin)
      if (twin.k !== undefined && !twin.k.aborted) twin.k.abort("compared")
    } catch (error) {
      key = "throw " + String(error)
    }
    if (key !== fresh[choice]) return choice
  }
  return -1
}

/**
 * Every choice from `start`, breadth first, until every branch has ended or `maxStates` pauses have been explored.
 * `sharedRead` says whether the story has read `Fx.shared` so far (see `watchShared`), and `hostRead` whether it
 * has read the clock or randomness (see `watchHostInputs`).
 */
function proveStory(start: StoryStep, maxStates: number, sharedRead: () => boolean, hostRead: () => boolean): unknown {
  const transitions: Record<string, { from: string; choice: number; label: string; to: string; ending: boolean }> = {}
  const endings: Record<string, { steps: number; path: Array<number>; labels: Array<string>; passages: Array<string> }> = {}
  const passages: Array<string> = []
  // Distinct (passage, locals) views, counted for the certificate. Never used to skip a branch.
  const views: Record<string, boolean> = {}
  let uniqueStates = 0
  const failures: Array<string> = []
  let explored = 0
  let resumes = 0
  let deadEnds = 0
  let stopped = false
  let truncated = false
  let crossBranch: string | null = null
  if (start.op === "end") {
    describe(start, "opening")
    endings[start.data] = { steps: 0, path: [], labels: [], passages: [] }
    return {
      explored: 0,
      resumes: 0,
      uniqueStates: 0,
      passages,
      deadEnds,
      endings,
      transitions: [],
      cancelled: false,
      truncated,
      sharedState: sharedRead(),
      nondeterministic: hostRead(),
      crossBranch,
      failures
    }
  }
  const startData = askOf(start, "opening")
  const queue: Array<Entry | null> = [{ step: start, data: startData, path: [], labels: [], passages: [startData.passage] }]
  for (let head = 0; head < queue.length; head++) {
    const entry = queue[head]!
    if (head % 16 === 15 && cancelled()) {
      stopped = true
      break
    }
    if (explored >= maxStates) {
      truncated = true
      break
    }
    queue[head] = null
    explored += 1
    const data = entry.data
    const view = data.passage + JSON.stringify(data.locals)
    if (views[view] !== true) {
      views[view] = true
      uniqueStates += 1
    }
    if (!passages.includes(data.passage)) passages.push(data.passage)
    if (data.choices.length === 0) deadEnds += 1
    // One sealed copy of this passage per walk step; each choice wakes its own (see the module's doc).
    const sealed = data.choices.length === 0 ? null : entry.step.k!.toBytes()
    const fresh: Array<string> = []
    for (let choice = 0; choice < data.choices.length; choice++) {
      const label = data.choices[choice]!
      const path = entry.path.concat(choice)
      const labels = entry.labels.concat(label)
      const where = "path [" + path.join(", ") + "]"
      let next: StoryStep
      resumes += 1
      try {
        next = Fx.deserialize<unknown, StoryStep>(sealed!).resume(choice)
      } catch (error) {
        fresh.push("throw " + String(error))
        deadEnds += 1
        if (failures.length < 8) failures.push(data.passage + " → " + label + ": " + String(error))
        continue
      }
      fresh.push(outcomeKey(next))
      if (next.op === "end") {
        describe(next, where)
        transitions[data.passage + "/" + choice + "->" + next.data] = {
          from: data.passage,
          choice,
          label,
          to: next.data,
          ending: true
        }
        if (endings[next.data] === undefined) {
          endings[next.data] = { steps: path.length, path, labels, passages: entry.passages }
        }
        continue
      }
      const nextData = askOf(next, where)
      transitions[data.passage + "/" + choice + "/" + nextData.passage] = {
        from: data.passage,
        choice,
        label,
        to: nextData.passage,
        ending: false
      }
      queue.push({ step: next, data: nextData, path, labels, passages: entry.passages.concat(nextData.passage) })
    }
    if (crossBranch === null && fresh.length > 1) {
      const leak = firstLeak(entry.step, fresh)
      if (leak >= 0) crossBranch = data.passage + " → " + data.choices[leak]!
    }
    if (head > 0) entry.step.k?.abort("explored")
  }
  for (let index = 1; index < queue.length; index++) queue[index]?.step.k?.abort("unexplored")
  return {
    explored,
    resumes,
    uniqueStates,
    passages,
    deadEnds,
    endings,
    transitions: Object.keys(transitions).map((key) => transitions[key]!),
    cancelled: stopped,
    truncated,
    sharedState: sharedRead(),
    nondeterministic: hostRead(),
    crossBranch,
    failures
  }
}

/**
 * Watches the VM's `Fx.shared` from here on: the property becomes a getter that hands out the same function and
 * remembers it was read. Reading it is enough, since a story that holds the function may call it later on any branch.
 * Returns whether anything has read it since.
 */
function watchShared(): () => boolean {
  const shared = Fx.shared
  let read = false
  Object.defineProperty(Fx, "shared", {
    configurable: true,
    enumerable: false,
    get() {
      read = true
      return shared
    }
  })
  return () => read
}

/**
 * Readies this VM before a story's continuation runs a line in it, the same way in every program that wakes one: watches
 * `Fx.shared` and the host inputs, then freezes the intrinsics, as the unit did. A story sees the same VM in a
 * reader's session, the prover's walk and a witness replay, down to which of its properties are getters.
 */
function prepareWorld(): { readonly sharedRead: () => boolean; readonly hostRead: () => boolean } {
  const sharedRead = watchShared()
  const hostRead = watchHostInputs()
  hardenIntrinsics()
  return { sharedRead, hostRead }
}

/**
 * Replays a proof's witness from the story's sealed opening, choice by choice, and says where it ends. The host runs
 * it in a VM of its own for every ending a proof claims, so nothing the walk left behind can steer it. Each step
 * takes only a choice its passage offers, as a reader's does: a passage that offers fewer choices on replay than the
 * walk saw stops the replay there (`UnavailableChoice`), and the witness doesn't hold. The answer is tagged, so an
 * ending is only ever an `Ended`: no ending's name can pass for a replay that stopped short.
 */
function replayStory(rootToken: string, path: Array<number>): ReplayResult {
  prepareWorld()
  let step = Fx.deserialize<unknown, StoryStep>(fromToken(rootToken)).resume("peek")
  for (let index = 0; index < path.length; index++) {
    if (step.op === "end" || step.k === undefined) return { _tag: "DidNotEnd" }
    const choice: unknown = path[index]
    const offered = askOf(step, "replay").choices.length
    if (typeof choice !== "number" || !Number.isInteger(choice) || choice < 0 || choice >= offered) {
      return { _tag: "UnavailableChoice", choice: typeof choice === "number" && Number.isInteger(choice) ? choice : -1 }
    }
    step = step.k.resume(choice)
  }
  if (step.op !== "end") return { _tag: "DidNotEnd" }
  describe(step, "replay")
  return { _tag: "Ended", ending: step.data }
}

/** A command's failure, as the host reads it: `script` marks a story that handed `ask` something malformed. */
function errorReply(error: unknown): unknown {
  const problem = (error as Partial<Malformed> | null)?.malformed
  return typeof problem === "string"
    ? { error: problem, script: true }
    : { error: error instanceof Error ? error.message : String(error) }
}

/** The interactive session: wakes the story's sealed moment and serves the reader's commands until `close`. */
async function driveStory(rootToken: string): Promise<null> {
  const root = Fx.deserialize<unknown, StoryStep>(fromToken(rootToken))
  // Before the story runs a line: its opening passage may already reach for shared state, the clock or randomness,
  // and no branch may leave state in the VM's intrinsics for its siblings to read.
  const { hostRead, sharedRead } = prepareWorld()
  // A fresh story starts; a bookmark's `story.ask` asks its question again.
  const first = root.resume("peek")
  const nodes = new Map<number, StoryStep>([[0, first]])

  function nodeAt(id: number): StoryStep & { readonly k: Continuation<unknown, StoryStep> } {
    const node = nodes.get(id)
    if (node === undefined) throw new Error("There is no passage " + id)
    if (node.op === "end" || node.k === undefined) throw new Error("That branch has ended")
    return node
  }

  let reply: unknown
  try {
    reply = describe(first, "opening")
  } catch (error) {
    reply = errorReply(error)
  }
  while (true) {
    const command = await exchange(reply)
    try {
      if (command.op === "close") {
        for (const node of nodes.values()) if (node.k !== undefined && !node.k.aborted) node.k.abort("closed")
        return null
      } else if (command.op === "choose") {
        const next = nodeAt(command.id).k.resume(command.choice)
        nodes.set(command.child, next)
        reply = describe(next, "choice " + (command.choice + 1) + " from passage " + command.id)
      } else if (command.op === "path") {
        const out: Array<unknown> = []
        let at = command.id
        for (let index = 0; index < command.choices.length; index++) {
          const next = nodeAt(at).k.resume(command.choices[index]!)
          at = command.children[index]!
          nodes.set(at, next)
          out.push(describe(next, "path [" + command.choices.slice(0, index + 1).join(", ") + "]"))
        }
        reply = out
      } else if (command.op === "seal") {
        const bytes = nodeAt(command.id).k.toBytes()
        reply = { token: toToken(bytes), bytes: bytes.length }
      } else if (command.op === "prove") {
        reply = proveStory(first, command.maxStates, sharedRead, hostRead)
      }
    } catch (error) {
      reply = errorReply(error)
    }
  }
}

declare const Fx: FxGlobal
/** From `harden.guest.ts`, in the same program. */
declare function hardenIntrinsics(): number
declare function watchHostInputs(): () => boolean
/** Host function: hands the host a reply and waits for its next command. */
declare const exchange: (reply: unknown) => Promise<StoryCommand>
/** Host function: whether the host gave up on the command in progress. */
declare const cancelled: () => boolean

/** The bytes methods ForkScript's `Uint8Array` has (ES2026), which the host's TypeScript lib may not declare. */
interface GuestBytes {
  toBase64(options: { readonly alphabet: "base64url"; readonly omitPadding: boolean }): string
}
interface GuestBytesConstructor {
  fromBase64(text: string, options: { readonly alphabet: "base64url" }): Uint8Array
}
declare const Uint8Array: GuestBytesConstructor

interface AskData {
  readonly passage: string
  readonly choices: Array<string>
  readonly locals: unknown
}

/** Where a replayed witness stopped: at an ending, at a passage without the path's next choice, or anywhere else. */
type ReplayResult =
  | { readonly _tag: "Ended"; readonly ending: string }
  | { readonly _tag: "UnavailableChoice"; readonly choice: number }
  | { readonly _tag: "DidNotEnd" }

interface Entry {
  readonly step: StoryStep
  readonly data: AskData
  readonly path: Array<number>
  readonly labels: Array<string>
  readonly passages: Array<string>
}

/** The commands the host sends the story's session. */
export type StoryCommand =
  | { readonly op: "choose"; readonly id: number; readonly child: number; readonly choice: number }
  | { readonly op: "path"; readonly id: number; readonly children: Array<number>; readonly choices: Array<number> }
  | { readonly op: "seal"; readonly id: number }
  | { readonly op: "prove"; readonly maxStates: number }
  | { readonly op: "close" }

import type { Continuation, FxGlobal } from "@forkscript-website/forkscript-runtime"
import type { StoryStep } from "./story.guest.ts"

/** The entry functions, by the names the programs in the bundle call them (the host never imports them). */
export interface StoryHandlerEntries {
  readonly driveStory: typeof driveStory
  readonly replayStory: typeof replayStory
}
