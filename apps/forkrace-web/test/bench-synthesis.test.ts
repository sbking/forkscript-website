import { assert, describe, it } from "@effect/vitest"

import { benchSamples } from "#services/bench-synthesis"

const bounds = [
  ["relay", 0.051],
  ["pulse", 0.048],
  ["collision", 0.17],
  ["safe", 0.33],
] as const

const rms = (frames: Float32Array) =>
  Math.sqrt(frames.reduce((sum, sample) => sum + sample * sample, 0) / frames.length)

const after = (frames: Float32Array, ms: number) => rms(frames.subarray(48 * ms, 48 * (ms + 4)))

describe("Bench synthesis", () => {
  for (const [cue, duration] of bounds) {
    it(`${cue} is centered, finite, audible and bounded at common device rates`, () => {
      for (const rate of [32_000, 44_100, 48_000, 96_000]) {
        for (const variation of [-1, 0, 1]) {
          const samples = benchSamples(cue, rate, variation)
          assert.strictEqual(samples.length, Math.round(rate * duration))
          assert.isTrue(samples.every(Number.isFinite))
          assert.strictEqual(samples[0], 0)
          assert.strictEqual(samples.at(-1), 0)
          const dc = samples.reduce((a, b) => a + b, 0) / samples.length
          let peak = 0

          for (const amplitude of samples) {
            peak = Math.max(peak, Math.abs(amplitude))
          }

          assert.isBelow(Math.abs(dc), 1e-7)
          assert.isAtMost(peak, 10 ** (-6 / 20))
          assert.isAbove(rms(samples), 0.009)
        }
      }
    })
  }

  it("keeps seeded transients deterministic and separates their two contacts", () => {
    const first = benchSamples("relay", 48_000, 0)
    assert.deepStrictEqual(first, benchSamples("relay", 48_000, 0))
    const varied = benchSamples("relay", 48_000, 0.8)
    assert.isTrue(varied.some((frame, i) => frame !== first[i]))
    assert.isAbove(after(first, 13), after(first, 9) * 1.4)
    assert.isBelow(after(first, 13), after(first, 0) * 0.55)
    const collision = benchSamples("collision", 48_000, 0)
    assert.isAbove(after(collision, 65), after(collision, 60) * 5)
    assert.isBelow(after(collision, 65), after(collision, 0))
  })
})
