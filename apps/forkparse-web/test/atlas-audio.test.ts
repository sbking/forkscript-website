import { assert, describe, it } from "@effect/vitest"

import { admitCue, cueFor } from "#services/atlas-audio"
import { atlasSamples, cueSeconds } from "#services/atlas-synthesis"

const cues = ["detent", "key", "rewind", "settle"] as const

describe("Atlas escapement", () => {
  it("prints four distinct finite, zero-mean mechanical strokes with headroom", () => {
    for (const rate of [44_100, 48_000, 96_000]) {
      const lengths = new Set<number>()

      for (const cue of cues) {
        for (const variation of [-1, 0, 1]) {
          const buffer = atlasSamples(cue, rate, variation)
          lengths.add(buffer.length)
          assert.strictEqual(buffer.length, Math.round(cueSeconds[cue] * rate))
          assert.strictEqual(buffer[0], 0)
          assert.strictEqual(buffer.at(-1), 0)
          let peak = 0
          let sum = 0

          for (const sample of buffer) {
            peak = Math.max(peak, Math.abs(sample))
            sum += sample
          }

          assert.isTrue(Number.isFinite(sum))
          assert.isBelow(Math.abs(sum / buffer.length), 1e-8)
          assert.isAbove(peak, 0.04)
          assert.isBelow(peak, 0.55)
        }
      }

      assert.strictEqual(lengths.size, 4)
    }
  })
  it("keeps the settle warm, with a second impact after 16 ms and a short decay", () => {
    const rate = 48_000
    const samples = atlasSamples("settle", rate, 0)

    const energy = (start: number, end: number) =>
      samples.slice(Math.round(rate * start), Math.round(rate * end)).reduce((sum, value) => sum + value * value, 0)

    assert.isAbove(energy(0.016, 0.02), energy(0.012, 0.016))
    assert.isBelow(samples.length / rate, 0.12)
    let delta = 0
    let previous = 0

    for (const sample of samples) {
      delta += (sample - previous) ** 2
      previous = sample
    }

    const bound = (rate / 4) * Math.sqrt(delta / energy(0, 0.12))
    assert.isAtMost(bound, 850)
  })
  it("enforces the six-voice limit and separate cue cooldowns", () => {
    for (const cue of cues) {
      assert.isTrue(admitCue(cue, 5, 1, 0))
      assert.isFalse(admitCue(cue, 6, 1, 0))
      assert.isFalse(admitCue(cue, 0, 1, 0.99))
    }

    assert.isTrue(admitCue("rewind", 1, 1, 0.97))
    assert.isFalse(admitCue("settle", 1, 1, 0.97))
  })
  it("only settles a changed edit once and stays quiet through hydration and specimen switches", () => {
    const initial = { specimen: "telescope", muted: false, settled: null }
    const settled = { ...initial, settled: 1 }
    const muted = { ...initial, muted: true }
    assert.isNull(cueFor(initial, initial))
    assert.strictEqual(cueFor(initial, settled), "settle")
    assert.isNull(cueFor(settled, settled))
    assert.isNull(cueFor(settled, initial))
    assert.strictEqual(cueFor(settled, { ...settled, settled: 2 }), "settle")
    assert.isNull(cueFor(initial, { ...settled, specimen: "redos" }))
    assert.isNull(cueFor(settled, muted))
    assert.strictEqual(cueFor(muted, initial), "detent")
  })
})
