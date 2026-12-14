import { assert, describe, it } from "@effect/vitest"

import { hoverCooldown, patches, polyphony, roomTaps, sequence, stealTime, wetReturn } from "#domain/sound-patches"
import type { Part } from "#domain/sound-patches"
import { SoundCues } from "#domain/sound-score"
import { parseSoundPreference, SoundPreferenceKey } from "#services/sound-engine"

const durationOf = (layers: readonly Part[]) => Math.max(...layers.map((p) => p.offset + p.attack + p.decay))

const draws = (seed: number) => Array.from({ length: 128 }, sequence(seed))

describe("Tabletop sound design", () => {
  it("covers every action with finite envelopes and makes silence the endpoint of each voice", () => {
    assert.lengthOf(Object.keys(patches), SoundCues.length)

    for (const name of SoundCues) {
      const patch = patches[name]
      assert.isAtLeast(patch.length, 2, name)

      for (const part of patch) {
        assert.isAbove(part.gain, 0)
        assert.isBelow(part.gain, 1)
        assert.isAbove(part.attack, 0)
        assert.isAtMost(part.decay, name === "win" ? 380 : 180)

        if (part.source === "noise") {
          assert.isBelow(part.low, part.high)
          assert.isAtMost(part.high, 7500)
        } else {
          assert.isAtMost(part.cutoff, 2400)
          assert.isAbove(part.to, 0)
        }
      }
    }
  })
  it("pairs the short linen snap with a delayed felt body and bounds repeated brushing", () => {
    assert.strictEqual(hoverCooldown, 0.08)
    assert.isAtMost(durationOf(patches["card-hover"]), 15)
    assert.isAtMost(durationOf(patches["card-draw"]), 65)
    const landing = patches["card-play"].find((layer) => layer.source === "body")
    assert.deepStrictEqual(
      [landing?.offset, landing?.from, landing?.to, landing?.sweep, landing?.decay],
      [28, 230, 72, 24, 90]
    )
    assert.strictEqual(stealTime, 0.02)
    assert.isAtLeast(polyphony, 16)
  })
  it("uses six decorrelated early reflections and keeps the return at −18 dB", () => {
    assert.lengthOf(roomTaps, 6)
    assert.strictEqual(new Set(roomTaps.map(([ms]) => ms)).size, 6)
    assert.strictEqual(new Set(roomTaps.map(([, pan]) => pan)).size, 6)

    for (const [ms, pan] of roomTaps) {
      assert.isAtLeast(ms, 5)
      assert.isAtMost(ms, 26)
      assert.isBelow(Math.abs(pan), 1)
    }

    assert.closeTo(20 * Math.log10(wetReturn), -18, 1e-9)
  })
  it("voices the five D add9 fundamentals through the same soft mallet envelope", () => {
    const chord = patches.win.flatMap((part) =>
      part.source === "body" && part.attack === 6 && part.cutoff === 2200 ? [part.from] : []
    )

    assert.deepStrictEqual(chord, [146.83, 220, 293.66, 329.63, 369.99])
  })
  it("produces repeatable variations for the same seed", () => {
    const first = draws(367)
    assert.deepStrictEqual(first, draws(367))
    assert.notStrictEqual(first[0], draws(432)[0])
    assert.isTrue(first.every((v) => v >= 0 && v < 1))
  })
  it("reads an explicit mute and starts enabled when the preference is missing", () => {
    assert.strictEqual(SoundPreferenceKey, "forkdeck.sound")
    assert.isFalse(parseSoundPreference("false"))
    assert.isTrue(parseSoundPreference("true"))
    assert.isTrue(parseSoundPreference(null))
  })
})
