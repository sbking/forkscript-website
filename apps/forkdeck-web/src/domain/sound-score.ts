import { Schema } from "effect"

import type { Objective, TurnOutcome } from "./turn.ts"

export const SoundCues = [
  "card-play",
  "card-draw",
  "card-hover",
  "hit-light",
  "hit-heavy",
  "block",
  "buff",
  "debuff",
  "rewind",
  "forward",
  "solver-done",
  "end-turn",
  "win",
  "loss",
  "deny",
  "tick",
] as const

export const SoundCueSchema = Schema.Literals(SoundCues)

export type SoundCue = typeof SoundCueSchema.Type

export const ScheduledCueSchema = Schema.Struct({
  cue: SoundCueSchema,
  delayMs: Schema.Int,
  gain: Schema.Finite,
})

export type ScheduledCue = typeof ScheduledCueSchema.Type

export const SoundScoreSchema = Schema.Struct({
  seq: Schema.Int,
  cues: Schema.Array(ScheduledCueSchema),
})

export type SoundScore = typeof SoundScoreSchema.Type

export const silentScore: SoundScore = { seq: 0, cues: [] }

export const cue = (name: SoundCue, delayMs = 0, gain = 1): ScheduledCue => ({ cue: name, delayMs, gain })

const strikes: ReadonlySet<SoundCue> = new Set(["hit-light", "hit-heavy"])

export const StrikeRingMs = 150

export const verdictAtMs = (play: readonly ScheduledCue[], popupFullMs: number): number => {
  let at = popupFullMs

  for (const scheduled of play) {
    if (strikes.has(scheduled.cue)) {
      at = Math.max(at, scheduled.delayMs + StrikeRingMs)
    }
  }

  return at
}

export const verdictCue = (outcome: TurnOutcome | null, objective: Objective, atMs: number): ScheduledCue | null => {
  if (outcome === null) {
    return null
  }

  if (outcome.result === "lethal") {
    return cue(outcome.overkill === 0 ? "win" : "solver-done", atMs)
  }

  if (outcome.result === "dead") {
    return cue("loss", atMs)
  }

  return objective === "exact-lethal" ? cue("loss", atMs, 0.85) : null
}
