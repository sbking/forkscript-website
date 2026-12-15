import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { fallbackLayers } from "#services/foley-score"

import { SampleIds, SampleMarkerMs } from "../src/services/sound-choreography.ts"
import {
  audioUrl,
  admitVoice,
  SoundCues,
  BankLoadOrder,
  CueVoices,
  GroupVoiceCap,
  MasterLowpassHz,
  makeHybridEngine,
  makeVoicePlanner,
  MaxStreak,
  seededRandom,
  SoundEngine,
} from "../src/services/sound-engine.ts"

const defined = <T>(value: T | undefined, what: string): T => {
  if (value === undefined) {
    throw new Error(`expected ${what}`)
  }

  return value
}

describe("SoundEngine", () => {
  it.effect("is silent and always succeeds on the server and in tests", () =>
    Effect.gen(function* silent() {
      const sound = yield* SoundEngine
      yield* sound.play("win")
      yield* sound.play("foresight", 7)
    }).pipe(Effect.provide(SoundEngine.layerNoop))
  )

  it("fetches each sample under the app's base path", () => {
    assert.strictEqual(audioUrl("/", "step-0"), "/audio/step-0.ogg")
    assert.strictEqual(audioUrl("/forkgame/", "step-0"), "/forkgame/audio/step-0.ogg")
    assert.strictEqual(audioUrl("/forkgame", "door-open"), "/forkgame/audio/door-open.ogg")
  })

  it("loads every sample once, the most frequent first", () => {
    assert.deepStrictEqual([...BankLoadOrder].toSorted(), [...SampleIds].toSorted())
    assert.deepStrictEqual(BankLoadOrder.slice(0, 4), ["step-0", "step-1", "step-2", "step-3"])
    assert.isBelow(BankLoadOrder.indexOf("rewind-0"), BankLoadOrder.indexOf("win"))
  })

  it("varies footsteps round-robin without repeating one, within a gentle pitch jitter", () => {
    const plan = makeVoicePlanner(seededRandom(7))
    const plans = Array.from({ length: 200 }, (_, i) => plan("step", undefined, i * 1000))

    for (const [i, voicePlan] of plans.entries()) {
      assert.notStrictEqual(voicePlan.sample, plans[i + 1]?.sample)
      assert.isAtMost(Math.abs(voicePlan.rate - 1), CueVoices.step.jitter + 1e-9)
      assert.strictEqual(voicePlan.gain, CueVoices.step.gain)
    }

    assert.deepStrictEqual([...new Set(plans.map((voicePlan) => voicePlan.sample))].toSorted(), [
      "step-0",
      "step-1",
      "step-2",
      "step-3",
    ])
  })

  it("keeps tuned cues in tune, and pitches Foresight's shimmer by the length of the path", () => {
    const plan = makeVoicePlanner(seededRandom(3))

    for (const cue of ["win", "wake", "unknown", "ghosts", "timeout"] as const) {
      assert.strictEqual(plan(cue, undefined, 0).rate, 1, cue)
    }

    assert.isAbove(plan("foresight", 3, 0).rate, plan("foresight", 12, 5000).rate)
    assert.isAtLeast(plan("foresight", 99, 10_000).rate, 0.94)
  })

  it("opens or closes the door by its arg", () => {
    const plan = makeVoicePlanner(seededRandom(1))

    assert.strictEqual(plan("door", 1, 0).sample, "door-open")
    assert.strictEqual(plan("door", 0, 0).sample, "door-close")
  })

  it("winds a held rewind up gently, sharing the streak with redo, and lets it rest after a pause", () => {
    const plan = makeVoicePlanner(seededRandom(11))
    const held = Array.from({ length: 10 }, (_, i) => plan(i === 4 ? "forward" : "rewind", undefined, i * 150))
    const ceiling = (1 + CueVoices.rewind.jitter) * (1 + 0.016 * MaxStreak) + 1e-9

    assert.deepStrictEqual(
      held.map((voicePlan) => voicePlan.streak),
      [0, 1, 2, 3, 4, 5, 6, 6, 6, 6]
    )
    assert.isAbove(defined(held[6], "a seventh rewind").rate, defined(held[0], "a first rewind").rate)

    for (const voicePlan of held) {
      assert.isAtLeast(voicePlan.gain, 0.7 * CueVoices.rewind.gain - 1e-9)
      assert.isAtMost(voicePlan.rate, ceiling)
    }

    assert.strictEqual(plan("rewind", undefined, 10 * 150 + 1000).streak, 0)
  })

  it("schedules a physical fallback at the first transient for every cue", () => {
    for (const cue of SoundCues) {
      const layers = fallbackLayers(cue)
      assert.isTrue(
        layers.some(({ parameters }) => parameters[0] === 0),
        cue
      )

      for (const { parameters } of layers) {
        assert.isAtLeast(parameters[0], 0)
        assert.isAbove(parameters[1], 0)
      }
    }
  })

  it("aligns the fallback's principal transients with the exact recorded markers", () => {
    for (const [cue, kind, at] of [
      ["wait", "grain", 150],
      ["push", "knock", 150],
      ["door", "knock", 300],
      ["rewind", "knock", 186],
      ["sentinel", "knock", 45],
    ] as const) {
      const events = fallbackLayers(cue)
      assert.strictEqual(SampleMarkerMs[cue], at, cue)
      assert.isTrue(
        events.some((event) => event.kind === kind && event.parameters[0] * 1000 === at),
        cue
      )
    }
  })

  it("gives door opening and closing distinct physical impacts", () => {
    const opening = fallbackLayers("door", 1).find(({ kind }) => kind === "knock")
    const closing = fallbackLayers("door", 0).find(({ kind }) => kind === "knock")
    assert.strictEqual(opening?.parameters[1], 104)
    assert.strictEqual(closing?.parameters[1], 92)
  })

  it("fades the previous rewind as soon as a new timeline gesture starts", () => {
    const first = { endsAt: 0.27 }
    const second = { endsAt: 0.39 }
    assert.strictEqual(GroupVoiceCap.timeline, 1)
    assert.deepStrictEqual(admitVoice("timeline", [first], second, 0.12), { active: [second], fade: [first] })
    assert.deepStrictEqual(admitVoice("timeline", [first], second, 0.27), { active: [second], fade: [] })
  })

  it("lets a short run of steps overlap and retires the oldest audible step first", () => {
    const voices = [0.1, 0.5, 0.4, 0.6].map((endsAt) => ({ endsAt }))
    const next = { endsAt: 0.7 }
    assert.deepStrictEqual(admitVoice("footfall", voices, next, 0.2), {
      active: [...voices.slice(2), next],
      fade: [voices[1]],
    })
  })

  it.effect("detaches its gesture listeners on release even when Web Audio is unavailable", () =>
    Effect.gen(function* unsupportedAudio() {
      const gestures = new EventTarget()
      let attempts = 0

      const engine = makeHybridEngine({
        gestures,
        createContext: () => {
          attempts += 1

          return null
        },
        load: () => Effect.void,
      })

      assert.strictEqual(attempts, 0)

      for (const type of ["pointerdown", "pointerup", "keydown"]) {
        gestures.dispatchEvent(new Event(type))
      }

      assert.strictEqual(attempts, 3)
      assert.isFalse(engine.loaded("step-0"))
      yield* engine.close
      gestures.dispatchEvent(new Event("keydown"))
      gestures.dispatchEvent(new Event("pointerdown"))
      gestures.dispatchEvent(new Event("pointerup"))
      engine.play("step")
      assert.strictEqual(attempts, 3)
    })
  )

  it("keeps the master air ceiling above every fallback oscillator and noise band", () => {
    assert.strictEqual(MasterLowpassHz, 16_000)

    for (const cue of SoundCues) {
      for (const { kind, parameters } of fallbackLayers(cue)) {
        const upper = kind === "rub" ? parameters[3] : Math.max(parameters[1], parameters[2])
        assert.isBelow(upper, MasterLowpassHz, cue)
      }
    }
  })
})
