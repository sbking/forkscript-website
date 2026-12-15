import { assert, describe, it } from "@effect/vitest"

import { cueSeconds, deskCues, deskSamples } from "../src/services/desk-synthesis.ts"

describe("Clearing desk synthesis", () => {
  for (const cue of deskCues) {
    it(`renders a deterministic ${cue} transient without clipping or DC bias`, () => {
      for (const rate of [32_000, 44_100, 48_000, 96_000]) {
        for (const variation of [-1, 0, 1]) {
          const samples = deskSamples(cue, rate, variation)
          assert.strictEqual(samples.length, Math.round(rate * cueSeconds(cue)))
          assert.isTrue(samples.every(Number.isFinite))
          assert.strictEqual(samples[0], 0)
          assert.strictEqual(samples.at(-1), 0)
          let peak = 0
          let sum = 0

          for (const sample of samples) {
            peak = Math.max(peak, Math.abs(sample))
            sum += sample
          }

          const mean = sum / samples.length
          assert.isAbove(peak, 0.035)
          assert.isBelow(peak, 0.9)
          assert.isBelow(Math.abs(mean), 0.01)
          assert.deepStrictEqual(samples, deskSamples(cue, rate, variation))
        }
      }
    })
  }

  it("preserves a distinct transient and bounded pitch variation for each cue", () => {
    const lengths = new Set(deskCues.map((cue) => deskSamples(cue, 48_000).length))
    assert.strictEqual(lengths.size, deskCues.length)
    assert.notDeepEqual(deskSamples("stamp", 48_000, -1), deskSamples("stamp", 48_000, 1))
    assert.deepStrictEqual(deskSamples("stamp", 48_000, -1), deskSamples("stamp", 48_000, -99))
  })
})
