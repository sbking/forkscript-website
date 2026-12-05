import { Option, Schema } from "effect"

import { explainEntry, ExplainId } from "#components/Explain"
import { storyViewOf } from "#components/LedgerStages"
import {
  endingInfo,
  inconclusiveCause,
  injectStoryBug,
  Locals,
  passageInfo,
  passageProse,
  proofEndings,
  roman,
  StoryCatalog,
  storySpec,
  verdictOf,
} from "#domain/GlassLedger"
import type { StoryNode, StoryProof, StoryView } from "#domain/GlassLedger"
import { canonicalStoryTypeScript } from "#domain/Programs"
import { StoryId } from "#domain/SealToken"

import type { AppModel, LedgerModel } from "../App.ts"
import { ScriptProblem } from "../AppMessage.ts"
import type { InitialStage } from "../queries/InitialStage.ts"

export const storyIds: readonly StoryId[] = ["glass-ledger", "room-4b"]

export const explainTopics: readonly ExplainId[] = ["code", "stage", "state", "branches", "verify", "editor"]

export const ForkstoryModeSchema = Schema.Literals(["read", "verify"])

export type ForkstoryMode = typeof ForkstoryModeSchema.Type

export const ForkstoryPresetSchema = Schema.Literals(["clean", "broken"])

export type ForkstoryPreset = typeof ForkstoryPresetSchema.Type

export const ForkstoryDraftSchema = Schema.Literals(["clean", "broken", "custom"])

export type ForkstoryDraft = typeof ForkstoryDraftSchema.Type

export const ForkstorySessionSchema = Schema.Literals(["server-rendered", "opening", "ready", "busy", "lost"])

export type ForkstorySession = typeof ForkstorySessionSchema.Type

export const ForkstoryVerifyStatusSchema = Schema.Literals(["idle", "verifying", "verified", "failed"])

export type ForkstoryVerifyStatus = typeof ForkstoryVerifyStatusSchema.Type

export const ForkstoryVerdictSchema = Schema.Literals(["reached", "disproved", "unreachable", "unverified"])

export type ForkstoryVerdict = typeof ForkstoryVerdictSchema.Type

export const ForkstoryStorySchema = Schema.Struct({
  id: StoryId,
  numeral: Schema.String,
  title: Schema.String,
  subtitle: Schema.String,
  file: Schema.String,
  entry: Schema.String,
})

export type ForkstoryStory = typeof ForkstoryStorySchema.Type

export const ForkstoryChoiceSchema = Schema.Struct({ index: Schema.Int, label: Schema.String })

export type ForkstoryChoice = typeof ForkstoryChoiceSchema.Type

export const ForkstoryTrailStepSchema = Schema.Struct({
  beat: Schema.Int,
  node: Schema.Int,
  title: Schema.String,
  chose: Schema.NullOr(Schema.String),
})

export type ForkstoryTrailStep = typeof ForkstoryTrailStepSchema.Type

export const ForkstoryBeatSchema = Schema.Struct({
  node: Schema.NullOr(Schema.Int),
  parent: Schema.NullOr(Schema.Int),
  choice: Schema.NullOr(Schema.Int),
  beat: Schema.Int,
  label: Schema.String,
  kind: Schema.Literals(["passage", "ending"]),
  passage: Schema.NullOr(Schema.String),
  ending: Schema.NullOr(Schema.String),
  title: Schema.String,
  prose: Schema.Array(Schema.String),
  choices: Schema.Array(ForkstoryChoiceSchema),
  locals: Locals,
  trail: Schema.Array(ForkstoryTrailStepSchema),
})

export type ForkstoryBeat = typeof ForkstoryBeatSchema.Type

export const ForkstoryBranchSchema = Schema.Struct({
  node: Schema.Int,
  parent: Schema.NullOr(Schema.Int),
  beat: Schema.Int,
  choice: Schema.NullOr(Schema.Int),
  chose: Schema.NullOr(Schema.String),
  kind: Schema.Literals(["passage", "ending"]),
  at: Schema.String,
  choices: Schema.Array(Schema.String),
  children: Schema.Int,
  active: Schema.Boolean,
})

