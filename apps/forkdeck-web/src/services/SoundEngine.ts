import { Context, Deferred, Effect, Fiber, Layer, Option } from "effect"
import { FetchHttpClient, HttpClient } from "effect/http"

import type { ScheduledCue, SoundCue } from "../domain/SoundScore.ts"

export const SampleIds = [
  "card-play-0",
  "card-play-1",
  "card-play-2",
  "card-draw-0",
  "card-draw-1",
  "card-hover",
  "hit-light",
  "hit-heavy",
  "block",
  "buff",
  "debuff",
  "rewind",
  "forward",
  "solver-done",
  "end-turn",
  "win",
  "loss",
  "deny",
  "tick",
] as const

export type SampleId = (typeof SampleIds)[number]

type SampleSet = readonly [SampleId, ...SampleId[]]

export const CueSamples = {
  "card-play": ["card-play-0", "card-play-1", "card-play-2"],
  "card-draw": ["card-draw-0", "card-draw-1"],
  "card-hover": ["card-hover"],
  "hit-light": ["hit-light"],
  "hit-heavy": ["hit-heavy"],
  block: ["block"],
  buff: ["buff"],
  debuff: ["debuff"],
  rewind: ["rewind"],
  forward: ["forward"],
  "solver-done": ["solver-done"],
  "end-turn": ["end-turn"],
  win: ["win"],
  loss: ["loss"],
  deny: ["deny"],
  tick: ["tick"],
} as const satisfies Record<SoundCue, SampleSet>

export const BankLoadOrder: readonly SampleId[] = [
  "card-play-0",
  "card-play-1",
  "card-play-2",
  "hit-light",
  "tick",
  "deny",
  "card-hover",
  "card-draw-0",
  "card-draw-1",
  "end-turn",
  "hit-heavy",
  "block",
  "debuff",
  "buff",
  "rewind",
  "forward",
  "solver-done",
  "loss",
  "win",
]

export const BankVersion = "forkdeck-foley-1"

export const audioUrl = (base: string, sample: SampleId): string =>
  `${base.endsWith("/") ? base : `${base}/`}audio/${sample}.ogg?v=${BankVersion}`

export type VoiceGroup = "card" | "strike" | "accent" | "timeline" | "verdict" | "ui"

export interface CueVoice {
  readonly group: VoiceGroup
  readonly gain: number
  readonly jitter: number
  readonly streakMs: number
}

const voice = (group: VoiceGroup, gain: number, jitter: number, streakMs: number): CueVoice => ({
  group,
  gain,
  jitter,
  streakMs,
})

export const CueVoices = {
  "card-play": voice("card", 1, 0.02, 260),
  "card-draw": voice("card", 0.92, 0.022, 200),
  "card-hover": voice("ui", 0.85, 0.025, 160),
  "hit-light": voice("strike", 1, 0.018, 220),
  "hit-heavy": voice("strike", 1, 0.015, 0),
  block: voice("accent", 0.95, 0, 0),
  buff: voice("accent", 0.9, 0, 0),
  debuff: voice("accent", 0.92, 0.015, 0),
  rewind: voice("timeline", 0.95, 0.015, 360),
  forward: voice("timeline", 0.95, 0.015, 360),
  "solver-done": voice("verdict", 0.92, 0, 0),
  "end-turn": voice("card", 1, 0.016, 0),
  win: voice("verdict", 1, 0, 0),
  loss: voice("verdict", 0.95, 0, 0),
  deny: voice("ui", 0.95, 0.015, 200),
  tick: voice("ui", 0.9, 0.02, 140),
} satisfies Record<SoundCue, CueVoice>

export const GroupVoiceCap = {
  card: 3,
  strike: 4,
  accent: 3,
  timeline: 1,
  verdict: 2,
  ui: 2,
} satisfies Record<VoiceGroup, number>

export const MaxStreak = 6

export interface VoicePlan {
  readonly cue: SoundCue
  readonly sample: SampleId
  readonly rate: number
  readonly gain: number
  readonly group: VoiceGroup
}

export const seededRandom = (seed: number): (() => number) => {
  let state = Math.abs(Math.floor(seed)) % 4_294_967_296

  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296

    return state / 4_294_967_296
  }
}

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value))

