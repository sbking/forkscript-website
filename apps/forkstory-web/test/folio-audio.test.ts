import { assert, describe, it } from "@effect/vitest"

import { admitCue, cueFor } from "#services/folio-audio"
import { folioSamples } from "#services/folio-synthesis"

const cues = ["pageTurn", "ribbonDetent", "forkLatch", "sealSettle"] as const

describe("Folio audio", () => {
  it("keeps the rendered cues finite, audible, bounded and centered across sample rates and pitch extremes", () => {
    for (const cue of cues) {
      for (const rate of [44_100, 48_000, 96_000]) {
        for (const variation of [-1, 0, 1]) {
          const samples = folioSamples(cue, rate, variation)
          let peak = 0
          let sum = 0

          for (const sample of samples) {
            peak = Math.max(peak, Math.abs(sample))
            sum += sample
          }

          assert.isTrue(samples.every(Number.isFinite))
          assert.isAtMost(peak, 1)
          assert.isAbove(peak, 0.03)
          assert.isBelow(Math.abs(sum / samples.length), 0.00001)
          assert.isAtMost(samples.length, Math.ceil(0.32 * rate))
        }
      }
    }
  })
  it("reserves at most six voices and ignores repeat triggers inside each cue's cooldown", () => {
    for (const cue of cues) {
      assert.isTrue(admitCue(cue, 5, 1, 0))
      assert.isFalse(admitCue(cue, 6, 1, 0))
      assert.isFalse(admitCue(cue, 0, 1.02, 1))
    }

    assert.isTrue(admitCue("pageTurn", 0, 1.05, 1))
    assert.isFalse(admitCue("sealSettle", 0, 1.05, 1))
  })
  it("silences completions while muted and announces unmute only once", () => {
    const reading = { muted: false, ending: false, completions: 0 }
    const quiet = { ...reading, muted: true }
    const sealed = { ...quiet, completions: 1 }
    assert.isNull(cueFor(reading, quiet))
    assert.isNull(cueFor(quiet, sealed))
    assert.isNull(cueFor(quiet, { ...sealed, ending: true }))
    assert.strictEqual(cueFor(quiet, reading), "ribbonDetent")
    assert.isNull(cueFor(reading, reading))
    assert.strictEqual(cueFor(reading, { ...reading, ending: true }), "sealSettle")
    assert.strictEqual(cueFor(reading, { ...reading, completions: 1 }), "sealSettle")
  })
})