export type ForkstoryBranch = typeof ForkstoryBranchSchema.Type

export const ForkstoryReadSchema = Schema.Struct({
  session: ForkstorySessionSchema,
  beat: Schema.NullOr(ForkstoryBeatSchema),
  branches: Schema.Array(ForkstoryBranchSchema),
  forkPoints: Schema.Int,
  endingsReached: Schema.Array(Schema.String),
})

export type ForkstoryRead = typeof ForkstoryReadSchema.Type

export const ForkstoryEndingSchema = Schema.Struct({
  name: Schema.String,
  secret: Schema.Boolean,
  verdict: ForkstoryVerdictSchema,
  steps: Schema.NullOr(Schema.Int),
  path: Schema.Array(Schema.String),
  instead: Schema.NullOr(Schema.String),
})

export type ForkstoryEnding = typeof ForkstoryEndingSchema.Type

export const ForkstoryVerifySchema = Schema.Struct({
  status: ForkstoryVerifyStatusSchema,
  current: Schema.Boolean,
  summary: Schema.String,
  endings: Schema.Array(ForkstoryEndingSchema),
  reachable: Schema.Array(Schema.String),
  unreachable: Schema.Array(Schema.String),
  pathsExplored: Schema.NullOr(Schema.Int),
  uniqueStates: Schema.NullOr(Schema.Int),
  softlocks: Schema.NullOr(Schema.Int),
  search: Schema.NullOr(Schema.String),
  durationMs: Schema.NullOr(Schema.Finite),
  problem: Schema.NullOr(ScriptProblem),
})

export type ForkstoryVerify = typeof ForkstoryVerifySchema.Type

export const ForkstoryCodeSchema = Schema.Struct({
  file: Schema.String,
  entry: Schema.String,
  source: Schema.String,
  edited: Schema.Boolean,
  cleanCondition: Schema.String,
  brokenCondition: Schema.String,
  bugExplanation: Schema.String,
})

export type ForkstoryCode = typeof ForkstoryCodeSchema.Type

export const ForkstoryExplainCardSchema = Schema.Struct({
  title: Schema.String,
  lookingAt: Schema.String,
  forkScript: Schema.String,
  tryThis: Schema.String,
})

export type ForkstoryExplainCard = typeof ForkstoryExplainCardSchema.Type

export const ForkstoryExplainSchema = Schema.Struct({
  guide: Schema.Boolean,
  topic: Schema.NullOr(ExplainId),
  card: Schema.NullOr(ForkstoryExplainCardSchema),
  topicsHere: Schema.Array(ExplainId),
})

export type ForkstoryExplain = typeof ForkstoryExplainSchema.Type

export const ForkstoryStateSchema = Schema.Struct({
  page: Schema.Literals(["story", "not-found"]),
  live: Schema.Boolean,
  story: StoryId,
  stories: Schema.Array(ForkstoryStorySchema),
  mode: ForkstoryModeSchema,
  draft: ForkstoryDraftSchema,
  read: ForkstoryReadSchema,
  verify: ForkstoryVerifySchema,
  code: ForkstoryCodeSchema,
  explain: ForkstoryExplainSchema,
  toast: Schema.NullOr(Schema.String),
})

export type ForkstoryState = typeof ForkstoryStateSchema.Type

export const topicMode = {
  code: "read",
  stage: "read",
  state: "read",
  branches: "read",
  verify: "verify",
  editor: "verify",
} as const satisfies Record<ExplainId, ForkstoryMode>

const storyOf = (id: StoryId): ForkstoryStory => {
  const spec = StoryCatalog[id]

  return {
    id,
    numeral: spec.romanNum,
    title: spec.title,
    subtitle: spec.subtitle,
    file: spec.fileName,
    entry: spec.entryName,
  }
}

export const brokenSourceOf = (story: StoryId): string => {
  const canonical = canonicalStoryTypeScript(story)

  return Option.getOrElse(injectStoryBug(story, canonical), () => canonical)
}

