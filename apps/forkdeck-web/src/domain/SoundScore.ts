/* oxlint-disable no-redeclare -- a Schema shares its name with the type it decodes to, as across ForkDeck */
import { Schema } from "effect"

import type { Objective, TurnOutcome } from "./Turn.ts"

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

export const SoundCue = Schema.Literals(SoundCues)

export type SoundCue = typeof SoundCue.Type

export const ScheduledCue = Schema.Struct({
  cue: SoundCue,
  delayMs: Schema.Int,
  gain: Schema.Finite,
})

export type ScheduledCue = typeof ScheduledCue.Type

export const SoundScore = Schema.Struct({
  seq: Schema.Int,
  cues: Schema.Array(ScheduledCue),
})

export type SoundScore = typeof SoundScore.Type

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
    return cue("win", atMs)
  }

  if (outcome.result === "dead") {
    return cue("loss", atMs)
  }

  return objective === "exact-lethal" ? cue("loss", atMs, 0.85) : null
}
