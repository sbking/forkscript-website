import { Data, Deferred, Effect, Fiber, Option } from "effect"
import type { Layer } from "effect"
import { FetchHttpClient, HttpClient } from "effect/http"

import type { AudioCue } from "../app-message.ts"
import { NotePeelDurationMs } from "../app-message.ts"
import { renderSticker, seededRandom, stickerSamples, StickerSampleRate } from "./sticker-foley.ts"
import type { StickerSound } from "./sticker-foley.ts"

export interface AudioSynth {
  readonly unlock: () => void
  readonly setEnabled: (enabled: boolean) => void
  readonly play: (cue: AudioCue) => void
  readonly playJackUnplug: () => void
  readonly playJackPlug: () => void
  readonly playKnobTick: (normalizedValue: number) => void
  readonly playToggle: (on: boolean) => void
  readonly playProgramSwitch: () => void
  readonly playCrtSwitch: () => void
  readonly playCartridgeLift: (index: number) => void
  readonly playCartridgeLaunch: () => void
  readonly playCartridgeRelease: (index: number) => void
  readonly playCartridgeSlot: () => void
  readonly playCartridgeSeat: () => void
  readonly playCrtPowerOn: () => void
  readonly playCartridgeEject: () => void
  readonly playCartridgeRest: (index: number) => void
  readonly playSticker: (sound: StickerSound) => void
  readonly playPaperPeel: () => void
  readonly playPaperHoverRustle: () => void
  readonly playPaperTap: () => void
  readonly playBranchCascade: (okCount: number, clippedCount: number, peakNormalized: number) => void
  readonly playMonteCarlo: (samples: number, clippedCount: number) => void
  readonly playSingleRun: (clipped: boolean) => void
  readonly playClipSpark: () => void
  readonly playSelectBranch: (index: number) => void
  readonly dispose: () => void
}

export const AudioSampleIds = [
  "jack-unplug",
  "jack-plug",
  "knob-tick-0",
  "knob-tick-1",
  "knob-tick-2",
  "knob-tick-3",
  "toggle-on",
  "toggle-off",
  "program-switch",
  "crt-switch",
  "trace-tick",
  "cartridge-lift",
  "cartridge-launch",
  "paper-peel",
] as const

export type AudioSampleId = (typeof AudioSampleIds)[number]

export const AudioSampleFiles: readonly string[] = AudioSampleIds.map((id) => `${id}.ogg`)

const KnobTickIds: readonly AudioSampleId[] = ["knob-tick-0", "knob-tick-1", "knob-tick-2", "knob-tick-3"]

const MasterActiveGain = 0.52

const MasterLowpassHz = 16_000

const KnobMinGapSec = 0.034

const KnobRapidSpinWindowSec = 0.13

const CrtSwitchMinGapSec = 0.095

const CartridgeLiftMinGapSec = 0.085

const CartridgeLaunchMinGapSec = 0.16

const PaperPeelMinGapSec = 0.09

const PaperHoverMinGapSec = 0.42

const FoleyMinGapSec = 0.06

export const CartridgeSeatTransientSec = 0.147

export const CartridgeSeatLeadSec = 0.004

export const CartridgeSeatReboundSec = 0.078

const PaperPeelSec = Math.max(0.6, NotePeelDurationMs / 1000)

export interface PaperPeelGrain {
  readonly atSec: number
  readonly hz: number
  readonly q: number
  readonly gain: number
  readonly decaySec: number
}

export interface PaperPeelFoley {
  readonly rate: number
  readonly pan: number
  readonly catchSec: number
  readonly glideStartSec: number
  readonly glideEndSec: number
  readonly releaseSec: number
  readonly whooshEndSec: number
  readonly glideHz: readonly [number, number]
  readonly grains: readonly PaperPeelGrain[]
}

export const planPaperPeelFoley = (seed: number): PaperPeelFoley => {
  const random = seededRandom(5_336_593 + seed * 2_654_435_761)
  const catchSec = 0.045 * (PaperPeelSec / 0.42)
  const glideEndSec = 0.29 * (PaperPeelSec / 0.42)
  const releaseSec = glideEndSec - 0.012
  const count = 34 + Math.floor(random() * 10)
  const grains: PaperPeelGrain[] = []

  for (let k = 0; k < count; k += 1) {
    const base = ((k + 0.5) / count) ** 0.72
    const jitter = (random() - 0.5) * 0.55 * (1 / count)
    const progress = Math.max(0, Math.min(1, base + jitter))
    grains.push({
      atSec: catchSec + (glideEndSec - catchSec) * progress,
      hz: 1800 + 3700 * random() ** 0.8,
      q: 3.5 + random() * 5,
      gain: (0.16 + 0.26 * random()) * (0.65 + 0.35 * progress),
      decaySec: 0.0025 + 0.005 * random(),
    })
  }

  return {
    rate: 0.94 + random() * 0.13,
    pan: 0.06 + random() * 0.12,
    catchSec,
    glideStartSec: catchSec * 0.8,
    glideEndSec,
    releaseSec,
    whooshEndSec: Math.max(releaseSec + 0.09, PaperPeelSec * 0.9),
    glideHz: [1850 + random() * 300, 4100 + random() * 900],
    grains,
  }
}

const SelectBranchMinGapSec = 0.055

const BankPrefetchConcurrency = 6

const FirstCueReadyDeadline = "180 millis"

const FirstCueResumeGrace = "320 millis"

export const DeferredCueLeadSec = 0.012