export const draftOf = (story: StoryId, editorSource: string | null): ForkstoryDraft => {
  if (editorSource === null || editorSource === canonicalStoryTypeScript(story)) {
    return "clean"
  }

  return editorSource === brokenSourceOf(story) ? "broken" : "custom"
}

const activeLedgerOf = (model: AppModel): LedgerModel | null =>
  model.ledger !== null && model.ledger.story === model.story ? model.ledger : null

const nodeIn = (ledger: LedgerModel, id: number | null): StoryNode | undefined =>
  id === null ? undefined : ledger.nodes.find((node) => node.id === id)

const trailOf = (ledger: LedgerModel, node: StoryNode): readonly StoryNode[] => {
  const trail: StoryNode[] = []
  let at: StoryNode | undefined = node

  while (at !== undefined) {
    trail.unshift(at)
    at = nodeIn(ledger, at.parentId)
  }

  return trail
}

const viewTitle = (story: StoryId, view: StoryView): string =>
  view.kind === "passage" ? passageInfo(story, view.passage).title : view.ending

const sessionOf = (model: AppModel, ledger: LedgerModel | null): ForkstorySession => {
  if (ledger !== null) {
    return model.ledgerBusy ? "busy" : "ready"
  }

  if (model.lost !== null && model.lost.story === model.story && model.ledgerOpening === null) {
    return "lost"
  }

  return model.live ? "opening" : "server-rendered"
}

const proseOf = (story: StoryId, view: StoryView): readonly string[] =>
  view.kind === "passage" ? passageProse(story, view.passage, view.locals) : [endingInfo(story, view.ending).prose]

const beatOf = (
  story: StoryId,
  view: StoryView,
  node: StoryNode | undefined,
  ledger: LedgerModel | null
): ForkstoryBeat => {
  const trail = ledger === null || node === undefined ? [] : trailOf(ledger, node)
  const depth = Math.max(0, trail.length - 1)

  return {
    node: node?.id ?? null,
    parent: node?.parentId ?? null,
    choice: node?.choice ?? null,
    beat: depth,
    label: view.kind === "passage" ? `Beat ${roman(depth + 1)}` : "Ending",
    kind: view.kind,
    passage: view.kind === "passage" ? view.passage : null,
    ending: view.kind === "ending" ? view.ending : null,
    title: viewTitle(story, view),
    prose: proseOf(story, view),
    choices: view.kind === "passage" ? view.choices.map((label, index) => ({ index, label })) : [],
    locals: view.kind === "passage" ? view.locals : {},
    trail: trail.map((step, beat) => ({ beat, node: step.id, title: viewTitle(story, step.view), chose: step.label })),
  }
}

const branchesOf = (story: StoryId, ledger: LedgerModel | null): readonly ForkstoryBranch[] => {
  if (ledger === null) {
    return []
  }

  return ledger.nodes.map((node) => ({
    node: node.id,
    parent: node.parentId,
    beat: trailOf(ledger, node).length - 1,
    choice: node.choice,
    chose: node.label,
    kind: node.view.kind,
    at: viewTitle(story, node.view),
    choices: node.view.kind === "passage" ? [...node.view.choices] : [],
    children: ledger.nodes.filter((child) => child.parentId === node.id).length,
    active: node.id === ledger.activeId,
  }))
}

const readOf = (model: AppModel, initial: InitialStage | null): ForkstoryRead => {
  const ledger = activeLedgerOf(model)
  const view = storyViewOf(model, initial)
  const node = ledger === null ? undefined : nodeIn(ledger, ledger.activeId)
  const branches = branchesOf(model.story, ledger)
  const endings = branches.flatMap((branch) => (branch.kind === "ending" ? [branch.at] : []))

  return {
    session: sessionOf(model, ledger),
    beat: view === null ? null : beatOf(model.story, view, node, ledger),
    branches,
    forkPoints: branches.filter((branch) => branch.children > 1).length,
    endingsReached: [...new Set(endings)],
  }
}

const proofOf = (model: AppModel, initial: InitialStage | null): StoryProof | null => {
  if (model.proof !== null && model.proof.story === model.story) {
    return model.proof.report
  }

  return initial !== null && initial.story === model.story ? initial.proof : null
}