const streakGain = (streak: number): number => (streak > 0 ? Math.max(0.72, 1 - 0.06 * streak) : 1)

export const makeVoicePlanner = (random: () => number) => {
  const lastAt = new Map<SoundCue, { readonly atMs: number; readonly streak: number }>()
  const lastSample = new Map<SoundCue, SampleId>()

  return (scheduled: ScheduledCue, nowMs: number): VoicePlan => {
    const spec = CueVoices[scheduled.cue]
    const atMs = nowMs + scheduled.delayMs
    const previous = lastAt.get(scheduled.cue)
    const repeating = previous !== undefined && spec.streakMs > 0 && Math.abs(atMs - previous.atMs) < spec.streakMs
    const streak = repeating ? Math.min(previous.streak + 1, MaxStreak) : 0
    const set: SampleSet = CueSamples[scheduled.cue]
    const last = lastSample.get(scheduled.cue)
    const fresh = set.length > 1 ? set.filter((sample) => sample !== last) : set
    const sample = fresh[Math.floor(random() * fresh.length)] ?? set[0]
    const rate = 1 + (random() * 2 - 1) * spec.jitter

    lastAt.set(scheduled.cue, { atMs, streak })
    lastSample.set(scheduled.cue, sample)

    return {
      cue: scheduled.cue,
      sample,
      rate,
      gain: spec.gain * scheduled.gain * streakGain(streak),
      group: spec.group,
    }
  }
}

export interface AudioPlatform {
  readonly createContext: (() => AudioContext) | null
  readonly resume: (ctx: AudioContext) => Effect.Effect<void>
  readonly decode: (ctx: AudioContext, bytes: ArrayBuffer) => Effect.Effect<Option.Option<AudioBuffer>>
  readonly fetchSample: (sample: SampleId) => Effect.Effect<Option.Option<ArrayBuffer>>
  readonly gestures: EventTarget | undefined
  readonly hasBeenActive: () => boolean
  readonly now: () => number
}

export const FirstCueReadyMs = 180

export const FirstCueResumeGraceMs = 320

export const DeferredCueLeadSec = 0.012

export const MasterGain = 0.9

export const MasterLowpassHz = 16_000

const DuckGain = 0.72

const ChokeSec = 0.035

const HoverGapSec = 0.08

const PrefetchConcurrency = 6

interface Buses {
  readonly ctx: AudioContext
  readonly master: GainNode
  readonly foley: GainNode
  readonly upper: GainNode
}

interface ActiveVoice {
  readonly amp: GainNode
  readonly sources: readonly AudioScheduledSourceNode[]
  readonly startsAt: number
  readonly endsAt: number
}

export interface TableAudio {
  readonly play: (cues: readonly ScheduledCue[]) => void
  readonly hover: () => void
  readonly setEnabled: (enabled: boolean) => void
  readonly unlock: () => void
  readonly dispose: () => void
  readonly inspect: () => {
    readonly contextCreated: boolean
    readonly fetched: number
    readonly decoded: number
    readonly waiting: number
    readonly active: number
  }
}

const envelope = (param: AudioParam, at: number, peak: number, attack: number, decay: number) => {
  param.setValueAtTime(0.0001, at)
  param.linearRampToValueAtTime(peak, at + attack)
  param.exponentialRampToValueAtTime(0.0001, at + attack + decay)
}