class AudioLoadError extends Data.TaggedError("AudioLoadError")<{
  readonly sample: AudioSampleId
  readonly reason: "missing" | "status" | "decode"
}> {}

export interface AudioPlatform {
  readonly createContext: (() => AudioContext) | null
  readonly http: Layer.Layer<HttpClient.HttpClient> | null
  readonly baseUrl: string
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0))

const resolveAudioBaseUrl = (): string => {
  const rawBase = import.meta.env.BASE_URL
  const normalized = rawBase.endsWith("/") ? rawBase : `${rawBase}/`

  return `${normalized}audio/`
}

const createSoftNoiseBuffer = (ctx: AudioContext): AudioBuffer | null => {
  const length = Math.max(1, Math.floor(ctx.sampleRate * 0.25))
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
  const channel = buffer.getChannelData(0)
  let seed = 1_234_567
  let b0 = 0
  let b1 = 0
  let b2 = 0

  for (let i = 0; i < length; i += 1) {
    seed = (seed * 1_664_525 + 1_013_904_223) % 4_294_967_296
    const white = (seed / 4_294_967_296) * 2 - 1
    b0 = 0.994 * b0 + white * 0.038
    b1 = 0.972 * b1 + white * 0.055
    b2 = 0.92 * b2 + white * 0.072
    channel[i] = (b0 + b1 + b2 + white * 0.14) * 0.55
  }

  return buffer
}

const AudioBankCacheBuster = "v4"

export const browserAudioPlatform = (): AudioPlatform => ({
  createContext: "AudioContext" in globalThis ? () => new AudioContext() : null,
  http: "AudioContext" in globalThis && "window" in globalThis && "fetch" in globalThis ? FetchHttpClient.layer : null,
  baseUrl: "window" in globalThis ? resolveAudioBaseUrl() : "/audio/",
})

const fetchSampleBytesEffect = Effect.fn("AudioSynth.fetchSampleBytes")(function* fetchSampleBytes(
  baseUrl: string,
  id: AudioSampleId
) {
  const client = yield* HttpClient.HttpClient
  const response = yield* client.get(`${baseUrl}${id}.ogg?v=${AudioBankCacheBuster}`)

  if (response.status < 200 || response.status >= 300) {
    return yield* new AudioLoadError({ sample: id, reason: "status" })
  }

  return yield* response.arrayBuffer
})

const prefetchBankEffect = Effect.fn("AudioSynth.prefetchBank")(function* prefetchBank(
  baseUrl: string,
  rawBytes: Map<AudioSampleId, ArrayBuffer>,
  fetched: ReadonlyMap<AudioSampleId, Deferred.Deferred<boolean>>
) {
  yield* Effect.forEach(
    AudioSampleIds,
    (id) =>
      fetchSampleBytesEffect(baseUrl, id).pipe(
        Effect.option,
        Effect.flatMap((raw) =>
          Effect.sync(() => {
            if (Option.isSome(raw)) {
              rawBytes.set(id, raw.value)
            }

            return Option.isSome(raw)
          })
        ),
        Effect.flatMap((ok) => {
          const signal = fetched.get(id)

          return signal === undefined ? Effect.void : Deferred.succeed(signal, ok)
        })
      ),
    { concurrency: BankPrefetchConcurrency, discard: true }
  )
})

const decodeSampleEffect = Effect.fn("AudioSynth.decodeSample")(function* decodeSample(
  ctx: AudioContext,
  id: AudioSampleId,
  rawBytes: ReadonlyMap<AudioSampleId, ArrayBuffer>,
  fetched: Deferred.Deferred<boolean>
) {
  const ok = yield* Deferred.await(fetched)
  const raw = rawBytes.get(id)

  if (!ok || raw === undefined) {
    return yield* new AudioLoadError({ sample: id, reason: "missing" })
  }

  return yield* Effect.tryPromise({
    try: () => ctx.decodeAudioData(raw.slice(0, raw.byteLength)),
    catch: () => new AudioLoadError({ sample: id, reason: "decode" }),
  })
})

const awaitRunningEffect = (ctx: AudioContext): Effect.Effect<void> =>
  Effect.suspend(() => (ctx.state === "running" ? Effect.void : Effect.ignore(Effect.tryPromise(() => ctx.resume()))))

interface PlayBufferOptions {
  readonly gain: number
  readonly rate: number
  readonly delaySec: number
  readonly pan: number
  readonly offsetSec?: number
  readonly durationSec?: number
}

interface NoiseSweepOptions {
  readonly white: boolean
  readonly type: BiquadFilterType
  readonly startSec: number
  readonly endSec: number
  readonly fromHz: number
  readonly toHz: number
  readonly q: number
  readonly peakGain: number
  readonly attackSec: number
  readonly pan: number
}

const createWhiteNoiseBuffer = (ctx: AudioContext): AudioBuffer | null => {
  const length = Math.max(1, Math.floor(ctx.sampleRate * 0.5))
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
  const channel = buffer.getChannelData(0)
  let seed = 98_765_431

  for (let i = 0; i < length; i += 1) {
    seed = (seed * 1_664_525 + 1_013_904_223) % 4_294_967_296
    channel[i] = (seed / 4_294_967_296) * 2 - 1
  }

  return buffer
}

const track = (fibers: Set<Fiber.Fiber<void>>, program: Effect.Effect<void>): void => {
  const fiber = Effect.runFork(program)
  fibers.add(fiber)
  fiber.addObserver(() => {
    fibers.delete(fiber)
  })
}

