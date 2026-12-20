import { once } from "node:events"

import { assert, describe, it } from "@effect/vitest"
import { Deferred, Effect, Layer } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"

import { UnlockListenerOptions } from "../src/components/audio-mount.ts"
import type { AudioPlatform, AudioSampleId } from "../src/render/audio-synth.ts"
import { AudioSampleIds, createAudioSynth, DeferredCueLeadSec } from "../src/render/audio-synth.ts"

interface StartRecord {
  readonly kind: "buffer" | "oscillator"
  readonly sample: string | null
  readonly when: number
  readonly offset: number
  readonly state: AudioContextState
  readonly currentTime: number
}

interface FakeAudioBuffer {
  readonly sample: string
  readonly duration: number
  readonly getChannelData: () => Float32Array
}

interface FakeParam {
  value: number
  readonly setValueAtTime: (value: number) => FakeParam
  readonly linearRampToValueAtTime: () => FakeParam
  readonly exponentialRampToValueAtTime: () => FakeParam
  readonly setTargetAtTime: () => FakeParam
}

interface FakeNode {
  type: string
  readonly gain: FakeParam
  readonly frequency: FakeParam
  readonly Q: FakeParam
  readonly pan: FakeParam
  readonly threshold: FakeParam
  readonly knee: FakeParam
  readonly ratio: FakeParam
  readonly attack: FakeParam
  readonly release: FakeParam
  readonly connect: (target: FakeNode) => FakeNode
}

interface FakeSource extends FakeNode {
  buffer: FakeAudioBuffer | null
  loop: boolean
  stopped: boolean
  readonly playbackRate: FakeParam
  readonly start: (when?: number, offset?: number) => void
  readonly stop: () => void
}

interface FakeClock {
  state: AudioContextState
  currentTime: number
}

interface FakeContextControl {
  readonly state: () => AudioContextState
  readonly resumeCalls: () => number
  readonly finishResume: (currentTime: number) => void
}

interface AudioHarness {
  readonly platform: (http: Layer.Layer<HttpClient.HttpClient>) => AudioPlatform
  readonly contexts: readonly FakeContextControl[]
  readonly starts: readonly StartRecord[]
  readonly sampleStarts: () => readonly StartRecord[]
  readonly releaseDecode: (sample: AudioSampleId) => void
  readonly releaseAllDecodes: () => void
  readonly awaitSampleStart: (sample: AudioSampleId) => Effect.Effect<StartRecord>
}

const makeFakeBuffer = (sample: string, length: number): FakeAudioBuffer => {
  const channel = new Float32Array(length)

  return { sample, duration: 0.25, getChannelData: () => channel }
}

const makeParam = (): FakeParam => {
  const param: FakeParam = {
    value: 0,
    setValueAtTime: (value) => {
      param.value = value

      return param
    },
    linearRampToValueAtTime: () => param,
    exponentialRampToValueAtTime: () => param,
    setTargetAtTime: () => param,
  }

  return param
}

const makeNode = (): FakeNode => ({
  type: "",
  gain: makeParam(),
  frequency: makeParam(),
  Q: makeParam(),
  pan: makeParam(),
  threshold: makeParam(),
  knee: makeParam(),
  ratio: makeParam(),
  attack: makeParam(),
  release: makeParam(),
  connect: (target) => target,
})

const makeSource = (onStart: (source: FakeSource, when: number, offset: number) => void): FakeSource => {
  const source: FakeSource = {
    ...makeNode(),
    buffer: null,
    loop: false,
    stopped: false,
    playbackRate: makeParam(),
    start: (when = 0, offset = 0) => {
      onStart(source, when, offset)
    },
    stop: () => {
      source.stopped = true
    },
  }

  return source
}

const sampleFromUrl = (url: URL): string => url.pathname.slice(url.pathname.lastIndexOf("/") + 1).replace(".ogg", "")

const sampleResponse = (request: Parameters<typeof HttpClientResponse.fromWeb>[0], url: URL) =>
  HttpClientResponse.fromWeb(request, new Response(new TextEncoder().encode(sampleFromUrl(url)), { status: 200 }))

const echoNetwork = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request, url) => Effect.succeed(sampleResponse(request, url)))
)

