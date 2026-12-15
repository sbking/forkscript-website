import { assert, it } from "@effect/vitest"
import { Effect } from "effect"

import { Cue, roomTaps, samplesFor, settleGain, stepCooldown, wetReturn } from "#domain/sound-patches"
import { Preferences, soundKey } from "#services/preferences"
import { SoundEngine } from "#services/sound-engine"

import { adopted } from "./adoption.ts"
import { appAt, present } from "./fixtures.ts"

const sampleRate = 48_000

const peak = (wave: Float32Array) => {
  let value = 0

  for (const sample of wave) {
    value = Math.max(value, Math.abs(sample))
  }

  return value
}

const magnitude = (wave: Float32Array, hz: number) => {
  const coefficient = 2 * Math.cos((2 * Math.PI * hz) / sampleRate)
  let start = 0
  let end = 0

  for (const sample of wave) {
    const next = sample + coefficient * end - start
    start = end
    end = next
  }

  return Math.sqrt(start ** 2 + end ** 2 - coefficient * start * end)
}

it("keeps each synthesized envelope below clipping and within its acoustic budget", () => {
  const budget = { step: 55, fork: 75, violation: 150, verified: 340 }

  for (const cue of Cue.literals) {
    for (const rate of [44_100, sampleRate, 96_000]) {
      const wave = samplesFor(cue, rate)
      const duration = wave.length / rate
      assert.isAtMost(duration, budget[cue] / 1000)
      assert.isTrue(wave.every(Number.isFinite))
      assert.isAtLeast(peak(wave), 0.08)
      assert.isBelow(peak(wave), 0.9)
      assert.isBelow(peak(wave.slice(-Math.floor(rate / 1000))), 0.001)
    }
  }
})

it("layers a second relay strike 14 ms later at -7 dB", () => {
  const step = samplesFor("step", sampleRate)
  const fork = samplesFor("fork", sampleRate)
  const offset = sampleRate * 0.014
  assert.deepStrictEqual(fork.slice(0, offset), step.slice(0, offset))
  const settle = step.slice(offset).map((base, i) => (fork[offset + i] ?? 0) - base)
  assert.closeTo(peak(settle) / peak(step), settleGain, 0.0001)
  assert.closeTo(20 * Math.log10(settleGain), -7, 0.01)
  assert.strictEqual(stepCooldown, 0.045)
})

it("resolves the mechanical fault partials and the three notes of the verified bloom", () => {
  const fault = samplesFor("violation", sampleRate)
  const verified = samplesFor("verified", sampleRate)
  const bins = Array.from({ length: 1200 }, (_, index) => index * 20)
  let mass = 0
  let weighted = 0

  for (const hz of bins) {
    const level = magnitude(fault, hz)
    mass += level
    weighted += level * hz
  }

  assert.isBelow(weighted / mass, 750)
  assert.isAbove(magnitude(fault, 165), magnitude(fault, 1000) * 30)
  assert.isAbove(magnitude(fault, 233), magnitude(fault, 1000) * 30)

  for (const hz of [293.66, 440, 659.25]) {
    assert.isAbove(magnitude(verified, hz), magnitude(verified, hz + 60) * 5)
  }
})

it("sends a bounded stereo reflection cluster to the wet return", () => {
  assert.lengthOf(roomTaps, 5)
  assert.isTrue(roomTaps.every(([ms, pan]) => ms >= 5 && ms <= 24 && Math.abs(pan) < 1))
  assert.closeTo(20 * Math.log10(wetReturn), -18, 0.01)
  assert.isBelow(Math.max(...roomTaps.map(([ms]) => ms)) + 146, 180)
})

it.layer(Preferences.layerBrowser)("Browser preferences", (test) => {
  test.effect("persists mute across preference reads and restores the previous value", () =>
    Effect.gen(function* persisted() {
      const preferences = yield* Preferences
      const previous = localStorage.getItem(soundKey)

      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          if (previous === null) {
            localStorage.removeItem(soundKey)
          } else {
            localStorage.setItem(soundKey, previous)
          }
        })
      )

      yield* preferences.store(false)
      assert.strictEqual(localStorage.getItem(soundKey), "false")
      assert.isFalse(yield* preferences.sound)
      yield* preferences.store(true)
      assert.isTrue(yield* preferences.sound)
    })
  )
})

it.layer(appAt("/"), { excludeTestServices: true })("Instrument sound", (test) => {
  test.effect("adopts a muted preference, follows a toggle, and plays silently in SSR", () =>
    Effect.gen(function* muted() {
      const preferences = yield* Preferences
      yield* preferences.store(false)
      const page = yield* adopted
      const button = present(page.querySelector<HTMLButtonElement>(".sound"), "audio toggle")
      yield* Effect.yieldNow
      assert.strictEqual(button.getAttribute("aria-pressed"), "false")
      button.click()
      yield* Effect.yieldNow
      assert.isTrue(yield* preferences.sound)
      const sound = yield* SoundEngine
      yield* sound.setEnabled(false)

      for (const cue of Cue.literals) {
        yield* sound.play(cue)
      }
    })
  )
})