const statusOf = (model: AppModel, proof: StoryProof | null): ForkstoryVerifyStatus => {
  if (model.proving !== null) {
    return "verifying"
  }

  if (model.problem !== null) {
    return "failed"
  }

  return proof === null ? "idle" : "verified"
}

const endingOf = (story: StoryId, proof: StoryProof, name: string): ForkstoryEnding => {
  const verdict = verdictOf(proof, name)
  const { secret } = endingInfo(story, name)

  if (verdict.kind === "reached" || verdict.kind === "disproved") {
    return {
      name,
      secret,
      verdict: verdict.kind,
      steps: verdict.path.steps,
      path: verdict.path.labels,
      instead: verdict.kind === "disproved" ? verdict.instead : null,
    }
  }

  return { name, secret, verdict: verdict.kind, steps: null, path: [], instead: null }
}

const namesWith = (endings: readonly ForkstoryEnding[], verdict: ForkstoryVerdict): readonly string[] =>
  endings.flatMap((ending) => (ending.verdict === verdict ? [ending.name] : []))

const summaryOf = (
  status: ForkstoryVerifyStatus,
  endings: readonly ForkstoryEnding[],
  reachable: readonly string[]
): string => {
  if (status === "verifying") {
    return "Verifying every path…"
  }

  if (endings.length === 0) {
    return status === "failed" ? "The draft did not compile or run." : "Not verified yet."
  }

  const unreachable = namesWith(endings, "unreachable").length
  const tally = `${reachable.length}/${endings.length} endings reachable`

  return unreachable === 0 ? tally : `${tally} · ${unreachable} UNREACHABLE`
}

const verifyOf = (model: AppModel, initial: InitialStage | null): ForkstoryVerify => {
  const proof = proofOf(model, initial)
  const status = statusOf(model, proof)
  const provedSource = model.proof?.story === model.story ? model.proof.source : null
  const names = proof === null ? [] : proofEndings(model.story, provedSource, proof)
  const endings = proof === null ? [] : names.map((name) => endingOf(model.story, proof, name))
  const reachable = namesWith(endings, "reached")
  const cause = proof === null ? null : inconclusiveCause(proof)

  return {
    status,
    current: proof !== null && provedSource === model.editorSource,
    summary: summaryOf(status, endings, reachable),
    endings,
    reachable,
    unreachable: namesWith(endings, "unreachable"),
    pathsExplored: proof?.explored ?? null,
    uniqueStates: proof?.uniqueStates ?? null,
    softlocks: proof?.deadEnds ?? null,
    search: proof === null ? null : (cause ?? "exhaustive"),
    durationMs: proof?.durationMs ?? null,
    problem: model.problem,
  }
}

const explainOf = (model: AppModel, mode: ForkstoryMode): ForkstoryExplain => {
  const topic = model.openExplain
  const entry = topic === null ? null : explainEntry(model.story, topic)

  return {
    guide: model.explainAll,
    topic,
    card:
      entry === null
        ? null
        : { title: entry.title, lookingAt: entry.lookingAt, forkScript: entry.forkScript, tryThis: entry.tryThis },
    topicsHere: explainTopics.filter((id) => topicMode[id] === mode),
  }
}

export const forkstoryStateOf = (model: AppModel, initial: InitialStage | null, found: boolean): ForkstoryState => {
  const spec = storySpec(model.story)
  const mode: ForkstoryMode = model.mode === "prove" ? "verify" : "read"

  return {
    page: found ? "story" : "not-found",
    live: model.live,
    story: model.story,
    stories: storyIds.map(storyOf),
    mode,
    draft: draftOf(model.story, model.editorSource),
    read: readOf(model, initial),
    verify: verifyOf(model, initial),
    code: {
      file: spec.fileName,
      entry: spec.entryName,
      source: model.editorSource ?? canonicalStoryTypeScript(model.story),
      edited: model.editorSource !== null,
      cleanCondition: spec.cleanCondition,
      brokenCondition: spec.brokenCondition,
      bugExplanation: spec.bugExplanation,
    },
    explain: explainOf(model, mode),
    toast: model.toast?.message ?? null,
  }
}