const makeAudioHarness = (): AudioHarness => {
  const contexts: FakeContextControl[] = []
  const starts: StartRecord[] = []
  const startListeners = new Set<(entry: StartRecord) => void>()
  const decodeSignals = new EventTarget()
  const released = new Set<string>()

  const record = (entry: StartRecord): void => {
    starts.push(entry)

    for (const listener of startListeners) {
      listener(entry)
    }
  }

  const releaseDecode = (sample: AudioSampleId): void => {
    released.add(sample)
    decodeSignals.dispatchEvent(new Event(sample))
  }

  const makeContext = () => {
    let resumeCalls = 0
    const resumeSignal = new EventTarget()
    const live: FakeClock = { state: "suspended", currentTime: 0 }

    const ctx = {
      get state(): AudioContextState {
        return live.state
      },
      get currentTime(): number {
        return live.currentTime
      },
      sampleRate: 48_000,
      destination: makeNode(),
      resume: () => {
        resumeCalls += 1

        return live.state === "running" ? Promise.resolve([]) : once(resumeSignal, "running")
      },
      close: () => {
        live.state = "closed"

        return Promise.resolve()
      },
      decodeAudioData: (data: ArrayBuffer) => {
        const sample = new TextDecoder().decode(data)
        const buffer = makeFakeBuffer(sample, 16)

        return released.has(sample) ? Promise.resolve(buffer) : once(decodeSignals, sample).then(() => buffer)
      },
      createBuffer: (_channels: number, length: number) => makeFakeBuffer("generated", length),
      createGain: makeNode,
      createBiquadFilter: makeNode,
      createDynamicsCompressor: makeNode,
      createStereoPanner: makeNode,
      createBufferSource: () =>
        makeSource((source, when, offset) => {
          record({
            kind: "buffer",
            sample: source.buffer?.sample ?? null,
            when,
            offset,
            state: live.state,
            currentTime: live.currentTime,
          })
        }),
      createOscillator: () =>
        makeSource((_source, when) => {
          record({
            kind: "oscillator",
            sample: null,
            when,
            offset: 0,
            state: live.state,
            currentTime: live.currentTime,
          })
        }),
    }

    contexts.push({
      state: () => live.state,
      resumeCalls: () => resumeCalls,
      finishResume: (currentTime) => {
        if (live.state !== "closed") {
          live.state = "running"
        }

        live.currentTime = currentTime
        resumeSignal.dispatchEvent(new Event("running"))
      },
    })

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- SAFETY: the fake implements every AudioContext member createAudioSynth reads or calls.
    return ctx as unknown as AudioContext
  }

  return {
    platform: (http) => ({ createContext: makeContext, http, baseUrl: "https://gallery.test/audio/" }),
    contexts,
    starts,
    sampleStarts: () => starts.filter((entry) => entry.kind === "oscillator" || entry.sample !== "generated"),
    releaseDecode,
    releaseAllDecodes: () => {
      for (const id of AudioSampleIds) {
        releaseDecode(id)
      }
    },
    awaitSampleStart: (sample) =>
      Effect.callback<StartRecord>((resume) => {
        const existing = starts.find((entry) => entry.sample === sample)

        if (existing !== undefined) {
          resume(Effect.succeed(existing))

          return Effect.void
        }

        const listener = (entry: StartRecord): void => {
          if (entry.sample === sample) {
            startListeners.delete(listener)
            queueMicrotask(() => {
              resume(Effect.succeed(entry))
            })
          }
        }

        startListeners.add(listener)

        return Effect.sync(() => {
          startListeners.delete(listener)
        })
      }),
  }
}

const makeGatedNetwork = Effect.fn("AudioWarmupTest.makeGatedNetwork")(function* makeGatedNetwork(saturateAt: number) {
  const saturated = yield* Deferred.make<number>()
  const open = yield* Deferred.make<boolean>()
  const served = yield* Deferred.make<number>()
  const requested: string[] = []
  let inFlight = 0
  let maxInFlight = 0
  let servedCount = 0

  const client = HttpClient.make((request, url) =>
    Effect.gen(function* serveSample() {
      requested.push(url.pathname)
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)

      if (inFlight >= saturateAt) {
        yield* Deferred.succeed(saturated, inFlight)
      }

      yield* Deferred.await(open)
      inFlight -= 1
      servedCount += 1

      if (servedCount === AudioSampleIds.length) {
        yield* Deferred.succeed(served, servedCount)
      }

      return sampleResponse(request, url)
    })
  )

  return {
    layer: Layer.succeed(HttpClient.HttpClient, client),
    requested: (): readonly string[] => requested,
    maxInFlight: (): number => maxInFlight,
    saturated,
    open,
    served,
  }
})

const prefetchedSynth = Effect.fn("AudioWarmupTest.prefetchedSynth")(function* prefetchedSynth(harness: AudioHarness) {
  const network = yield* makeGatedNetwork(AudioSampleIds.length)
  yield* Deferred.succeed(network.open, true)
  const synth = createAudioSynth(true, harness.platform(network.layer))
  yield* Deferred.await(network.served)

  return synth
})