const interruptAll = (fibers: Set<Fiber.Fiber<void>>): void => {
  if (fibers.size === 0) {
    return
  }

  const snapshot = [...fibers]
  fibers.clear()
  Effect.runFork(Fiber.interruptAll(snapshot))
}

const primeOutput = (ctx: AudioContext): void => {
  const silence = ctx.createBuffer(1, 1, ctx.sampleRate)
  const src = ctx.createBufferSource()
  src.buffer = silence
  src.connect(ctx.destination)
  src.start(0)
}

const indexPan = (index: number): number => -0.22 + (Math.max(0, Math.min(9, Math.floor(index))) / 9) * 0.44

export const createAudioSynth = (
  initialEnabled = true,
  platform: AudioPlatform = browserAudioPlatform()
): AudioSynth => {
  let enabled = initialEnabled
  let disposed = false
  let context: AudioContext | null = null
  let masterGain: GainNode | null = null
  let noiseBuffer: AudioBuffer | null = null
  let prefetchStarted = false
  let decodeStarted = false
  let cueLeadSec = 0
  let knobRoundRobin = 0
  let lastKnobAt = -1
  let lastCrtSwitchAt = -1
  let lastLiftAt = -1
  let lastLaunchAt = -1
  let lastPaperPeelAt = -1
  let lastPaperHoverAt = -1
  let paperPeelCount = 0
  let stickerCount = 0
  let stickerReadyAt = 0
  let whiteBuffer: AudioBuffer | null = null
  const lastFoleyAt = new Map<string, number>()
  let lastSelectAt = -1
  const buffers = new Map<AudioSampleId, AudioBuffer>()
  const rawBytes = new Map<AudioSampleId, ArrayBuffer>()
  const unavailable = new Set<AudioSampleId>()

  const fetched = new Map<AudioSampleId, Deferred.Deferred<boolean>>(
    AudioSampleIds.map((id) => [id, Deferred.makeUnsafe<boolean>()])
  )

  const decoded = new Map<AudioSampleId, Deferred.Deferred<boolean>>(
    AudioSampleIds.map((id) => [id, Deferred.makeUnsafe<boolean>()])
  )

  const backgroundFibers = new Set<Fiber.Fiber<void>>()
  const pendingCues = new Set<Fiber.Fiber<void>>()

  const cueTime = (ctx: AudioContext): number => ctx.currentTime + cueLeadSec

  const getNoiseBuffer = (ctx: AudioContext): AudioBuffer | null => {
    noiseBuffer ??= createSoftNoiseBuffer(ctx)

    return noiseBuffer
  }

  const getWhiteBuffer = (ctx: AudioContext): AudioBuffer | null => {
    whiteBuffer ??= createWhiteNoiseBuffer(ctx)

    return whiteBuffer
  }

  const startPrefetch = (): void => {
    if (prefetchStarted || disposed) {
      return
    }

    prefetchStarted = true

    if (platform.http === null) {
      for (const signal of fetched.values()) {
        Deferred.doneUnsafe(signal, Effect.succeed(false))
      }

      return
    }

    track(backgroundFibers, prefetchBankEffect(platform.baseUrl, rawBytes, fetched).pipe(Effect.provide(platform.http)))
  }

  const startDecodes = (ctx: AudioContext): void => {
    if (decodeStarted || disposed) {
      return
    }

    decodeStarted = true

    for (const id of AudioSampleIds) {
      const fetchedSignal = fetched.get(id)
      const decodedSignal = decoded.get(id)

      if (fetchedSignal === undefined || decodedSignal === undefined) {
        continue
      }

      track(
        backgroundFibers,
        decodeSampleEffect(ctx, id, rawBytes, fetchedSignal).pipe(
          Effect.option,
          Effect.flatMap((buffer) =>
            Effect.sync(() => {
              if (Option.isSome(buffer)) {
                buffers.set(id, buffer.value)
              } else {
                unavailable.add(id)
              }

              return Option.isSome(buffer)
            })
          ),
          Effect.flatMap((ok) => Deferred.succeed(decodedSignal, ok)),
          Effect.asVoid
        )
      )
    }
  }

  const ensureContext = (): AudioContext | null => {
    if (disposed) {
      return null
    }

    if (context !== null) {
      if (context.state !== "running") {
        void context.resume()
      }

      return context
    }

    if (platform.createContext === null) {
      return null
    }

    const ctx = platform.createContext()
    const gain = ctx.createGain()
    gain.gain.value = enabled ? MasterActiveGain : 0

    const masterFilter = ctx.createBiquadFilter()
    masterFilter.type = "lowpass"
    masterFilter.frequency.value = MasterLowpassHz
    masterFilter.Q.value = 0.5

    const compressor = ctx.createDynamicsCompressor()
    compressor.threshold.value = -16
    compressor.knee.value = 24
    compressor.ratio.value = 2.4
    compressor.attack.value = 0.004
    compressor.release.value = 0.16

    gain.connect(masterFilter)
    masterFilter.connect(compressor)
    compressor.connect(ctx.destination)

    context = ctx
    masterGain = gain

    if (ctx.state !== "running") {
      void ctx.resume()
    }

    primeOutput(ctx)
    startPrefetch()
    startDecodes(ctx)

    return ctx
  }

  const isSampleSettled = (id: AudioSampleId | null): boolean => id === null || buffers.has(id) || unavailable.has(id)

  const renderDeferredCue = (ctx: AudioContext, render: (ctx: AudioContext) => void): void => {
    if (!enabled || disposed || context !== ctx || ctx.state !== "running") {
      return
    }

    cueLeadSec = DeferredCueLeadSec

    try {
      render(ctx)
    } finally {
      cueLeadSec = 0
    }
  }

  const deferredCueEffect = Effect.fn("AudioSynth.deferredCue")(function* deferredCue(
    ctx: AudioContext,
    id: AudioSampleId | null,
    render: (ctx: AudioContext) => void
  ) {
    const decodedSignal = id === null ? undefined : decoded.get(id)
    const sampleReady = decodedSignal === undefined ? Effect.void : Effect.asVoid(Deferred.await(decodedSignal))

    yield* Effect.all([awaitRunningEffect(ctx), sampleReady], { concurrency: "unbounded", discard: true }).pipe(
      Effect.timeoutOption(FirstCueReadyDeadline)
    )
    yield* awaitRunningEffect(ctx).pipe(Effect.timeoutOption(FirstCueResumeGrace))
    yield* Effect.sync(() => {
      renderDeferredCue(ctx, render)
    })
  })

  const scheduleCue = (id: AudioSampleId | null, render: (ctx: AudioContext) => void): void => {
    const ctx = activeContext()

    if (ctx === null) {
      return
    }

    if (ctx.state === "running" && isSampleSettled(id)) {
      render(ctx)

      return
    }

    track(pendingCues, deferredCueEffect(ctx, id, render))
  }

  const connectWithPan = (ctx: AudioContext, node: AudioNode, pan: number): void => {
    if (masterGain === null) {
      return
    }

    const clampedPan = Math.min(0.5, Math.max(-0.5, pan))

    if (Math.abs(clampedPan) > 0.01 && ctx.createStereoPanner !== undefined) {
      const panner = ctx.createStereoPanner()
      panner.pan.value = clampedPan
      node.connect(panner)
      panner.connect(masterGain)

      return
    }

    node.connect(masterGain)
  }

  const playBuffer = (ctx: AudioContext, id: AudioSampleId, options: PlayBufferOptions): boolean => {
    const buffer = buffers.get(id)

    if (buffer === undefined || masterGain === null) {
      return false
    }

    const src = ctx.createBufferSource()
    src.buffer = buffer

    if (options.rate !== 1) {
      src.playbackRate.value = options.rate
    }

    const gain = ctx.createGain()
    const start = cueTime(ctx) + Math.max(0, options.delaySec)
    const offset = Math.max(0, options.offsetSec ?? 0)

    if (offset > 0) {
      gain.gain.setValueAtTime(0, start)
      gain.gain.linearRampToValueAtTime(options.gain, start + 0.002)
    } else {
      gain.gain.value = options.gain
    }

    src.connect(gain)
    connectWithPan(ctx, gain, options.pan)

    if (options.durationSec === undefined) {
      src.start(start, offset)
    } else {
      const end = start + options.durationSec
      gain.gain.setValueAtTime(options.gain, Math.max(start + 0.002, end - 0.012))
      gain.gain.linearRampToValueAtTime(0, end)
      src.start(start, offset, options.durationSec + 0.005)
    }

    return true
  }

  const playNoiseSweep = (ctx: AudioContext, options: NoiseSweepOptions): void => {
    const buffer = options.white ? getWhiteBuffer(ctx) : getNoiseBuffer(ctx)

    if (buffer === null || options.endSec <= options.startSec) {
      return
    }

    const start = cueTime(ctx) + Math.max(0, options.startSec)
    const end = cueTime(ctx) + options.endSec
    const src = ctx.createBufferSource()
    src.buffer = buffer
    src.loop = true

    const filter = ctx.createBiquadFilter()
    filter.type = options.type
    filter.Q.value = options.q
    filter.frequency.setValueAtTime(options.fromHz, start)
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, options.toHz), end)

    const env = ctx.createGain()
    env.gain.setValueAtTime(0.0001, start)
    env.gain.linearRampToValueAtTime(options.peakGain, start + Math.max(0.001, options.attackSec))
    env.gain.exponentialRampToValueAtTime(0.0001, end)

    src.connect(filter)
    filter.connect(env)
    connectWithPan(ctx, env, options.pan)
    src.start(start, (options.startSec * 7.31) % (buffer.duration * 0.8))
    src.stop(end + 0.02)
  }

  const playGrain = (ctx: AudioContext, grain: PaperPeelGrain, pan: number): void => {
    const buffer = getWhiteBuffer(ctx)

    if (buffer === null) {
      return
    }

    const start = cueTime(ctx) + grain.atSec
    const src = ctx.createBufferSource()
    src.buffer = buffer

    const filter = ctx.createBiquadFilter()
    filter.type = "bandpass"
    filter.frequency.value = grain.hz
    filter.Q.value = grain.q

    const env = ctx.createGain()
    env.gain.setValueAtTime(0.0001, start)
    env.gain.linearRampToValueAtTime(grain.gain, start + 0.0006)
    env.gain.exponentialRampToValueAtTime(0.0001, start + grain.decaySec)

    src.connect(filter)
    filter.connect(env)
    connectWithPan(ctx, env, pan)
    src.start(start, (grain.hz * 0.000071) % 0.45)
    src.stop(start + grain.decaySec + 0.01)
  }

  const playSoftFoleyClickFallback = (
    ctx: AudioContext,
    centerHz: number,
    q: number,
    durationSec: number,
    peakGain: number,
    delaySec: number,
    pan: number
  ): void => {
    const buffer = getNoiseBuffer(ctx)

    if (buffer === null) {
      return
    }

    const start = cueTime(ctx) + Math.max(0, delaySec)
    const src = ctx.createBufferSource()
    src.buffer = buffer

    const filter = ctx.createBiquadFilter()
    filter.type = "bandpass"
    filter.frequency.setValueAtTime(Math.min(3400, centerHz), start)
    filter.Q.value = q

    const env = ctx.createGain()
    env.gain.setValueAtTime(0.0001, start)
    env.gain.linearRampToValueAtTime(peakGain, start + 0.0015)
    env.gain.exponentialRampToValueAtTime(0.0001, start + durationSec)

    src.connect(filter)
    filter.connect(env)
    connectWithPan(ctx, env, pan)

    src.start(start)
    src.stop(start + durationSec + 0.015)
  }

  const playSoftBodyThumpFallback = (
    ctx: AudioContext,
    startHz: number,
    endHz: number,
    durationSec: number,
    peakGain: number,
    delaySec: number,
    pan: number
  ): void => {
    const start = cueTime(ctx) + Math.max(0, delaySec)
    const osc = ctx.createOscillator()
    const filter = ctx.createBiquadFilter()
    const env = ctx.createGain()

    osc.type = "sine"
    osc.frequency.setValueAtTime(startHz, start)
    osc.frequency.exponentialRampToValueAtTime(Math.max(48, endHz), start + durationSec)

    filter.type = "lowpass"
    filter.frequency.setValueAtTime(900, start)

    env.gain.setValueAtTime(0.0001, start)
    env.gain.linearRampToValueAtTime(peakGain, start + 0.002)
    env.gain.exponentialRampToValueAtTime(0.0001, start + durationSec)

    osc.connect(filter)
    filter.connect(env)
    connectWithPan(ctx, env, pan)

    osc.start(start)
    osc.stop(start + durationSec + 0.015)
  }

  const unlock = (): void => {
    void ensureContext()
  }

  const setEnabled = (nextEnabled: boolean): void => {
    enabled = nextEnabled

    if (!enabled) {
      interruptAll(pendingCues)
    }

    if (context !== null && masterGain !== null) {
      masterGain.gain.setTargetAtTime(enabled ? MasterActiveGain : 0, context.currentTime, 0.025)
    }
  }

  const activeContext = (): AudioContext | null => {
    if (!enabled || disposed) {
      return null
    }

    return ensureContext()
  }

  const passesFoleyGap = (ctx: AudioContext, key: string): boolean => {
    const last = lastFoleyAt.get(key) ?? -1

    if (last >= 0 && ctx.currentTime - last < FoleyMinGapSec) {
      return false
    }

    lastFoleyAt.set(key, ctx.currentTime)

    return true
  }

  const playJackUnplug = (): void => {
    scheduleCue("jack-unplug", (ctx) => {
      if (playBuffer(ctx, "jack-unplug", { gain: 0.72, rate: 1, delaySec: 0, pan: 0 })) {
        return
      }

      playSoftFoleyClickFallback(ctx, 1180, 1.5, 0.02, 0.055, 0, -0.03)
      playSoftBodyThumpFallback(ctx, 220, 120, 0.048, 0.06, 0.005, 0.02)
    })
  }

  const playJackPlug = (): void => {
    scheduleCue("jack-plug", (ctx) => {
      if (playBuffer(ctx, "jack-plug", { gain: 0.78, rate: 1, delaySec: 0, pan: 0 })) {
        return
      }

      playSoftFoleyClickFallback(ctx, 1420, 1.4, 0.016, 0.065, 0, -0.02)
      playSoftBodyThumpFallback(ctx, 190, 88, 0.064, 0.085, 0.007, 0)
    })
  }

  const nextKnobTickId = (): AudioSampleId => KnobTickIds[knobRoundRobin % KnobTickIds.length] ?? "knob-tick-0"

  const playKnobTick = (normalizedValue: number): void => {
    scheduleCue(nextKnobTickId(), (ctx) => {
      const now = ctx.currentTime
      const deltaSec = lastKnobAt < 0 ? 1 : now - lastKnobAt

      if (deltaSec < KnobMinGapSec) {
        return
      }

      lastKnobAt = now
      const norm = clamp01(normalizedValue)
      const sampleId = nextKnobTickId()
      knobRoundRobin = (knobRoundRobin + 1) % KnobTickIds.length
      const rate = 0.97 + norm * 0.07
      const pan = (norm - 0.5) * 0.12
      const speedFactor = clamp01((deltaSec - KnobMinGapSec) / (KnobRapidSpinWindowSec - KnobMinGapSec))
      const smoothSpeed = speedFactor * speedFactor * (3 - 2 * speedFactor)
      const gain = 0.42 + smoothSpeed * 0.28

      if (playBuffer(ctx, sampleId, { gain, rate, delaySec: 0, pan })) {
        return
      }

      playSoftFoleyClickFallback(ctx, 1950 + norm * 280, 2.8, 0.009, gain * 0.085, 0, pan)
      playSoftBodyThumpFallback(ctx, 360 + norm * 40, 190, 0.012, gain * 0.045, 0, pan)
    })
  }

  const playToggle = (on: boolean): void => {
    const id: AudioSampleId = on ? "toggle-on" : "toggle-off"

    scheduleCue(id, (ctx) => {
      const gain = on ? 0.74 : 0.7

      if (playBuffer(ctx, id, { gain, rate: 1, delaySec: 0, pan: 0 })) {
        return
      }

      playSoftFoleyClickFallback(ctx, on ? 1650 : 1220, 1.9, 0.015, 0.065, 0, 0)
      playSoftBodyThumpFallback(ctx, on ? 320 : 240, on ? 160 : 125, 0.028, 0.055, 0.004, 0)
    })
  }

  const playProgramSwitch = (): void => {
    scheduleCue("program-switch", (ctx) => {
      if (playBuffer(ctx, "program-switch", { gain: 0.74, rate: 1, delaySec: 0, pan: 0 })) {
        return
      }

      playSoftFoleyClickFallback(ctx, 1360, 1.8, 0.014, 0.06, 0, 0)
      playSoftBodyThumpFallback(ctx, 250, 125, 0.032, 0.06, 0.004, 0)
    })
  }

  const playCrtSwitch = (): void => {
    scheduleCue("crt-switch", (ctx) => {
      const now = ctx.currentTime

      if (now - lastCrtSwitchAt < CrtSwitchMinGapSec) {
        return
      }

      lastCrtSwitchAt = now

      if (playBuffer(ctx, "crt-switch", { gain: 0.68, rate: 1, delaySec: 0.018, pan: 0 })) {
        return
      }

      playSoftFoleyClickFallback(ctx, 1020, 1.6, 0.018, 0.035, 0.018, 0)
      playSoftBodyThumpFallback(ctx, 130, 72, 0.055, 0.05, 0.022, 0)
    })
  }

  const playCartridgeLift = (index: number): void => {
    scheduleCue("cartridge-lift", (ctx) => {
      const now = ctx.currentTime

      if (now - lastLiftAt < CartridgeLiftMinGapSec) {
        return
      }

      lastLiftAt = now
      const safeIdx = Math.max(0, Math.min(9, Math.floor(index)))
      const rate = 0.97 + safeIdx * 0.007
      const pan = -0.22 + (safeIdx / 9) * 0.44

      if (playBuffer(ctx, "cartridge-lift", { gain: 0.56, rate, delaySec: 0, pan })) {
        return
      }

      playSoftFoleyClickFallback(ctx, 760, 1.2, 0.04, 0.012, 0, pan)
    })
  }

  const playCartridgeLaunch = (): void => {
    scheduleCue("cartridge-launch", (ctx) => {
      const now = ctx.currentTime

      if (now - lastLaunchAt < CartridgeLaunchMinGapSec) {
        return
      }

      lastLaunchAt = now

      if (playBuffer(ctx, "cartridge-launch", { gain: 0.86, rate: 1, delaySec: 0, pan: 0 })) {
        return
      }

      playSoftFoleyClickFallback(ctx, 920, 1.1, 0.11, 0.032, 0, 0)
      playSoftFoleyClickFallback(ctx, 1780, 1.7, 0.022, 0.075, 0.118, 0)
      playSoftBodyThumpFallback(ctx, 165, 72, 0.068, 0.11, 0.132, 0)
      playSoftBodyThumpFallback(ctx, 120, 64, 0.085, 0.045, 0.24, 0)
    })
  }

  const playCartridgeRelease = (index: number): void => {
    scheduleCue("cartridge-lift", (ctx) => {
      if (!passesFoleyGap(ctx, "release")) {
        return
      }

      const pan = indexPan(index)
      playSoftFoleyClickFallback(ctx, 2900, 2.6, 0.012, 0.07, 0, pan)
      playNoiseSweep(ctx, {
        white: false,
        type: "bandpass",
        startSec: 0.004,
        endSec: 0.11,
        fromHz: 1300,
        toHz: 2600,
        q: 1.3,
        peakGain: 0.05,
        attackSec: 0.018,
        pan,
      })

      if (!playBuffer(ctx, "cartridge-lift", { gain: 0.62, rate: 1.08, delaySec: 0.006, pan })) {
        playSoftBodyThumpFallback(ctx, 320, 180, 0.03, 0.04, 0.006, pan)
      }
    })
  }

  const playCartridgeSlot = (): void => {
    scheduleCue(null, (ctx) => {
      if (!passesFoleyGap(ctx, "slot")) {
        return
      }

      playNoiseSweep(ctx, {
        white: false,
        type: "bandpass",
        startSec: 0,
        endSec: 0.075,
        fromHz: 1500,
        toHz: 850,
        q: 1.6,
        peakGain: 0.045,
        attackSec: 0.008,
        pan: 0.04,
      })
      playSoftFoleyClickFallback(ctx, 2300, 2.2, 0.01, 0.028, 0, 0.04)
    })
  }

  const playCartridgeSeat = (): void => {
    scheduleCue("cartridge-launch", (ctx) => {
      if (!passesFoleyGap(ctx, "seat")) {
        return
      }

      playSoftFoleyClickFallback(ctx, 2600, 3, 0.011, 0.085, 0, 0.03)
      playSoftBodyThumpFallback(ctx, 132, 52, 0.11, 0.16, 0.001, 0)
      playSoftFoleyClickFallback(ctx, 1700, 2.4, 0.009, 0.026, CartridgeSeatReboundSec, 0.03)

      if (
        !playBuffer(ctx, "cartridge-launch", {
          gain: 0.95,
          rate: 1,
          delaySec: 0,
          pan: 0,
          offsetSec: CartridgeSeatTransientSec - CartridgeSeatLeadSec,
        })
      ) {
        playSoftFoleyClickFallback(ctx, 1780, 1.7, 0.022, 0.075, 0.002, 0)
      }
    })
  }

  const playCrtPowerOn = (): void => {
    scheduleCue("crt-switch", (ctx) => {
      if (!passesFoleyGap(ctx, "crt-on")) {
        return
      }

      const start = cueTime(ctx)
      const hum = ctx.createOscillator()
      const wobble = ctx.createOscillator()
      const wobbleDepth = ctx.createGain()
      const tone = ctx.createBiquadFilter()
      const env = ctx.createGain()
      hum.type = "triangle"
      hum.frequency.setValueAtTime(58, start)
      hum.frequency.exponentialRampToValueAtTime(49, start + 0.5)
      wobble.frequency.value = 7.5
      wobbleDepth.gain.value = 2.2
      wobble.connect(wobbleDepth)
      wobbleDepth.connect(hum.frequency)
      tone.type = "lowpass"
      tone.frequency.setValueAtTime(320, start)
      tone.Q.value = 0.7
      env.gain.setValueAtTime(0.0001, start)
      env.gain.linearRampToValueAtTime(0.085, start + 0.045)
      env.gain.exponentialRampToValueAtTime(0.0001, start + 0.52)
      hum.connect(tone)
      tone.connect(env)
      connectWithPan(ctx, env, -0.04)
      hum.start(start)
      wobble.start(start)
      hum.stop(start + 0.55)
      wobble.stop(start + 0.55)

      playNoiseSweep(ctx, {
        white: true,
        type: "bandpass",
        startSec: 0.01,
        endSec: 0.3,
        fromHz: 2600,
        toHz: 5200,
        q: 0.9,
        peakGain: 0.014,
        attackSec: 0.12,
        pan: -0.04,
      })

      if (!playBuffer(ctx, "crt-switch", { gain: 0.36, rate: 0.9, delaySec: 0, pan: -0.04 })) {
        playSoftFoleyClickFallback(ctx, 1020, 1.6, 0.018, 0.03, 0, -0.04)
      }
    })
  }

  const playCartridgeEject = (): void => {
    scheduleCue("cartridge-lift", (ctx) => {
      if (!passesFoleyGap(ctx, "eject")) {
        return
      }

      playSoftFoleyClickFallback(ctx, 2450, 2.8, 0.01, 0.09, 0, 0.03)
      playSoftBodyThumpFallback(ctx, 240, 120, 0.04, 0.09, 0.002, 0.02)
      playNoiseSweep(ctx, {
        white: false,
        type: "bandpass",
        startSec: 0.006,
        endSec: 0.085,
        fromHz: 900,
        toHz: 1900,
        q: 1.4,
        peakGain: 0.04,
        attackSec: 0.01,
        pan: 0.03,
      })

      if (!playBuffer(ctx, "cartridge-lift", { gain: 0.58, rate: 1.16, delaySec: 0.004, pan: 0.03 })) {
        playSoftFoleyClickFallback(ctx, 1500, 1.5, 0.02, 0.04, 0.004, 0.03)
      }
    })
  }

  const playCartridgeRest = (index: number): void => {
    scheduleCue("cartridge-lift", (ctx) => {
      if (!passesFoleyGap(ctx, "rest")) {
        return
      }

      const pan = indexPan(index)
      playSoftBodyThumpFallback(ctx, 175, 86, 0.06, 0.075, 0, pan)
      playSoftFoleyClickFallback(ctx, 950, 1.1, 0.026, 0.032, 0, pan)

      if (!playBuffer(ctx, "cartridge-lift", { gain: 0.3, rate: 0.84, delaySec: 0.001, pan })) {
        playSoftFoleyClickFallback(ctx, 760, 1.2, 0.03, 0.012, 0.001, pan)
      }
    })
  }

  const playSticker = (sound: StickerSound): void => {
    scheduleCue(null, (ctx) => {
      const now = cueTime(ctx)

      if (now < stickerReadyAt) {
        return
      }

      stickerCount += 1
      const buffer = ctx.createBuffer(1, stickerSamples(sound), StickerSampleRate)
      renderSticker(buffer.getChannelData(0), sound, stickerCount)
      const src = ctx.createBufferSource()
      src.buffer = buffer
      connectWithPan(ctx, src, 0.08)
      src.start(now)
      stickerReadyAt = now + (sound === "peel" ? 0.32 : 0.15)
    })
  }

  const playPaperPeel = (): void => {
    scheduleCue("paper-peel", (ctx) => {
      const now = ctx.currentTime

      if (now - lastPaperPeelAt < PaperPeelMinGapSec) {
        return
      }

      lastPaperPeelAt = now
      paperPeelCount += 1
      const plan = planPaperPeelFoley(paperPeelCount)
      const { pan } = plan

      playGrain(ctx, { atSec: 0, hz: 3300 * plan.rate, q: 2, gain: 0.2, decaySec: 0.008 }, pan)
      playNoiseSweep(ctx, {
        white: false,
        type: "bandpass",
        startSec: 0.002,
        endSec: plan.catchSec,
        fromHz: 1100 * plan.rate,
        toHz: 1600 * plan.rate,
        q: 1.2,
        peakGain: 0.05,
        attackSec: 0.012,
        pan,
      })
      playNoiseSweep(ctx, {
        white: true,
        type: "bandpass",
        startSec: plan.glideStartSec,
        endSec: plan.glideEndSec + 0.015,
        fromHz: plan.glideHz[0],
        toHz: plan.glideHz[1],
        q: 1.15,
        peakGain: 0.034,
        attackSec: 0.05,
        pan,
      })

      for (const grain of plan.grains) {
        playGrain(ctx, grain, pan + (grain.atSec - plan.catchSec) * 0.4)
      }

      playGrain(ctx, { atSec: plan.releaseSec, hz: 4400 * plan.rate, q: 3, gain: 0.22, decaySec: 0.006 }, pan + 0.1)
      playNoiseSweep(ctx, {
        white: false,
        type: "lowpass",
        startSec: plan.releaseSec - 0.01,
        endSec: plan.whooshEndSec,
        fromHz: 2600,
        toHz: 650,
        q: 0.6,
        peakGain: 0.07,
        attackSec: 0.04,
        pan: pan + 0.16,
      })
      playBuffer(ctx, "paper-peel", {
        gain: 0.26,
        rate: plan.rate,
        delaySec: plan.catchSec + 0.03,
        pan,
      })
    })
  }

  const playPaperHoverRustle = (): void => {
    scheduleCue(null, (ctx) => {
      const now = ctx.currentTime

      if (lastPaperHoverAt >= 0 && now - lastPaperHoverAt < PaperHoverMinGapSec) {
        return
      }

      lastPaperHoverAt = now
      playNoiseSweep(ctx, {
        white: true,
        type: "bandpass",
        startSec: 0,
        endSec: 0.085,
        fromHz: 2400,
        toHz: 3600,
        q: 0.9,
        peakGain: 0.013,
        attackSec: 0.025,
        pan: 0.12,
      })
      playGrain(ctx, { atSec: 0.022, hz: 3900, q: 5, gain: 0.08, decaySec: 0.003 }, 0.12)
      playGrain(ctx, { atSec: 0.051, hz: 3100, q: 5, gain: 0.06, decaySec: 0.003 }, 0.12)
    })
  }

  const playPaperTap = (): void => {
    scheduleCue(null, (ctx) => {
      if (!passesFoleyGap(ctx, "paper-tap")) {
        return
      }

      playSoftFoleyClickFallback(ctx, 1650, 1.2, 0.02, 0.06, 0, 0.1)
      playSoftBodyThumpFallback(ctx, 230, 130, 0.032, 0.05, 0.001, 0.1)
      playGrain(ctx, { atSec: 0.046, hz: 3600, q: 4, gain: 0.12, decaySec: 0.005 }, 0.12)
    })
  }

  const playSelectBranch = (index: number): void => {
    scheduleCue("trace-tick", (ctx) => {
      const now = ctx.currentTime

      if (now - lastSelectAt < SelectBranchMinGapSec) {
        return
      }

      lastSelectAt = now
      const safeIdx = ((Math.floor(index) % 8) + 8) % 8
      const rate = 0.96 + (safeIdx / 7) * 0.07
      const pan = -0.18 + (safeIdx / 7) * 0.36

      if (playBuffer(ctx, "trace-tick", { gain: 0.58, rate, delaySec: 0, pan })) {
        return
      }

      playSoftFoleyClickFallback(ctx, 1280, 2.4, 0.011, 0.032, 0, pan)
    })
  }

  const playClipSpark = (): void => {
    scheduleCue("trace-tick", (ctx) => {
      const now = ctx.currentTime

      if (now - lastSelectAt < SelectBranchMinGapSec) {
        return
      }

      lastSelectAt = now

      if (playBuffer(ctx, "trace-tick", { gain: 0.52, rate: 0.88, delaySec: 0, pan: 0 })) {
        return
      }

      playSoftFoleyClickFallback(ctx, 980, 2.2, 0.013, 0.03, 0, 0)
    })
  }

  const playBranchCascade = (_okCount: number, _clippedCount: number, _peakNormalized: number): void => {
    playCrtSwitch()
  }

  const playMonteCarlo = (_samples: number, _clippedCount: number): void => {
    playCrtSwitch()
  }

  const playSingleRun = (_clipped: boolean): void => {
    playCrtSwitch()
  }

  const play = (cue: AudioCue): void => {
    if (cue === "none") {
      return
    }

    if (cue === "plug") {
      playJackPlug()

      return
    }

    if (cue === "unplug") {
      playJackUnplug()

      return
    }

    if (cue === "tick") {
      playKnobTick(0.5)

      return
    }

    if (cue === "toggle") {
      playToggle(true)

      return
    }

    playCrtSwitch()
  }

  const dispose = (): void => {
    disposed = true
    interruptAll(pendingCues)
    interruptAll(backgroundFibers)
    buffers.clear()
    rawBytes.clear()

    if (context !== null) {
      void context.close()
      context = null
      masterGain = null
      noiseBuffer = null
      whiteBuffer = null
    }
  }

  startPrefetch()

  return {
    unlock,
    setEnabled,
    play,
    playJackUnplug,
    playJackPlug,
    playKnobTick,
    playToggle,
    playProgramSwitch,
    playCrtSwitch,
    playCartridgeLift,
    playCartridgeLaunch,
    playCartridgeRelease,
    playCartridgeSlot,
    playCartridgeSeat,
    playCrtPowerOn,
    playCartridgeEject,
    playCartridgeRest,
    playSticker,
    playPaperPeel,
    playPaperHoverRustle,
    playPaperTap,
    playBranchCascade,
    playMonteCarlo,
    playSingleRun,
    playClipSpark,
    playSelectBranch,
    dispose,
  }
}
