import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import type { SampleId } from "../src/services/SoundChoreography.ts"
import { SampleIds } from "../src/services/SoundChoreography.ts"
import type { SampleStore } from "../src/services/SoundEngine.ts"
import {
  audioUrl,
  BankLoadOrder,
  CueVoices,
  GroupVoiceCap,
  MasterLowpassHz,
  makeHybridEngine,
  makeVoicePlanner,
  MaxStreak,
  seededRandom,
  SoundEngine,
} from "../src/services/SoundEngine.ts"

type ParamEvent = readonly [string, number, number]

const defined = <T>(value: T | undefined, what: string): T => {
  if (value === undefined) {
    throw new Error(`expected ${what}`)
  }

  return value
}

const fakeParam = (initial: number) => {
  const events: ParamEvent[] = []

  const param = {
    value: initial,
    events,
    setValueAtTime: (value: number, at: number) => {
      events.push(["set", value, at])

      return param
    },
    linearRampToValueAtTime: (value: number, at: number) => {
      events.push(["linear", value, at])

      return param
    },
    exponentialRampToValueAtTime: (value: number, at: number) => {
      events.push(["exponential", value, at])

      return param
    },
    setTargetAtTime: (value: number, at: number) => {
      events.push(["target", value, at])

      return param
    },
    cancelScheduledValues: (at: number) => {
      events.push(["cancel", 0, at])

      return param
    },
  }

  return param
}

const fakeNode = <T extends object>(extra: T) => {
  const node = {
    ...extra,
    connect: <N>(target: N): N => target,
    disconnect: () => {
      node.connected = false
    },
    connected: true,
  }

  return node
}

const fakeBuffer = (length: number, rate: number) => {
  const samples = new Float32Array(length)

  return { duration: length / rate, getChannelData: () => samples }
}

type FakeBuffer = ReturnType<typeof fakeBuffer>

const noBuffer = (): FakeBuffer | null => null

const fakeSource = (kind: "buffer" | "oscillator") => {
  const starts: number[] = []
  const stops: number[] = []
  const listens: string[] = []

  return fakeNode({
    kind,
    starts,
    stops,
    buffer: noBuffer(),
    loop: false,
    playbackRate: fakeParam(1),
    frequency: fakeParam(440),
    start: (at: number) => {
      starts.push(at)
    },
    stop: (at: number) => {
      stops.push(at)
    },
    listens,
    addEventListener: (type: string) => {
      listens.push(type)
    },
  })
}

type FakeSource = ReturnType<typeof fakeSource>

const initialState = (): "running" | "suspended" | "closed" => "running"

const fakeContext = () => {
  const sources: FakeSource[] = []
  const filterHz: ReturnType<typeof fakeParam>[] = []

  const context = {
    currentTime: 0,
    sampleRate: 48_000,
    state: initialState(),
    destination: fakeNode({}),
    sources,
    filterHz,
    closes: 0,
    createGain: () => fakeNode({ gain: fakeParam(1) }),
    createBiquadFilter: () => {
      const frequency = fakeParam(350)
      filterHz.push(frequency)

      return fakeNode({ type: "lowpass", frequency, Q: fakeParam(1) })
    },
    createDynamicsCompressor: () =>
      fakeNode({
        threshold: fakeParam(-24),
        knee: fakeParam(30),
        ratio: fakeParam(12),
        attack: fakeParam(0.003),
        release: fakeParam(0.25),
      }),
    createOscillator: () => {
      const source = fakeSource("oscillator")
      sources.push(source)

      return source
    },
    createBufferSource: () => {
      const source = fakeSource("buffer")
      sources.push(source)

      return source
    },
    createBuffer: (_channels: number, length: number, rate: number) => fakeBuffer(length, rate),
    resume: () => {
      context.state = "running"
    },
    close: () => {
      context.closes += 1
      context.state = "closed"

      return Promise.resolve()
    },
  }

  return context
}