describe("gallery audio first-sound warmup", () => {
  it.effect("prefetches every raw sample six at a time before any AudioContext exists", () =>
    Effect.gen(function* prefetchBeforeUnlock() {
      const harness = makeAudioHarness()
      const network = yield* makeGatedNetwork(6)
      const synth = createAudioSynth(true, harness.platform(network.layer))

      const peak = yield* Deferred.await(network.saturated)
      assert.strictEqual(peak, 6)
      assert.strictEqual(harness.contexts.length, 0)

      yield* Deferred.succeed(network.open, true)
      yield* Deferred.await(network.served)
      assert.strictEqual(network.maxInFlight(), 6)
      assert.deepStrictEqual(
        [...network.requested()].toSorted(),
        AudioSampleIds.map((id) => `/audio/${id}.ogg`).toSorted()
      )
      assert.strictEqual(harness.contexts.length, 0)
      assert.deepStrictEqual(harness.starts, [])

      synth.dispose()
    })
  )

  it.effect("holds the first cue until resume and decode settle, then plays the real sample with a clean lead", () =>
    Effect.gen(function* firstCueWaitsForResume() {
      const harness = makeAudioHarness()
      const synth = yield* prefetchedSynth(harness)

      synth.unlock()
      synth.playJackUnplug()

      const [ctx] = harness.contexts
      assert.strictEqual(harness.contexts.length, 1)
      assert.strictEqual(ctx?.state(), "suspended")
      assert.isAtLeast(ctx?.resumeCalls() ?? 0, 1)
      assert.deepStrictEqual(harness.sampleStarts(), [])

      harness.releaseAllDecodes()
      assert.deepStrictEqual(harness.sampleStarts(), [])

      ctx?.finishResume(0.05)
      const onset = yield* harness.awaitSampleStart("jack-unplug")

      assert.strictEqual(onset.kind, "buffer")
      assert.strictEqual(onset.state, "running")
      assert.strictEqual(onset.offset, 0)
      assert.closeTo(onset.when, onset.currentTime + DeferredCueLeadSec, 1e-9)
      assert.deepStrictEqual(
        harness.sampleStarts().map((entry) => entry.sample),
        ["jack-unplug"]
      )

      synth.dispose()
    })
  )

  it.effect("plays later cues synchronously once the context runs and the sample is decoded", () =>
    Effect.gen(function* laterCuesAreImmediate() {
      const harness = makeAudioHarness()
      const synth = yield* prefetchedSynth(harness)

      synth.unlock()
      synth.playJackPlug()
      harness.releaseAllDecodes()
      harness.contexts[0]?.finishResume(0.2)
      const first = yield* harness.awaitSampleStart("jack-plug")

      assert.closeTo(first.when, 0.2 + DeferredCueLeadSec, 1e-9)

      synth.playJackPlug()
      const replays = harness.sampleStarts().filter((entry) => entry.sample === "jack-plug")

      assert.strictEqual(replays.length, 2)
      assert.strictEqual(replays[1]?.when, 0.2)
      assert.strictEqual(replays[1]?.state, "running")
      assert.isUndefined(harness.starts.find((entry) => entry.kind === "oscillator"))

      synth.dispose()
    })
  )

  it.effect("plays sticker sounds without sample decodes, suppresses overlapping triggers and respects mute", () =>
    Effect.gen(function* stickerCues() {
      const harness = makeAudioHarness()
      const synth = yield* prefetchedSynth(harness)
      synth.unlock()
      const [ctx] = harness.contexts
      ctx?.finishResume(0.1)
      const count = harness.starts.length
      synth.playSticker("peel")
      synth.playSticker("peel")
      synth.playSticker("stick")
      assert.strictEqual(harness.starts.length, count + 1)
      ctx?.finishResume(0.6)
      synth.playSticker("stick")
      assert.strictEqual(harness.starts.length, count + 2)
      synth.setEnabled(false)
      ctx?.finishResume(1)
      synth.playSticker("peel")
      assert.strictEqual(harness.starts.length, count + 2)
      synth.dispose()
    })
  )

  it.effect("muting before resume cancels the queued first cue", () =>
    Effect.gen(function* muteCancelsQueuedCue() {
      const harness = makeAudioHarness()
      const synth = yield* prefetchedSynth(harness)

      synth.unlock()
      synth.playJackPlug()
      synth.setEnabled(false)
      harness.releaseDecode("jack-plug")
      harness.contexts[0]?.finishResume(0.1)

      synth.setEnabled(true)
      synth.playProgramSwitch()
      harness.releaseDecode("program-switch")
      yield* harness.awaitSampleStart("program-switch")

      assert.deepStrictEqual(
        harness.sampleStarts().map((entry) => entry.sample),
        ["program-switch"]
      )

      synth.dispose()
    })
  )

  it.effect("disposing before resume cancels the queued first cue", () =>
    Effect.gen(function* disposeCancelsQueuedCue() {
      const harness = makeAudioHarness()
      const disposed = yield* prefetchedSynth(harness)

      disposed.unlock()
      disposed.playJackPlug()
      disposed.dispose()
      harness.releaseDecode("jack-plug")
      harness.contexts[0]?.finishResume(0.1)

      const witness = createAudioSynth(true, harness.platform(echoNetwork))
      witness.unlock()
      witness.playToggle(true)
      harness.releaseDecode("toggle-on")
      harness.contexts[1]?.finishResume(0.1)
      yield* harness.awaitSampleStart("toggle-on")

      assert.strictEqual(harness.contexts[0]?.state(), "closed")
      assert.deepStrictEqual(
        harness.sampleStarts().map((entry) => entry.sample),
        ["toggle-on"]
      )

      witness.dispose()
    })
  )

  it("registers the unlock listeners in the capture phase so unlock precedes target handlers", () => {
    assert.deepStrictEqual(UnlockListenerOptions, { capture: true, passive: true })
  })
})
