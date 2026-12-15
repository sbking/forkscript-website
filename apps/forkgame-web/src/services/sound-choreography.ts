import type { StepDiff } from "#domain/board"
import type { DeathReason, Outcome } from "#domain/game-state"
import { Motion } from "#domain/motion"

import type { SoundCue } from "./sound-engine.ts"

export const SampleIds = [
  "step-0",
  "step-1",
  "step-2",
  "step-3",
  "wait",
  "bump",
  "push-0",
  "push-1",
  "push-2",
  "clunk",
  "switch-on",
  "switch-off",
  "door-open",
  "door-close",
  "crumble",
  "laser",
  "pit",
  "sentinel",
  "timeout",
  "rewind-0",
  "rewind-1",
  "forward-0",
  "forward-1",
  "foresight",
  "unwinnable",
  "unknown",
  "ghosts",
  "seal",
  "wake",
  "win",
  "tick",
  "deny",
  "paint",
] as const

export type SampleId = (typeof SampleIds)[number]

export const CueSamples = {
  step: ["step-0", "step-1", "step-2", "step-3"],
  wait: ["wait"],
  bump: ["bump"],
  push: ["push-0", "push-1", "push-2"],
  clunk: ["clunk"],
  switchOn: ["switch-on"],
  switchOff: ["switch-off"],
  door: ["door-open", "door-close"],
  crumble: ["crumble"],
  laser: ["laser"],
  pit: ["pit"],
  sentinel: ["sentinel"],
  timeout: ["timeout"],
  foresight: ["foresight"],
  unwinnable: ["unwinnable"],
  unknown: ["unknown"],
  ghosts: ["ghosts"],
  rewind: ["rewind-0", "rewind-1"],
  forward: ["forward-0", "forward-1"],
  seal: ["seal"],
  wake: ["wake"],
  win: ["win"],
  tick: ["tick"],
  deny: ["deny"],
  paint: ["paint"],
} satisfies Record<SoundCue, readonly SampleId[]>

export const SamplePadMs = 1.6

export const SentinelClampMs = Motion.sentinelClampMs

export const RewindDetentMs = Motion.rewindDetentMs

export const SampleMarkerMs = {
  step: 0,
  wait: Motion.waitBreathMs,
  bump: 0,
  push: Motion.pushSettleMs,
  clunk: 0,
  switchOn: 0,
  switchOff: 0,
  door: Motion.doorMs,
  crumble: 0,
  laser: 0,
  pit: 0,
  sentinel: SentinelClampMs,
  timeout: 0,
  foresight: 0,
  unwinnable: 0,
  unknown: 0,
  ghosts: 0,
  rewind: RewindDetentMs,
  forward: 0,
  seal: 0,
  wake: 0,
  win: 0,
  tick: 0,
  deny: 0,
  paint: 0,
} satisfies Record<SoundCue, number>

export interface ScheduledCue {
  readonly cue: SoundCue
  readonly arg: number | null
  readonly delayMs: number
}

export const cueAt = (cue: SoundCue, visualMs: number, arg: number | null = null): ScheduledCue => ({
  cue,
  arg,
  delayMs: Math.max(0, Math.round(visualMs - SampleMarkerMs[cue] - SamplePadMs)),
})

const DeathCues = {
  laser: "laser",
  pit: "pit",
  sentinel: "sentinel",
  goal: "sentinel",
  out_of_turns: "timeout",
} satisfies Record<DeathReason, SoundCue>

const movementCue = (diff: StepDiff): ScheduledCue => {
  if (diff.pushed) {
    return cueAt("push", Motion.pushSettleMs)
  }

  if (diff.bumped) {
    return cueAt(diff.pushFailed ? "clunk" : "bump", Motion.lungeImpactMs)
  }

  return diff.waited ? cueAt("wait", Motion.waitBreathMs) : cueAt("step", Motion.stepContactMs)
}

const plateLandingMs = (diff: StepDiff): number => {
  if (diff.pushed) {
    return Motion.pushSettleMs
  }

  return diff.moved ? Motion.stepContactMs : Motion.sentinelArrivalMs
}

const plateCues = (diff: StepDiff): readonly ScheduledCue[] => {
  if (diff.switchOn) {
    return [cueAt("switchOn", plateLandingMs(diff))]
  }

  return diff.switchOff ? [cueAt("switchOff", Motion.plateReleaseMs)] : []
}

const verdictCue = (status: Outcome, reason: DeathReason | null): SoundCue | null => {
  if (status === "dead") {
    return reason === null ? "sentinel" : DeathCues[reason]
  }

  return status === "win" || status === "timeout" ? status : null
}

export const stepChoreography = (
  diff: StepDiff,
  status: Outcome,
  reason: DeathReason | null
): readonly ScheduledCue[] => {
  const verdict = verdictCue(status, reason)
  const verdictMs = diff.moved ? Motion.terminalMovedMs : Motion.terminalStillMs

  return [
    movementCue(diff),
    ...(diff.crumbled > 0 ? [cueAt("crumble", Motion.crumbleDelayMs)] : []),
    ...plateCues(diff),
    ...(diff.doorOpened || diff.doorClosed
      ? [cueAt("door", Motion.doorDelayMs + Motion.doorMs, diff.doorOpened ? 1 : 0)]
      : []),
    ...(verdict === null ? [] : [cueAt(verdict, verdictMs)]),
  ]
}

export const jumpChoreography = (forward: boolean): ScheduledCue =>
  forward ? cueAt("forward", 0) : cueAt("rewind", Motion.snapMs)
