import { Schema } from "effect"

import { TraceKind, Verdict } from "#domain/Race"
import { ScenarioId, Variant } from "#domain/Scenarios"

import { ExplainTopic } from "../AppMessage.ts"

export const explainTopics: readonly ExplainTopic[] = ["verdict", "code", "wall", "controls", "timeline"]

export const ForkraceStatusSchema = Schema.Literals(["EXPLORING", "FAILED", "ON AIR"])

export type ForkraceStatus = typeof ForkraceStatusSchema.Type

export const ForkraceTapeSchema = Schema.Struct({
  id: ScenarioId,
  number: Schema.String,
  name: Schema.String,
  pr: Schema.Int,
  file: Schema.String,
  title: Schema.String,
})

export type ForkraceTape = typeof ForkraceTapeSchema.Type

export const ForkraceCodeSchema = Schema.Struct({
  file: Schema.String,
  source: Schema.String,
  edited: Schema.Boolean,
  editorOpen: Schema.Boolean,
})

export type ForkraceCode = typeof ForkraceCodeSchema.Type

export const ForkraceFailureSchema = Schema.Struct({ message: Schema.String, line: Schema.NullOr(Schema.Int) })

export type ForkraceFailure = typeof ForkraceFailureSchema.Type

export const ForkraceTimingsSchema = Schema.Struct({
  tally: Schema.String,
  timings: Schema.Int,
  branches: Schema.Int,
  incidents: Schema.Int,
  clean: Schema.Int,
  bounded: Schema.Boolean,
  capped: Schema.Boolean,
  elapsedMs: Schema.Finite,
})

export type ForkraceTimings = typeof ForkraceTimingsSchema.Type

export const ForkraceCameraSchema = Schema.Struct({
  camera: Schema.Int,
  verdict: Verdict,
  verdictLabel: Schema.String,
  summary: Schema.String,
  firstTiming: Schema.Int,
  timings: Schema.Int,
})

export type ForkraceCamera = typeof ForkraceCameraSchema.Type

export const ForkraceStepSchema = Schema.Struct({
  tick: Schema.Int,
  lane: Schema.String,
  kind: TraceKind,
  label: Schema.String,
  detail: Schema.String,
  line: Schema.NullOr(Schema.Int),
})

export type ForkraceStep = typeof ForkraceStepSchema.Type

export const ForkracePlaybackSchema = Schema.Struct({
  camera: Schema.Int,
  schedule: Schema.Int,
  timing: Schema.Int,
  verdict: Verdict,
  summary: Schema.String,
  tick: Schema.Int,
  ticks: Schema.Int,
  playing: Schema.Boolean,
  step: Schema.NullOr(ForkraceStepSchema),
})

export type ForkracePlayback = typeof ForkracePlaybackSchema.Type

export const ForkraceExplainCardSchema = Schema.Struct({
  title: Schema.String,
  lookingAt: Schema.String,
  forkscript: Schema.String,
  tryThis: Schema.String,
})

export type ForkraceExplainCard = typeof ForkraceExplainCardSchema.Type

export const ForkraceExplainSchema = Schema.Struct({
  guide: Schema.Boolean,
  topic: Schema.NullOr(ExplainTopic),
  card: Schema.NullOr(ForkraceExplainCardSchema),
})

export type ForkraceExplain = typeof ForkraceExplainSchema.Type

export const ForkraceLessonSchema = Schema.Struct({
  title: Schema.String,
  premise: Schema.String,
  fixHint: Schema.String,
  invariant: Schema.String,
  prevents: Schema.String,
  lanes: Schema.Array(Schema.String),
})

export type ForkraceLesson = typeof ForkraceLessonSchema.Type

export const ForkraceStateSchema = Schema.Struct({
  page: Schema.Literals(["console", "not-found"]),
  tape: ScenarioId,
  pr: Variant,
  tapes: Schema.Array(ForkraceTapeSchema),
  status: ForkraceStatusSchema,
  code: ForkraceCodeSchema,
  failure: Schema.NullOr(ForkraceFailureSchema),
  timings: Schema.NullOr(ForkraceTimingsSchema),
  cameras: Schema.Array(ForkraceCameraSchema),
  playback: Schema.NullOr(ForkracePlaybackSchema),
  explain: ForkraceExplainSchema,
  lesson: ForkraceLessonSchema,
})

export type ForkraceState = typeof ForkraceStateSchema.Type
