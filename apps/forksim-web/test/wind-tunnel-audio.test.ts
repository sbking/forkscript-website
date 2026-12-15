import { assert, describe, it } from "@effect/vitest"

import { admitCue, resultCue } from "#services/wind-tunnel-audio"
import { durations, windSamples } from "#services/wind-tunnel-synthesis"

describe("Wind tunnel audio", () => {
  for (const rate of [44_100, 48_000]) {
    for (const cue of ["detent", "sweep", "converge", "fault"] as const) {
      it(`renders a deterministic, zero-ended ${cue} at ${rate} Hz`, () => {
        const samples = windSamples(cue, rate, 77)
        assert.strictEqual(samples.length, Math.round(rate * durations[cue]))
        assert.strictEqual(samples[0], 0)
        assert.strictEqual(samples.at(-1), 0)
        assert.isTrue(samples.every(Number.isFinite))
        let peak = 0
        let total = 0

        for (const sample of samples) {
          peak = Math.max(peak, Math.abs(sample))
          total += sample
        }

        assert.isAbove(peak, 0.08)
        assert.isBelow(peak, 0.5)
        const dc = total / samples.length
        assert.isBelow(Math.abs(dc), 1e-7)
        const next = windSamples(cue, rate, 78)
        assert.isTrue(samples.some((sample, index) => sample !== next[index]))
        assert.deepStrictEqual(samples, windSamples(cue, rate, 77))
      })
    }
  }

  it("leaves space for decay and caps the active voices", () => {
    assert.isFalse(admitCue("detent", 1, 1.02, 1))
    assert.isTrue(admitCue("detent", 5, 1.04, 1))
    assert.isFalse(admitCue("detent", 6, 1.04, 1))
    assert.isFalse(admitCue("converge", 1, 1.15, 1))
    assert.isTrue(admitCue("converge", 1, 1.2, 1))
  })
  it("distinguishes a fresh verdict from navigation and unrelated renders", () => {
    const current = {
      enabled: true,
      gate: "Blocked",
      parityMatched: false,
      sweeping: false,
      sweepFailed: false,
      domain: "pricing",
      param: 35,
    } as const

    const waiting = { ...current, gate: "Running" } as const
    assert.isNull(resultCue(current, current))
    assert.isNull(resultCue(current, waiting))
    assert.isNull(resultCue(current, { ...current, domain: "cloud-sla" }))
    assert.strictEqual(resultCue(waiting, current), "fault")
    assert.strictEqual(resultCue(current, { ...current, gate: "Confined" }), "fault")
    assert.strictEqual(resultCue(current, { ...current, sweepFailed: true }), "fault")
    assert.strictEqual(resultCue(current, { ...current, gate: "Allowed", param: 15 }), "converge")
    assert.strictEqual(resultCue(current, { ...current, parityMatched: true }), "converge")
    assert.isNull(resultCue(current, { ...current, enabled: false, parityMatched: true }))
  })
})
