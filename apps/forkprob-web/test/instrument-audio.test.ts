import { assert, it } from "@effect/vitest"

import { admitCue, cueFor } from "#services/instrument-audio"
import type { SoundState } from "#services/instrument-audio"

const resting: SoundState = { muted: false, solved: false, demo: "wordle", requested: null, ran: null }

it("keeps initial renders and demo changes silent, then registers a solve once", () => {
  const solved = { ...resting, solved: true }
  assert.isNull(cueFor(resting, resting))
  assert.isNull(cueFor({ ...resting, demo: "sonar" }, solved))
  assert.strictEqual(cueFor(resting, solved), "settle")
  assert.isNull(cueFor(solved, solved))
})

it("registers an applied edit only when that source has run", () => {
  const pending = { ...resting, requested: "edit" }
  const failed = { ...pending, ran: "earlier" }
  const ran = { ...pending, ran: "edit" }
  assert.isNull(cueFor(resting, pending))
  assert.isNull(cueFor(pending, failed))
  assert.strictEqual(cueFor(pending, ran), "settle")
  assert.isNull(cueFor(ran, ran))
  assert.isNull(cueFor(ran, resting))
})

it("respects mute across solves and acknowledges the return of sound", () => {
  const muted = { ...resting, muted: true }
  assert.isNull(cueFor(resting, muted))
  assert.isNull(cueFor(muted, { ...muted, solved: true }))
  assert.strictEqual(cueFor(muted, resting), "detent")
})

it("limits polyphony to six voices and coalesces rapid gestures", () => {
  for (const cue of ["detent", "press", "ping", "settle"] as const) {
    assert.isTrue(admitCue(cue, 5, 1, 0))
    assert.isFalse(admitCue(cue, 6, 1, 0))
    assert.isFalse(admitCue(cue, 0, 1.01, 1))
  }
})
