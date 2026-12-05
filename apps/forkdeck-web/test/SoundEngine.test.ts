import { assert, describe, it } from "@effect/vitest"
import { Deferred, Duration, Effect, Option } from "effect"

import { cue, SoundCues } from "../src/domain/SoundScore.ts"
import {
  audioUrl,
  BankLoadOrder,
  CueSamples,
  CueVoices,
  DeferredCueLeadSec,
  GroupVoiceCap,
  makeTableAudio,
  makeVoicePlanner,
  MasterLowpassHz,
  parseSoundPreference,
  SampleIds,
  seededRandom,
  SoundEngine,
} from "../src/services/SoundEngine.ts"
import type { AudioPlatform, SampleId } from "../src/services/SoundEngine.ts"

const defined = <T>(value: T | undefined, what: string): T => {
  if (value === undefined) {
    throw new Error(`expected ${what}`)
  }

  return value
}

const settleFor = (ms: number) => Effect.sleep(Duration.millis(ms))

const fakeParam = (initial: number) => {
  const events: (readonly [string, number, number])[] = []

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

const fakeNode = <T extends object>(extra: T) => ({
  ...extra,
  connect: <N>(target: N): N => target,
  disconnect: () => extra,
})

const fakeBuffer = (length: number, rate: number) => {
  const samples = new Float32Array(length)

  return { duration: length / rate, length, getChannelData: () => samples }
}

type FakeBuffer = ReturnType<typeof fakeBuffer>

const noBuffer = (): FakeBuffer | null => null

const fakeSource = (kind: "buffer" | "oscillator") => {
  const starts: number[] = []
  const stops: number[] = []

  return fakeNode({
    kind,
    starts,
    stops,
    buffer: noBuffer(),
    playbackRate: fakeParam(1),
    frequency: fakeParam(440),
    start: (at: number) => {
      starts.push(at)
    },
    stop: (at: number) => {
      stops.push(at)
    },
    addEventListener: () => starts,
  })
}

type FakeSource = ReturnType<typeof fakeSource>

type ContextState = "running" | "suspended" | "closed"

const initialState = (running: boolean): ContextState => (running ? "running" : "suspended")

const fakeContext = (running: boolean) => {
  const sources: FakeSource[] = []
  const gains: ReturnType<typeof fakeParam>[] = []
  const filterHz: ReturnType<typeof fakeParam>[] = []
  const startState = initialState(running)

  const context = {
    currentTime: 0,
    sampleRate: 48_000,
    state: startState,
    destination: fakeNode({}),
    sources,
    gains,
    filterHz,
    closes: 0,
    createGain: () => {
      const gain = fakeParam(1)

      gains.push(gain)

      return fakeNode({ gain })
    },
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
    close: () => {
      context.closes += 1
      context.state = "closed"

      return Promise.resolve()
    },
  }

  return context
}

type FakeContext = ReturnType<typeof fakeContext>

interface HarnessOptions {
  readonly running?: boolean
  readonly decodeAtOnce?: boolean
  readonly missing?: readonly SampleId[]
  readonly activated?: boolean
}

const harness = (options: HarnessOptions = {}) => {
  const contexts: FakeContext[] = []
  const fetches: SampleId[] = []
  const gestures = new EventTarget()
  const clock = { now: 0, resumes: 0 }
  const resumed = Deferred.makeUnsafe<boolean>()
  const decodes = Deferred.makeUnsafe<boolean>()

  const context = () => defined(contexts[0], "an audio context")

  const finishResume = () => {
    context().state = "running"
    Deferred.doneUnsafe(resumed, Effect.succeed(true))
  }

  const finishDecodes = () => {
    Deferred.doneUnsafe(decodes, Effect.succeed(true))
  }

  if (options.decodeAtOnce !== false) {
    finishDecodes()
  }

  const platform: AudioPlatform = {
    createContext: () => {
      const made = fakeContext(options.running ?? false)

      contexts.push(made)

      // SAFETY: the fake implements every AudioContext member the engine calls, and these tests exercise each one.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a structural fake stands in for the browser's AudioContext
      return made as never
    },
    resume: () => {
      clock.resumes += 1

      return Effect.asVoid(Deferred.await(resumed))
    },
    decode: () =>
      Effect.as(
        Deferred.await(decodes),
        // SAFETY: the fake buffer has the duration and length the engine reads from a decoded AudioBuffer.
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a structural fake stands in for a decoded AudioBuffer
        Option.some(fakeBuffer(4800, 48_000) as never)
      ),
    fetchSample: (sample) => {
      fetches.push(sample)

      return Effect.succeed(
        options.missing?.includes(sample) === true ? Option.none() : Option.some(new ArrayBuffer(16))
      )
    },
    gestures,
    hasBeenActive: () => options.activated ?? false,
    now: () => clock.now,
  }

  const audio = makeTableAudio(platform)

  const started = (kind?: "buffer" | "oscillator") =>
    context().sources.filter((source) => source.starts.length > 0 && (kind === undefined || source.kind === kind))

  const voices = () => started("buffer").filter((source) => (source.buffer?.length ?? 0) > 1)

  return { audio, contexts, context, fetches, gestures, clock, started, voices, finishResume, finishDecodes }
}

const press = (gestures: EventTarget, type = "pointerdown") => gestures.dispatchEvent(new Event(type))

describe("SoundEngine", () => {
  it.effect("is silent, on by default, and always succeeds on the server and in tests", () =>
    Effect.gen(function* silent() {
      const sound = yield* SoundEngine

      yield* sound.play([cue("win"), cue("card-play", 120)])
      yield* sound.hover
      yield* sound.setEnabled(false)
      assert.isTrue(yield* sound.loadEnabled)
    }).pipe(Effect.provide(SoundEngine.layerNoop))
  )

  it("remembers sound as on unless the player turned it off", () => {
    assert.isTrue(parseSoundPreference(null))
    assert.isTrue(parseSoundPreference("true"))
    assert.isTrue(parseSoundPreference("garbage"))
    assert.isFalse(parseSoundPreference("false"))
  })

  it("fetches each sample under the app's base path, versioned, and every sample once, card plays first", () => {
    assert.strictEqual(audioUrl("/forkdeck/", "card-play-0"), "/forkdeck/audio/card-play-0.ogg?v=forkdeck-foley-1")
    assert.strictEqual(audioUrl("/", "win"), "/audio/win.ogg?v=forkdeck-foley-1")
    assert.deepStrictEqual([...BankLoadOrder].toSorted(), [...SampleIds].toSorted())
    assert.deepStrictEqual(BankLoadOrder.slice(0, 3), ["card-play-0", "card-play-1", "card-play-2"])
    assert.strictEqual(BankLoadOrder.at(-1), "win")

    for (const name of SoundCues) {
      assert.isNotEmpty(CueSamples[name], name)
    }
  })

  it.live(
    "prefetches the whole bank's bytes on mount without creating an AudioContext, and drops cues before a gesture",
    () =>
      Effect.gen(function* prefetchesWithoutContext() {
        const { audio, contexts, fetches } = harness()

        yield* settleFor(5)
        assert.deepStrictEqual([...fetches].toSorted(), [...SampleIds].toSorted())
        assert.strictEqual(audio.inspect().fetched, SampleIds.length)
        assert.lengthOf(contexts, 0)
        audio.play([cue("card-play"), cue("hit-light", 100)])
        audio.hover()
        assert.lengthOf(contexts, 0, "no gesture yet: no context, and nothing waits to play later")
        assert.strictEqual(audio.inspect().waiting, 0)
        audio.dispose()
      })
  )

  it.live("creates, resumes and primes the context on the first capture-phase pointerdown or keydown, once", () =>
    Effect.gen(function* unlocksOnGesture() {
      const { audio, clock, contexts, context, gestures } = harness()

      yield* settleFor(5)
      press(gestures, "keydown")
      press(gestures, "pointerdown")
      assert.lengthOf(contexts, 1)
      assert.isAtLeast(clock.resumes, 1)

      const primer = context().sources.find((source) => source.buffer?.length === 1)

      assert.deepStrictEqual(defined(primer, "the output primer").starts, [0])
      assert.isTrue(context().filterHz.some((frequency) => frequency.value === MasterLowpassHz))
      yield* settleFor(5)
      assert.strictEqual(audio.inspect().decoded, SampleIds.length, "the prefetched bytes are decoded on unlock")
      audio.dispose()
    })
  )

  it.live(
    "holds the first click's cues until the context runs and the samples decode, then plays them on schedule",
    () =>
      Effect.gen(function* firstClickWarmup() {
        const { audio, clock, context, finishDecodes, finishResume, gestures, started, voices } = harness({
          decodeAtOnce: false,
        })

        yield* settleFor(5)
        press(gestures)
        audio.play([cue("card-play", 0), cue("hit-light", 100)])
        assert.strictEqual(audio.inspect().waiting, 2)
        assert.lengthOf(voices(), 0, "nothing plays into a suspended context or before its sample")
        assert.lengthOf(started("oscillator"), 0, "and no muffled fallback")

        clock.now = 30
        context().currentTime = 0.5
        finishResume()
        finishDecodes()
        yield* settleFor(20)

        const starts = voices()
          .map((source) => defined(source.starts[0], "a start time"))
          .toSorted((left, right) => left - right)

        assert.lengthOf(starts, 2)
        assert.lengthOf(started("oscillator"), 0)
        assert.closeTo(defined(starts[0], "the snap"), 0.5 + DeferredCueLeadSec, 1e-9)
        assert.closeTo(defined(starts[1], "the strike"), 0.5 + DeferredCueLeadSec + 0.07, 1e-9)
        assert.strictEqual(audio.inspect().waiting, 0)
        audio.dispose()
      })
  )

  it.live("plays a procedural fallback on the same schedule when a sample never arrives", () =>
    Effect.gen(function* fallsBack() {
      const { audio, context, gestures, started } = harness({ running: true, missing: ["hit-heavy"] })

      yield* settleFor(5)
      press(gestures)
      yield* settleFor(5)
      context().currentTime = 1
      audio.play([cue("hit-heavy", 100)])

      const fallback = started("oscillator")

      assert.isNotEmpty(fallback)

      for (const source of fallback) {
        assert.isAtLeast(defined(source.starts[0], "a start"), 1.1 - 1e-9)
      }

      audio.dispose()
    })
  )

  it.live("plays decoded samples at once when unlocked, jittered on foley and in tune on tonal cues", () =>
    Effect.gen(function* playsDecoded() {
      const { audio, gestures, voices } = harness({ running: true })

      yield* settleFor(5)
      press(gestures)
      yield* settleFor(5)
      audio.play([cue("card-play"), cue("win", 260)])

      const [card, win] = voices()

      assert.isAtMost(Math.abs(defined(card, "the card").playbackRate.value - 1), CueVoices["card-play"].jitter)
      assert.strictEqual(defined(win, "the win").playbackRate.value, 1)
      assert.deepStrictEqual(defined(win, "the win").starts, [0.26])
      audio.dispose()
    })
  )

  it.live("cancels waiting cues and chokes scheduled voices when muted, and stays silent until unmuted", () =>
    Effect.gen(function* muteCancels() {
      const { audio, context, finishDecodes, finishResume, gestures, voices } = harness({ decodeAtOnce: false })

      yield* settleFor(5)
      press(gestures)
      audio.play([cue("card-play"), cue("hit-heavy", 100), cue("win", 300)])
      assert.strictEqual(audio.inspect().waiting, 3)
      audio.setEnabled(false)
      assert.strictEqual(audio.inspect().waiting, 0)
      finishResume()
      finishDecodes()
      yield* settleFor(20)
      assert.lengthOf(voices(), 0, "a muted table never plays a cue it was waiting on")

      audio.play([cue("tick")])
      assert.lengthOf(voices(), 0)

      audio.setEnabled(true)
      audio.play([cue("card-play"), cue("win", 400)])

      const scheduled = voices()

      assert.lengthOf(scheduled, 2)
      context().currentTime = 0.05
      audio.setEnabled(false)

      for (const source of scheduled) {
        assert.isNotEmpty(source.stops, "a scheduled voice is stopped on mute")
      }

      assert.deepStrictEqual(defined(context().gains[0], "the master gain").events.at(-1), ["target", 0, 0.05])
      audio.dispose()
    })
  )

  it.live("brushes a card edge on hover only once unlocked and decoded, and not twice in a blink", () =>
    Effect.gen(function* hovers() {
      const { audio, context, contexts, gestures, voices } = harness({ running: true })

      yield* settleFor(5)
      audio.hover()
      assert.lengthOf(contexts, 0)
      press(gestures)
      yield* settleFor(5)
      audio.hover()
      audio.hover()
      assert.lengthOf(voices(), 1)
      context().currentTime = 0.2
      audio.hover()
      assert.lengthOf(voices(), 2)
      audio.dispose()
    })
  )

  it.live("caps each voice group, choking the oldest card snap on a fast run of plays", () =>
    Effect.gen(function* capsVoices() {
      const { audio, context, gestures, voices } = harness({ running: true })

      yield* settleFor(5)
      press(gestures)
      yield* settleFor(5)

      for (let play = 0; play < 5; play += 1) {
        context().currentTime = play * 0.02
        audio.play([cue("card-play")])
      }

      const snaps = voices()

      assert.lengthOf(snaps, 5)
      assert.strictEqual(GroupVoiceCap.card, 3)
      assert.isNotEmpty(defined(snaps[0], "the first snap").stops)
      assert.isNotEmpty(defined(snaps[1], "the second snap").stops)
      assert.isEmpty(defined(snaps[4], "the last snap").stops)
      assert.strictEqual(audio.inspect().active, 3)
      audio.dispose()
    })
  )

  it("plays card snaps round-robin without repeating a variant, and softens a rapid streak", () => {
    const plan = makeVoicePlanner(seededRandom(7))
    const plans = Array.from({ length: 120 }, (_, index) => plan(cue("card-play"), index * 1000))

    for (const [index, voicePlan] of plans.entries()) {
      assert.notStrictEqual(voicePlan.sample, plans[index + 1]?.sample)
      assert.isAtMost(Math.abs(voicePlan.rate - 1), CueVoices["card-play"].jitter + 1e-9)
    }

    assert.sameMembers([...new Set(plans.map((voicePlan) => voicePlan.sample))], [...CueSamples["card-play"]])

    for (const name of ["win", "buff", "block", "solver-done", "loss"] as const) {
      assert.strictEqual(CueVoices[name].jitter, 0, name)
      assert.strictEqual(plan(cue(name), 0).rate, 1, name)
    }

    for (const name of ["card-play", "card-draw", "hit-light", "deny", "tick", "card-hover"] as const) {
      assert.isAtLeast(CueVoices[name].jitter, 0.015, name)
      assert.isAtMost(CueVoices[name].jitter, 0.025, name)
    }

    const burst = makeVoicePlanner(seededRandom(9))
    const hits = [0, 70, 140, 210].map((delayMs) => burst(cue("hit-light", delayMs), 50_000))

    assert.isBelow(defined(hits[3], "the fourth hit").gain, defined(hits[0], "the first hit").gain)
  })

  it.live("closes its context and stops listening for gestures when disposed", () =>
    Effect.gen(function* disposes() {
      const { audio, context, contexts, gestures } = harness({ running: true })

      yield* settleFor(5)
      press(gestures)
      audio.dispose()
      press(gestures)
      audio.play([cue("card-play")])
      assert.lengthOf(contexts, 1)
      assert.strictEqual(context().closes, 1)
    })
  )
})
