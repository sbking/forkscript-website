import { assert, it } from "@effect/vitest"

import { cueSeconds, instrumentSamples } from "#services/instrument-synthesis"

const cues = ["detent", "press", "ping", "settle"] as const

it("renders distinct bounded contacts without DC, clicks or non-finite samples", () => {
  for (const rate of [44_100, 48_000, 96_000]) {
    for (const cue of cues) {
      for (const variation of [-1, 0, 1]) {
        const samples = instrumentSamples(cue, rate, variation)
        assert.lengthOf(samples, Math.round(cueSeconds[cue] * rate))
        assert.strictEqual(samples[0], 0)
        assert.strictEqual(samples.at(-1), 0)
        let peak = 0
        let sum = 0

        for (const value of samples) {
          peak = Math.max(peak, Math.abs(value))
          sum += value
        }

        assert.isTrue(Number.isFinite(peak))
        assert.isAbove(peak, 0.075)
        assert.isBelow(peak, 0.5)
        assert.isBelow(Math.abs(sum / samples.length), 0.00001)
      }
    }
  }
})

it("places the register's softer second impact 18 ms after the first", () => {
  const rate = 48_000
  const samples = instrumentSamples("settle", rate, 0)
  const spacing = Math.round(0.018 * rate)
  const peak = (start: number) => Math.max(...samples.slice(start, start + rate * 0.005).map(Math.abs))
  assert.closeTo(20 * Math.log10(peak(spacing) / peak(0)), -8, 0.6)
  assert.isBelow(peak(spacing - rate * 0.005), peak(spacing) * 0.35)
})

it("caps variation and changes the contact spectrum between strikes", () => {
  for (const cue of cues) {
    const first = instrumentSamples(cue, 48_000, -1)
    const second = instrumentSamples(cue, 48_000, 1)
    assert.notDeepEqual(first, second)
    assert.deepStrictEqual(first, instrumentSamples(cue, 48_000, -3))
    assert.deepStrictEqual(second, instrumentSamples(cue, 48_000, 5))
  }
})
