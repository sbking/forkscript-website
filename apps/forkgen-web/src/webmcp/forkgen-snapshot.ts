import { Schema } from "effect"

import { CodeFailureSchema } from "#components/code-drawer"
import { InspectorTabSchema } from "#domain/sheet"
import type { SheetId } from "#domain/sheet"
import { SolveStatusSchema, VerificationSchema } from "#domain/solve"

import { PlaybackSpeed, WorkspaceExplainTopic } from "../sheet-workspace-message.ts"

export const WebMcpSheet = Schema.Literals(["dungeon", "pipes", "pcb", "roster"])

export type WebMcpSheetName = typeof WebMcpSheet.Type

export const webMcpSheetOf = {
  dungeon: "dungeon",
  wfc: "pipes",
  pcb: "pcb",
  roster: "roster",
} as const satisfies Record<SheetId, WebMcpSheetName>

export const sheetIdOf = {
  dungeon: "dungeon",
  pipes: "wfc",
  pcb: "pcb",
  roster: "roster",
} as const satisfies Record<WebMcpSheetName, SheetId>

export const WorkspaceStatus = Schema.Literals([
  "solving",
  "verified",
  "unverified",
  "unsat",
  "sample",
  "budget",
  "error",
  "idle",
])

export const WebMcpVerdict = Schema.Literals([
  "verified",
  "impossible",
  "exhausted",
  "budget_exhausted",
  "unverified",
  "solving",
  "error",
  "ready",
])

export const verdictOf = {
  solving: "solving",
  verified: "verified",
  unverified: "unverified",
  unsat: "impossible",
  sample: "exhausted",
  budget: "budget_exhausted",
  error: "error",
  idle: "ready",
} as const satisfies Record<typeof WorkspaceStatus.Type, typeof WebMcpVerdict.Type>

const SearchSummary = Schema.Struct({
  status: SolveStatusSchema,
  custom: Schema.Boolean,
  proof: Schema.Literals(["exhausted", "contradiction", "none"]),
  complete: Schema.Boolean,
  exhaustedEveryWorld: Schema.Boolean,
  branches: Schema.Int,
  rewinds: Schema.Int,
  conflicts: Schema.Int,
  nodes: Schema.Int,
  maxDepth: Schema.Int,
  undoneWrites: Schema.Int,
  recordedSteps: Schema.Int,
  elapsedMs: Schema.Finite,
  verification: VerificationSchema,
})

const ConflictReason = Schema.Struct({ label: Schema.String, count: Schema.Int, firstStep: Schema.Int })

const ConstraintState = Schema.Struct({
  key: Schema.String,
  label: Schema.String,
  detail: Schema.String,
  impossible: Schema.Boolean,
  enabled: Schema.Boolean,
})

const ReplayState = Schema.Struct({
  step: Schema.Int,
  lastStep: Schema.Int,
  atEnd: Schema.Boolean,
  caption: Schema.String,
  rewindsSoFar: Schema.Int,
  conflictsShown: Schema.Int,
})

export const ForkgenSnapshot = Schema.Struct({
  sheet: WebMcpSheet,
  sheetNumber: Schema.String,
  title: Schema.String,
  seed: Schema.Int,
  pendingSeed: Schema.NullOr(Schema.Int),
  pinnedWalls: Schema.Array(Schema.Int),
  tab: InspectorTabSchema,
  verdict: WebMcpVerdict,
  badge: Schema.String,
  busy: Schema.Boolean,
  request: Schema.Int,
  search: Schema.NullOr(SearchSummary),
  conflictReasons: Schema.Array(ConflictReason),
  constraints: Schema.Array(ConstraintState),
  impossibleMode: Schema.Boolean,
  overlays: Schema.Struct({
    heatmap: Schema.Boolean,
    ghosts: Schema.Boolean,
    speed: PlaybackSpeed,
    playing: Schema.Boolean,
  }),
  replay: Schema.NullOr(ReplayState),
  failure: Schema.NullOr(CodeFailureSchema),
  code: Schema.Struct({
    source: Schema.String,
    edited: Schema.Boolean,
    running: Schema.Boolean,
    unsaved: Schema.Boolean,
  }),
  explain: Schema.Struct({ guide: Schema.Boolean, topic: Schema.NullOr(WorkspaceExplainTopic) }),
})

export type ForkgenState = typeof ForkgenSnapshot.Type
