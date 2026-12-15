import { Schema } from "effect"

import { describeFrame, firstAbortStep, formatPartition, resolveStep } from "#components/backtracking"
import type { SpecimenId, Frame, ParseRun, Reading, RegexReport } from "#domain/parse"
import {
  FrameKindSchema,
  FrameOpSchema,
  ScalingPointSchema,
  SpecimenIdSchema,
  TelemetrySchema,
  TokenSchema,
} from "#domain/parse"
import type { SpecimenStates, GrammarVariant, RegexPreset } from "#domain/specimens"
import { GrammarVariantSchema, RegexPresetSchema, SpecimenStatesSchema } from "#domain/specimens"

export const RunStatus = Schema.Literals(["RUNNING", "FAILED", "CAPPED", "DEPTH LIMIT", "SETTLED"])

export const PlateTab = Schema.Literals(["readings", "grammar"])

export const ForkparseFrame = Schema.Struct({
  index: Schema.Int,
  kind: FrameKindSchema,
  op: FrameOpSchema,
  pathIndex: Schema.Int,
  cursor: Schema.Int,
  label: Schema.String,
  alternative: Schema.Int,
  captured: Schema.String,
  action: Schema.String,
})

export const ForkparseRegex = Schema.Struct({
  pattern: Schema.String,
  subject: Schema.String,
  matched: Schema.Boolean,
  matchEnd: Schema.Int,
  reach: Schema.Int,
  pathsDrawn: Schema.Int,
  pathStride: Schema.Int,
  frameTotal: Schema.Int,
  framesLogged: Schema.Int,
  quantifierForks: Schema.Int,
  step: Schema.Int,
  autoStep: Schema.Boolean,
  firstAbort: Schema.Int,
  matchStep: Schema.NullOr(Schema.Int),
  frame: Schema.NullOr(ForkparseFrame),
  nearby: Schema.Array(ForkparseFrame),
  scaling: Schema.Struct({ active: Schema.Array(ScalingPointSchema), linear: Schema.Array(ScalingPointSchema) }),
})

export const ForkparseReading = Schema.Struct({
  index: Schema.Int,
  gloss: Schema.String,
  bracket: Schema.String,
  tags: Schema.Array(Schema.String),
  value: Schema.NullOr(Schema.Finite),
  attachments: Schema.Array(Schema.Struct({ phrase: Schema.String, host: Schema.String, hostText: Schema.String })),
})

export const ForkparseFailure = Schema.Struct({ message: Schema.String, line: Schema.NullOr(Schema.Int) })

export const ForkparseSnapshot = Schema.Struct({
  specimen: SpecimenIdSchema,
  plate: PlateTab,
  states: SpecimenStatesSchema,
  precedenceBase: GrammarVariantSchema,
  redosBase: RegexPresetSchema,
  draft: Schema.String,
  running: Schema.Boolean,
  status: RunStatus,
  failure: Schema.NullOr(ForkparseFailure),
  elapsedMs: Schema.NullOr(Schema.Finite),
  telemetry: Schema.NullOr(TelemetrySchema),
  tokens: Schema.Array(TokenSchema),
  readings: Schema.Array(ForkparseReading),
  reading: Schema.Int,
  compare: Schema.Boolean,
  brackets: Schema.Boolean,
  regex: Schema.NullOr(ForkparseRegex),
  guideOpen: Schema.Boolean,
})

type Snapshot = typeof ForkparseSnapshot.Type

type SnapshotFrame = typeof ForkparseFrame.Type

type SnapshotReading = typeof ForkparseReading.Type

type SnapshotRegex = typeof ForkparseRegex.Type

export interface ForkparseView {
  readonly specimen: SpecimenId
  readonly plate: typeof PlateTab.Type
  readonly states: SpecimenStates
  readonly precedenceBase: GrammarVariant
  readonly redosBase: RegexPreset
  readonly draft: string
  readonly run: ParseRun | null
  readonly failure: typeof ForkparseFailure.Type | null
  readonly waiting: boolean
  readonly status: typeof RunStatus.Type
  readonly reading: number
  readonly compare: boolean
  readonly brackets: boolean
  readonly step: number
  readonly guideOpen: boolean
}

const NEARBY_FRAMES = 3

export const frameOf = (frame: Frame, index: number): SnapshotFrame => ({
  index,
  kind: frame.kind,
  op: frame.op,
  pathIndex: frame.pathIndex,
  cursor: frame.pos,
  label: frame.label,
  alternative: frame.alt,
  captured: formatPartition(frame.partition),
  action: describeFrame(frame),
})

const readingOf = (reading: Reading, index: number): SnapshotReading => ({
  index,
  gloss: reading.gloss,
  bracket: reading.bracket,
  tags: reading.tags,
  value: reading.value,
  attachments: reading.attachments.map((attachment) => ({
    phrase: attachment.phrase,
    host: attachment.host,
    hostText: attachment.hostText,
  })),
})

const regexOf = (regex: RegexReport, step: number): SnapshotRegex => {
  const resolved = resolveStep(regex.frames, step)
  const frame = regex.frames[resolved]
  const from = Math.max(0, resolved - NEARBY_FRAMES)
  const matchStep = regex.frames.findIndex((each) => each.kind === "match")

  return {
    pattern: regex.pattern,
    subject: regex.input,
    matched: regex.matched,
    matchEnd: regex.matchEnd,
    reach: regex.reach,
    pathsDrawn: regex.paths.length,
    pathStride: regex.pathStride,
    frameTotal: regex.frameTotal,
    framesLogged: regex.frames.length,
    quantifierForks: regex.quantifierForks,
    step: resolved,
    autoStep: step < 0,
    firstAbort: firstAbortStep(regex.frames),
    matchStep: matchStep === -1 ? null : matchStep,
    frame: frame === undefined ? null : frameOf(frame, resolved),
    nearby: regex.frames.slice(from, resolved + NEARBY_FRAMES + 1).map((each, offset) => frameOf(each, from + offset)),
    scaling: { active: regex.active, linear: regex.linear },
  }
}

const clampReading = (reading: number, total: number): number =>
  total === 0 ? 0 : Math.min(Math.max(0, reading), total - 1)

export const forkparseSnapshotOf = (view: ForkparseView): Snapshot => {
  const report = view.run?.report ?? null
  const readings = report?.readings ?? []
  const regex = report?.regex ?? null

  return {
    specimen: view.specimen,
    plate: view.plate,
    states: view.states,
    precedenceBase: view.precedenceBase,
    redosBase: view.redosBase,
    draft: view.draft,
    running: view.waiting,
    status: view.status,
    failure: view.waiting ? null : view.failure,
    elapsedMs: view.run?.elapsedMs ?? null,
    telemetry: report?.telemetry ?? null,
    tokens: report?.tokens ?? [],
    readings: readings.map(readingOf),
    reading: clampReading(view.reading, readings.length),
    compare: view.compare,
    brackets: view.brackets,
    regex: regex === null ? null : regexOf(regex, view.step),
    guideOpen: view.guideOpen,
  }
}
