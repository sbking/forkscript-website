import { assert, describe, it } from "@effect/vitest"

import { admitCue } from "../src/services/desk-audio.ts"
import { deskCues } from "../src/services/desk-synthesis.ts"

describe("Clearing desk audio admission", () => {
  it("allows at most six ringing voices, even after a cooldown expires", () => {
    for (const cue of deskCues) {
      assert.isTrue(admitCue(cue, 5, 1, 0))
      assert.isFalse(admitCue(cue, 6, 1, 0))
      assert.isFalse(admitCue(cue, 7, 1, 0))
    }
  })
  it("admits a new cue at its own cooldown boundary", () => {
    const intervals = { detent: 45, stamp: 55, fork: 90, rewind: 30, seal: 120 }

    for (const cue of deskCues) {
      const seconds = intervals[cue] / 1000
      assert.isFalse(admitCue(cue, 0, seconds - 0.0001, 0))
      assert.isTrue(admitCue(cue, 0, seconds, 0))
      assert.isFalse(admitCue(cue, 1, seconds, seconds))
    }
  })
})