const makeFallback = (ctx: AudioContext, noise: AudioBuffer, out: GainNode, start: number, random: () => number) => {
  const sources: AudioScheduledSourceNode[] = []
  let endsAt = start

  const finish = (source: AudioScheduledSourceNode, at: number, length: number) => {
    source.stop(at + length + 0.02)
    sources.push(source)
    endsAt = Math.max(endsAt, at + length + 0.02)
  }

  const knock = (at: number, fromHz: number, toHz: number, decay: number, gain: number) => {
    const when = start + at
    const osc = ctx.createOscillator()
    const amp = ctx.createGain()

    osc.frequency.setValueAtTime(fromHz, when)
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, toHz), when + decay * 0.6)
    envelope(amp.gain, when, gain, 0.0015, decay)
    osc.connect(amp).connect(out)
    osc.start(when)
    finish(osc, when, decay + 0.0015)
  }

  const ring = (at: number, hz: number, decay: number, gain: number, attack = 0.001) => {
    const when = start + at
    const osc = ctx.createOscillator()
    const amp = ctx.createGain()

    osc.frequency.value = hz
    envelope(amp.gain, when, gain, attack, decay)
    osc.connect(amp).connect(out)
    osc.start(when)
    finish(osc, when, attack + decay)
  }

  const grain = (at: number, lowHz: number, highHz: number, decay: number, gain: number) => {
    const when = start + at
    const source = ctx.createBufferSource()
    const band = ctx.createBiquadFilter()
    const amp = ctx.createGain()
    const center = Math.sqrt(lowHz * highHz)

    source.buffer = noise
    band.type = "bandpass"
    band.frequency.value = center
    band.Q.value = clamp(center / (highHz - lowHz), 0.4, 12)
    envelope(amp.gain, when, gain, 0.0005, decay)
    source.connect(band).connect(amp).connect(out)
    source.start(when, random() * 0.4)
    finish(source, when, decay)
  }

  return { knock, ring, grain, sources, endsAt: () => endsAt }
}

type Fallback = ReturnType<typeof makeFallback>

const fallbackScore = {
  "card-play": (f) => {
    f.grain(0, 1900, 9800, 0.006, 0.34)
    f.ring(0, 1010, 0.006, 0.05)
    f.knock(0.032, 160, 98, 0.03, 0.28)
    f.grain(0.032, 400, 1900, 0.01, 0.1)
  },
  "card-draw": (f) => {
    f.grain(0, 2600, 10_500, 0.004, 0.22)

    for (let i = 0; i < 6; i += 1) {
      f.grain(0.008 + i * 0.02, 1600, 9000, 0.012, 0.06 * (1 - i / 7))
    }
  },
  "card-hover": (f) => {
    f.grain(0, 2600, 10_000, 0.03, 0.03)
  },
  "hit-light": (f) => {
    f.grain(0, 2800, 11_000, 0.004, 0.36)
    f.ring(0, 3150, 0.005, 0.05)
    f.knock(0.001, 210, 128, 0.045, 0.5)
    f.grain(0.001, 400, 2400, 0.012, 0.2)
  },
  "hit-heavy": (f) => {
    f.grain(0, 2200, 10_000, 0.005, 0.36)
    f.knock(0.001, 172, 96, 0.06, 0.5)
    f.knock(0.002, 96, 52, 0.18, 0.55)
    f.grain(0.001, 200, 1800, 0.02, 0.24)
  },
  block: (f) => {
    f.grain(0, 2000, 8800, 0.005, 0.24)
    f.ring(0, 1108.73, 0.16, 0.08)
    f.ring(0, 1629.8, 0.11, 0.04)
    f.ring(0.001, 3320, 0.01, 0.03)
  },
  buff: (f) => {
    f.ring(0, 1318.51, 0.45, 0.06, 0.0014)
    f.ring(0.045, 1975.53, 0.4, 0.045, 0.0014)
    f.ring(0.09, 2637.02, 0.3, 0.025, 0.0014)
  },
  debuff: (f) => {
    f.knock(0, 150, 96, 0.03, 0.26)

    for (let i = 0; i < 8; i += 1) {
      f.grain(0.02 + i * 0.03, 260, 2400, 0.03, 0.05 * (1 - i / 9))
    }
  },
  rewind: (f) => {
    f.grain(0, 2400, 8800, 0.006, 0.12)
    let at = 0.018
    let gap = 0.022

    while (at < 0.174) {
      f.grain(at, 2200, 9500, 0.003, 0.05 + 0.15 * (at / 0.186))
      at += gap
      gap = Math.max(0.006, gap * 0.84)
    }

    f.knock(0.186, 235, 160, 0.03, 0.26)
    f.grain(0.186, 2200, 9000, 0.006, 0.2)
  },
  forward: (f) => {
    f.grain(0, 2300, 10_200, 0.006, 0.26)
    f.knock(0.0015, 200, 140, 0.025, 0.2)

    for (const [i, at] of [0.018, 0.032, 0.051, 0.077].entries()) {
      f.grain(at, 3000, 10_500, 0.003, 0.08 * (1 - 0.18 * i))
    }

    f.grain(0.118, 3200, 9800, 0.004, 0.1)
  },
  "solver-done": (f) => {
    f.grain(0, 2600, 10_500, 0.004, 0.26)
    f.ring(0, 2093, 0.014, 0.05)
    f.ring(0.004, 2093, 0.2, 0.012)

    for (const [i, at] of [0.03, 0.052, 0.071, 0.088, 0.103].entries()) {
      f.grain(at, 900, 4800, 0.006, 0.08 - 0.008 * i)
    }
  },
  "end-turn": (f) => {
    f.grain(0, 2400, 9800, 0.005, 0.2)
    f.ring(0, 1870, 0.012, 0.04)
    f.knock(0.072, 175, 112, 0.04, 0.5)
    f.ring(0.072, 960, 0.016, 0.05)

    for (const [i, at] of [0.095, 0.112, 0.124].entries()) {
      f.knock(at, 240, 180, 0.012, 0.16 / (i + 1))
    }
  },
  win: (f) => {
    f.knock(0, 120, 70, 0.06, 0.24)

    for (const hz of [146.83, 220, 293.66, 369.99]) {
      f.ring(0.01, hz, 1.1, 0.05, 0.08)
    }

    for (const [i, hz] of [880, 1174.66, 1479.98, 1760].entries()) {
      f.ring(0.12 + 0.07 * i, hz, 0.8, 0.03)
    }
  },
  loss: (f) => {
    f.knock(0, 138.59, 120, 0.08, 0.42)
    f.grain(0, 140, 1800, 0.01, 0.12)
    f.knock(0.17, 116.54, 100, 0.08, 0.28)
  },
  deny: (f) => {
    f.knock(0, 233, 180, 0.03, 0.28)
    f.grain(0, 300, 2200, 0.012, 0.1)
  },
  tick: (f) => {
    f.grain(0, 3400, 10_500, 0.004, 0.16)
  },
} satisfies Record<SoundCue, (f: Fallback) => void>

