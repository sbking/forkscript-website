import { assert, describe, it } from "@effect/vitest"

import { cueFor } from "#services/bench-audio"

const waiting = { muted: false, tick: 8, schedule: "checkout-buggy-p-0.1", fault: false, proven: false }

describe("Bench transport cues", () => {
  it("sounds a single collision on entry and a pulse when stepping away", () => {
    const fault = { ...waiting, tick: 9, fault: true }
    assert.strictEqual(cueFor(waiting, fault), "collision")
    assert.isNull(cueFor(fault, fault))
    assert.strictEqual(cueFor(fault, waiting), "pulse")
  })

  it("avoids a phantom pulse on query changes and plays one confirmation for the clean proof", () => {
    const loading = { ...waiting, tick: -1 }
    const switched = { ...waiting, tick: 7, schedule: "checkout-fixed-p-root-end-7" }
    const proven = { ...switched, proven: true }
    assert.isNull(cueFor(waiting, loading))
    assert.isNull(cueFor(waiting, switched))
    assert.strictEqual(cueFor(loading, proven), "safe")
    assert.isNull(cueFor(proven, proven))
  })

  it("gives mute priority over playback and sounds the switch when re-enabled", () => {
    const muted = { ...waiting, muted: true }
    assert.isNull(cueFor(waiting, { ...muted, tick: 9, fault: true }))
    assert.isNull(cueFor(muted, { ...muted, proven: true }))
    assert.strictEqual(cueFor(muted, waiting), "relay")
  })
})