type FakeContext = ReturnType<typeof fakeContext>

const harness = () => {
  const contexts: FakeContext[] = []
  const stores: SampleStore[] = []
  const gestures = new EventTarget()

  const engine = makeHybridEngine({
    createContext: () => {
      const context = fakeContext()
      contexts.push(context)

      // SAFETY: the fake implements every AudioContext member the engine calls, and these tests exercise each one.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a structural fake stands in for the browser's AudioContext
      return context as never
    },
    gestures,
    load: (_ctx, store) =>
      Effect.sync(() => {
        stores.push(store)
      }),
  })

  const decode = (sample: SampleId, seconds: number) => {
    const store = defined(stores[0], "the bank loader to have started")

    // SAFETY: the fake buffer has the duration and channel data the engine reads from a decoded AudioBuffer.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a structural fake stands in for a decoded AudioBuffer
    store(sample, fakeBuffer(Math.round(seconds * 48_000), 48_000) as never)
  }

  const context = () => defined(contexts[0], "an audio context")

  return { engine, contexts, gestures, decode, context }
}

const press = (gestures: EventTarget, type = "keydown") => gestures.dispatchEvent(new Event(type))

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

  it("starts its audio graph on the first key or pointer press, and loads the bank once", () => {
    const { contexts, engine, gestures } = harness()

    assert.lengthOf(contexts, 0)
    press(gestures)
    press(gestures, "pointerdown")
    assert.lengthOf(contexts, 1)
    assert.isFalse(engine.loaded("step-0"))
  })

  it("plays a physical fallback when a cue comes before its sample is decoded, so the first press is never silent", () => {
    const { context, engine, gestures } = harness()
    press(gestures)

    for (const cue of ["step", "push", "door", "rewind", "win", "laser", "tick"] as const) {
      const before = context().sources.length
      engine.play(cue)
      const started = context().sources.slice(before)

      assert.isNotEmpty(started, cue)

      for (const source of started) {
        assert.lengthOf(source.starts, 1, cue)
      }
    }
  })

  it("plays the decoded sample once it is ready, at a jittered rate", () => {
    const { context, decode, engine, gestures } = harness()
    press(gestures)

    for (const sample of ["step-0", "step-1", "step-2", "step-3"] as const) {
      decode(sample, 0.11)
    }

    const before = context().sources.length
    engine.play("step")
    const started = context().sources.slice(before)
    const played = defined(started[0], "a started voice")

    assert.lengthOf(started, 1)
    assert.strictEqual(played.kind, "buffer")
    assert.isAtMost(Math.abs(played.playbackRate.value - 1), CueVoices.step.jitter)
    assert.isTrue(engine.loaded("step-0"))
  })

  it("chokes the previous rewind when the next one starts, so holding Z never piles up", () => {
    const { context, decode, engine, gestures } = harness()
    press(gestures)
    decode("rewind-0", 0.27)
    decode("rewind-1", 0.27)

    assert.strictEqual(GroupVoiceCap.timeline, 1)
    engine.play("rewind")

    const first = defined(
      context().sources.find((source) => source.kind === "buffer"),
      "the first rewind"
    )

    context().currentTime = 0.12
    engine.play("rewind")

    assert.deepStrictEqual(first.stops, [0.12 + 0.035 + 0.005])
  })

  it.effect("closes its context and stops listening for gestures when released", () =>
    Effect.gen(function* released() {
      const { context, contexts, engine, gestures } = harness()
      press(gestures)
      yield* engine.close
      press(gestures)
      engine.play("step")

      assert.lengthOf(contexts, 1)
      assert.strictEqual(context().closes, 1)
    })
  )

  it("rolls its master bus off at the 16 kHz air ceiling", () => {
    const { context, gestures } = harness()
    press(gestures)

    assert.strictEqual(MasterLowpassHz, 16_000)
    assert.isTrue(context().filterHz.some((frequency) => frequency.value === MasterLowpassHz))
  })
})