const makeNoise = (ctx: AudioContext): AudioBuffer => {
  const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
  const channel = buffer.getChannelData(0)
  const random = seededRandom(0x0d_ec_a5_e1)

  for (let i = 0; i < channel.length; i += 1) {
    channel[i] = random() * 2 - 1
  }

  return buffer
}

const primeOutput = (ctx: AudioContext): void => {
  const silence = ctx.createBuffer(1, 1, ctx.sampleRate)
  const source = ctx.createBufferSource()

  source.buffer = silence
  source.connect(ctx.destination)
  source.start(0)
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

const duck = (bus: GainNode, at: number): void => {
  bus.gain.cancelScheduledValues(at)
  bus.gain.setValueAtTime(1, at)
  bus.gain.linearRampToValueAtTime(DuckGain, at + 0.02)
  bus.gain.setTargetAtTime(1, at + 0.16, 0.14)
}

const choke = (doomed: ActiveVoice, now: number): void => {
  const level = doomed.amp.gain

  level.cancelScheduledValues(now)
  level.setValueAtTime(doomed.startsAt > now ? 0 : level.value, now)
  level.linearRampToValueAtTime(0, now + ChokeSec)

  for (const source of doomed.sources) {
    try {
      source.stop(now + ChokeSec + 0.005)
    } catch {
      level.setValueAtTime(0, now + ChokeSec)
    }
  }
}

const signalOf = (signals: Map<SampleId, Deferred.Deferred<boolean>>, id: SampleId): Deferred.Deferred<boolean> => {
  const known = signals.get(id)

  if (known !== undefined) {
    return known
  }

  const made = Deferred.makeUnsafe<boolean>()

  signals.set(id, made)

  return made
}

const makeBuses = (ctx: AudioContext, enabled: boolean): Buses => {
  const master = ctx.createGain()
  const air = ctx.createBiquadFilter()
  const glue = ctx.createDynamicsCompressor()
  const foley = ctx.createGain()
  const upper = ctx.createGain()

  master.gain.setValueAtTime(enabled ? MasterGain : 0, ctx.currentTime)
  air.type = "lowpass"
  air.frequency.value = MasterLowpassHz
  air.Q.value = 0.5
  glue.threshold.value = -14
  glue.knee.value = 18
  glue.ratio.value = 2.2
  glue.attack.value = 0.003
  glue.release.value = 0.18
  master.connect(air).connect(glue).connect(ctx.destination)
  foley.connect(master)
  upper.connect(master)

  return { ctx, master, foley, upper }
}

export const makeTableAudio = (platform: AudioPlatform, initialEnabled = true): TableAudio => {
  const random = seededRandom(0x7a_20_7c_a2)
  const plan = makeVoicePlanner(random)
  const rawBytes = new Map<SampleId, ArrayBuffer>()
  const buffers = new Map<SampleId, AudioBuffer>()
  const unavailable = new Set<SampleId>()
  const fetched = new Map<SampleId, Deferred.Deferred<boolean>>()
  const decoded = new Map<SampleId, Deferred.Deferred<boolean>>()
  const background = new Set<Fiber.Fiber<void>>()
  const waiting = new Set<Fiber.Fiber<void>>()
  const active = new Map<VoiceGroup, ActiveVoice[]>()
  const state = { enabled: initialEnabled, disposed: false, decodeStarted: false, lastHoverAt: -1 }
  let buses: Buses | undefined
  let noise: AudioBuffer | undefined

  const prefetch = (id: SampleId) =>
    Effect.flatMap(platform.fetchSample(id), (raw) =>
      Effect.suspend(() => {
        if (Option.isSome(raw)) {
          rawBytes.set(id, raw.value)
        }

        return Deferred.succeed(signalOf(fetched, id), Option.isSome(raw))
      })
    )

  track(background, Effect.forEach(BankLoadOrder, prefetch, { concurrency: PrefetchConcurrency, discard: true }))

  const decode = (ctx: AudioContext, id: SampleId) =>
    Effect.gen(function* decodeSample() {
      const ok = yield* Deferred.await(signalOf(fetched, id))
      const raw = rawBytes.get(id)
      const buffer = !ok || raw === undefined ? Option.none<AudioBuffer>() : yield* platform.decode(ctx, raw)

      if (Option.isSome(buffer)) {
        buffers.set(id, buffer.value)
      } else {
        unavailable.add(id)
      }

      yield* Deferred.succeed(signalOf(decoded, id), Option.isSome(buffer))
    })

  const awaitRunning = (ctx: AudioContext): Effect.Effect<void> =>
    Effect.suspend(() => (ctx.state === "running" ? Effect.void : platform.resume(ctx)))

  const wake = (ctx: AudioContext) => {
    if (ctx.state === "suspended") {
      track(background, platform.resume(ctx))
    }
  }

  const ensureContext = (): Buses | undefined => {
    if (state.disposed) {
      return undefined
    }

    if (buses !== undefined) {
      wake(buses.ctx)

      return buses
    }

    if (platform.createContext === null) {
      return undefined
    }

    const ctx = platform.createContext()
    const made = makeBuses(ctx, state.enabled)

    buses = made
    wake(ctx)
    primeOutput(ctx)

    if (!state.decodeStarted) {
      state.decodeStarted = true

      for (const id of BankLoadOrder) {
        track(background, decode(ctx, id))
      }
    }

    return made
  }

  const unlock = () => {
    ensureContext()
  }

  platform.gestures?.addEventListener("pointerdown", unlock, { capture: true, passive: true })
  platform.gestures?.addEventListener("keydown", unlock, { capture: true, passive: true })

  const admit = (group: VoiceGroup, admitted: ActiveVoice, now: number) => {
    const live = (active.get(group) ?? []).filter((candidate) => candidate.endsAt > now)

    live.push(admitted)
    live.sort((left, right) => left.startsAt - right.startsAt)

    while (live.length > GroupVoiceCap[group]) {
      const oldest = live.shift()

      if (oldest !== undefined) {
        choke(oldest, now)
      }
    }

    active.set(group, live)
  }

  const start = (target: Buses, voicePlan: VoicePlan, at: number) => {
    const { ctx } = target
    const now = ctx.currentTime
    const bus = voicePlan.group === "verdict" ? target.upper : target.foley
    const buffer = buffers.get(voicePlan.sample)
    const amp = ctx.createGain()

    if (voicePlan.cue === "win" || voicePlan.cue === "loss") {
      duck(target.foley, at)
    }

    amp.gain.value = voicePlan.gain
    amp.connect(bus)

    if (buffer !== undefined) {
      const source = ctx.createBufferSource()

      source.buffer = buffer
      source.playbackRate.value = voicePlan.rate
      source.connect(amp)
      source.addEventListener("ended", () => {
        amp.disconnect()
      })
      source.start(at)
      admit(
        voicePlan.group,
        { amp, sources: [source], startsAt: at, endsAt: at + buffer.duration / voicePlan.rate },
        now
      )

      return
    }

    noise ??= makeNoise(ctx)

    const fallback = makeFallback(ctx, noise, amp, at, random)

    fallbackScore[voicePlan.cue](fallback)
    admit(voicePlan.group, { amp, sources: fallback.sources, startsAt: at, endsAt: fallback.endsAt() }, now)
  }

  const settled = (id: SampleId) => buffers.has(id) || unavailable.has(id)

  const deferred = (target: Buses, voicePlan: VoicePlan, delayMs: number, askedAt: number) =>
    Effect.gen(function* deferredCue() {
      const { ctx } = target

      const ready = Effect.all([awaitRunning(ctx), Deferred.await(signalOf(decoded, voicePlan.sample))], {
        concurrency: "unbounded",
        discard: true,
      })

      yield* Effect.timeoutOption(ready, `${FirstCueReadyMs} millis`)
      yield* Effect.timeoutOption(awaitRunning(ctx), `${FirstCueResumeGraceMs} millis`)

      if (!state.enabled || state.disposed || buses !== target || ctx.state !== "running") {
        return
      }

      const left = Math.max(0, delayMs - (platform.now() - askedAt)) / 1000

      start(target, voicePlan, ctx.currentTime + DeferredCueLeadSec + left)
    })

  const play = (cues: readonly ScheduledCue[]) => {
    if (!state.enabled || state.disposed || cues.length === 0) {
      return
    }

    const target = buses ?? (platform.hasBeenActive() ? ensureContext() : undefined)

    if (target === undefined) {
      return
    }

    wake(target.ctx)

    const askedAt = platform.now()

    for (const scheduled of cues) {
      const voicePlan = plan(scheduled, askedAt)

      if (target.ctx.state === "running" && settled(voicePlan.sample)) {
        start(target, voicePlan, target.ctx.currentTime + scheduled.delayMs / 1000)
      } else {
        track(waiting, deferred(target, voicePlan, scheduled.delayMs, askedAt))
      }
    }
  }

  const hover = () => {
    if (!state.enabled || state.disposed || buses === undefined || buses.ctx.state !== "running") {
      return
    }

    if (!buffers.has("card-hover")) {
      return
    }

    const now = buses.ctx.currentTime

    if (state.lastHoverAt >= 0 && now - state.lastHoverAt < HoverGapSec) {
      return
    }

    state.lastHoverAt = now
    start(buses, plan({ cue: "card-hover", delayMs: 0, gain: 1 }, platform.now()), now)
  }

  const setEnabled = (next: boolean) => {
    if (next === state.enabled) {
      return
    }

    state.enabled = next

    if (buses === undefined) {
      return
    }

    const now = buses.ctx.currentTime

    if (next) {
      wake(buses.ctx)
    } else {
      interruptAll(waiting)

      for (const voices of active.values()) {
        for (const doomed of voices) {
          choke(doomed, now)
        }
      }

      active.clear()
    }

    buses.master.gain.cancelScheduledValues(now)
    buses.master.gain.setTargetAtTime(next ? MasterGain : 0, now, 0.02)
  }

  const dispose = () => {
    if (state.disposed) {
      return
    }

    state.disposed = true
    platform.gestures?.removeEventListener("pointerdown", unlock, { capture: true })
    platform.gestures?.removeEventListener("keydown", unlock, { capture: true })
    interruptAll(waiting)
    interruptAll(background)

    const ctx = buses?.ctx

    buses = undefined
    buffers.clear()
    rawBytes.clear()
    active.clear()

    if (ctx !== undefined && ctx.state !== "closed") {
      void ctx.close()
    }
  }

  const activeVoices = () => {
    let count = 0

    for (const voices of active.values()) {
      count += voices.length
    }

    return count
  }

  return {
    play,
    hover,
    setEnabled,
    unlock,
    dispose,
    inspect: () => ({
      contextCreated: buses !== undefined,
      fetched: rawBytes.size,
      decoded: buffers.size,
      waiting: waiting.size,
      active: activeVoices(),
    }),
  }
}

export const SoundPreferenceKey = "forkdeck.sound"

export const parseSoundPreference = (stored: string | null | undefined): boolean => stored !== "false"

const fetchSample = (base: string) => (sample: SampleId) =>
  Effect.gen(function* fetchSampleBytes() {
    const client = yield* HttpClient.HttpClient
    const response = yield* client.get(audioUrl(base, sample))

    if (response.status < 200 || response.status >= 300) {
      return Option.none<ArrayBuffer>()
    }

    return Option.some(yield* response.arrayBuffer)
  }).pipe(
    Effect.orElseSucceed(() => Option.none<ArrayBuffer>()),
    Effect.provide(FetchHttpClient.layer)
  )

const userActivated = (): boolean => {
  const activation: UserActivation | undefined = globalThis.navigator?.userActivation

  return activation?.hasBeenActive ?? false
}

export const browserPlatform = (base: string): AudioPlatform => ({
  createContext: "AudioContext" in globalThis ? () => new AudioContext() : null,
  resume: (ctx) => Effect.ignore(Effect.tryPromise(() => ctx.resume())),
  decode: (ctx, bytes) => Effect.option(Effect.tryPromise(() => ctx.decodeAudioData(bytes.slice(0, bytes.byteLength)))),
  fetchSample: fetchSample(base),
  gestures: globalThis.window,
  hasBeenActive: userActivated,
  now: () => globalThis.performance.now(),
})

const readPreference = (): boolean => {
  try {
    return parseSoundPreference(globalThis.localStorage?.getItem(SoundPreferenceKey))
  } catch {
    return true
  }
}

const writePreference = (enabled: boolean): boolean => {
  try {
    globalThis.localStorage?.setItem(SoundPreferenceKey, String(enabled))

    return true
  } catch {
    return false
  }
}

export class SoundEngine extends Context.Service<
  SoundEngine,
  {
    readonly play: (cues: readonly ScheduledCue[]) => Effect.Effect<void>
    readonly hover: Effect.Effect<void>
    readonly setEnabled: (enabled: boolean) => Effect.Effect<void>
    readonly loadEnabled: Effect.Effect<boolean>
    readonly saveEnabled: (enabled: boolean) => Effect.Effect<void>
  }
>()("@forkscript-website/forkdeck-web/SoundEngine") {
  static readonly layerBrowser = (base: string): Layer.Layer<SoundEngine> =>
    Layer.effect(
      SoundEngine,
      Effect.acquireRelease(
        Effect.sync(() =>
          globalThis.window === undefined ? undefined : makeTableAudio(browserPlatform(base), readPreference())
        ),
        (audio) =>
          Effect.sync(() => {
            audio?.dispose()
          })
      ).pipe(
        Effect.map((audio) =>
          SoundEngine.of({
            play: (cues) =>
              Effect.sync(() => {
                audio?.play(cues)
              }),
            hover: Effect.sync(() => {
              audio?.hover()
            }),
            setEnabled: (enabled) =>
              Effect.sync(() => {
                audio?.setEnabled(enabled)
              }),
            loadEnabled: Effect.sync(readPreference),
            saveEnabled: (enabled) =>
              Effect.sync(() => {
                writePreference(enabled)
              }),
          })
        )
      )
    )

  static readonly layerNoop: Layer.Layer<SoundEngine> = Layer.succeed(
    SoundEngine,
    SoundEngine.of({
      play: () => Effect.void,
      hover: Effect.void,
      setEnabled: () => Effect.void,
      loadEnabled: Effect.succeed(true),
      saveEnabled: () => Effect.void,
    })
  )
}
