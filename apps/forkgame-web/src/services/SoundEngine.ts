/* oxlint-disable no-redeclare -- a Schema shares its name with the type it decodes to, as across ForkGame */
import { Context, Effect, Fiber, Layer, Option, Schema } from "effect"
import { FetchHttpClient, HttpClient } from "effect/http"

import type { SampleId } from "./SoundChoreography.ts"
import { CueSamples, SampleIds } from "./SoundChoreography.ts"

export const SoundCues = [
  "step",
  "wait",
  "bump",
  "push",
  "clunk",
  "switchOn",
  "switchOff",
  "door",
  "crumble",
  "laser",
  "pit",
  "sentinel",
  "timeout",
  "foresight",
  "unwinnable",
  "unknown",
  "ghosts",
  "rewind",
  "forward",
  "seal",
  "wake",
  "win",
  "tick",
  "deny",
  "paint",
] as const

export const SoundCue = Schema.Literals(SoundCues)

export type SoundCue = typeof SoundCue.Type

export type VoiceGroup = "footfall" | "impact" | "mechanism" | "timeline" | "verdict" | "insight" | "ui"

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
  step: voice("footfall", 0.92, 0.025, 260),
  wait: voice("footfall", 0.9, 0.012, 360),
  bump: voice("impact", 0.95, 0.02, 300),
  push: voice("impact", 1, 0.018, 300),
  clunk: voice("impact", 1, 0.02, 300),
  switchOn: voice("mechanism", 0.95, 0.012, 0),
  switchOff: voice("mechanism", 0.95, 0.012, 0),
  door: voice("mechanism", 1, 0.008, 0),
  crumble: voice("impact", 1, 0.02, 0),
  laser: voice("verdict", 1, 0, 0),
  pit: voice("verdict", 1, 0, 0),
  sentinel: voice("verdict", 1, 0.008, 0),
  timeout: voice("verdict", 1, 0, 0),
  win: voice("verdict", 1, 0, 0),
  foresight: voice("insight", 0.95, 0, 0),
  unwinnable: voice("insight", 0.95, 0, 0),
  unknown: voice("insight", 0.95, 0, 0),
  ghosts: voice("insight", 0.95, 0, 0),
  seal: voice("insight", 1, 0, 0),
  wake: voice("insight", 1, 0, 0),
  rewind: voice("timeline", 0.95, 0.015, 420),
  forward: voice("timeline", 0.95, 0.015, 420),
  tick: voice("ui", 0.9, 0.02, 140),
  deny: voice("ui", 0.95, 0.015, 200),
  paint: voice("ui", 0.9, 0.03, 140),
} satisfies Record<SoundCue, CueVoice>

export const GroupVoiceCap = {
  footfall: 3,
  impact: 3,
  mechanism: 4,
  timeline: 1,
  verdict: 2,
  insight: 2,
  ui: 3,
} satisfies Record<VoiceGroup, number>

export const MaxStreak = 6

export interface VoicePlan {
  readonly cue: SoundCue
  readonly sample: SampleId
  readonly rate: number
  readonly gain: number
  readonly group: VoiceGroup
  readonly streak: number
}

export const seededRandom = (seed: number): (() => number) => {
  let state = Math.abs(Math.floor(seed)) % 4_294_967_296

  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296

    return state / 4_294_967_296
  }
}

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value))

const streakFamily = (cue: SoundCue): string => (CueVoices[cue].group === "timeline" ? "timeline" : cue)

const foresightRate = (moves: number): number => clamp(1.06 - 0.008 * (moves - 3), 0.94, 1.06)

const pickSample = (cue: SoundCue, arg: number | undefined, previous: SampleId | undefined, random: () => number) => {
  const set = CueSamples[cue]

  if (cue === "door") {
    return arg === 0 ? "door-close" : "door-open"
  }

  const fresh = set.length > 1 ? set.filter((sample) => sample !== previous) : set

  return fresh[Math.floor(random() * fresh.length)] ?? set[0] ?? "tick"
}

const repeatVoicing = (cue: SoundCue, streak: number, rate: number, gain: number) => {
  if (CueVoices[cue].group === "timeline") {
    const lift = cue === "rewind" ? 0.016 : 0.01

    return { rate: rate * (1 + lift * streak), gain: gain * Math.max(0.7, 1 - 0.055 * streak) }
  }

  return { rate, gain: streak > 0 ? gain * Math.max(0.72, 1 - 0.06 * streak) : gain }
}

export const makeVoicePlanner = (random: () => number) => {
  const lastAt = new Map<string, { readonly atMs: number; readonly streak: number }>()
  const lastSample = new Map<SoundCue, SampleId>()

  return (cue: SoundCue, arg: number | undefined, nowMs: number): VoicePlan => {
    const spec = CueVoices[cue]
    const family = streakFamily(cue)
    const previous = lastAt.get(family)
    const repeating = previous !== undefined && spec.streakMs > 0 && nowMs - previous.atMs < spec.streakMs
    const streak = repeating ? Math.min(previous.streak + 1, MaxStreak) : 0
    const sample = pickSample(cue, arg, lastSample.get(cue), random)
    const jittered = 1 + (random() * 2 - 1) * spec.jitter
    const base = cue === "foresight" && arg !== undefined ? foresightRate(arg) : jittered
    const voiced = repeatVoicing(cue, streak, base, spec.gain)
    lastAt.set(family, { atMs: nowMs, streak })
    lastSample.set(cue, sample)

    return { cue, sample, rate: voiced.rate, gain: voiced.gain, group: spec.group, streak }
  }
}

export const audioUrl = (base: string, sample: SampleId): string =>
  `${base.endsWith("/") ? base : `${base}/`}audio/${sample}.ogg`

export const BankVersion = "forkgame-foley-1"

const PriorityLoads: readonly SampleId[] = [
  "step-0",
  "step-1",
  "step-2",
  "step-3",
  "bump",
  "push-0",
  "push-1",
  "push-2",
  "rewind-0",
  "rewind-1",
  "forward-0",
  "forward-1",
  "tick",
  "deny",
  "wait",
  "clunk",
]

export const BankLoadOrder: readonly SampleId[] = [
  ...PriorityLoads,
  ...SampleIds.filter((sample) => !PriorityLoads.includes(sample)),
]

const loadSample = Effect.fn("SoundEngine.loadSample")(function* loadSample(ctx: AudioContext, url: string) {
  const client = yield* HttpClient.HttpClient
  const response = yield* client.get(url)

  if (response.status < 200 || response.status >= 300) {
    return Option.none<AudioBuffer>()
  }

  const data = yield* response.arrayBuffer

  return yield* Effect.option(Effect.tryPromise(() => ctx.decodeAudioData(data)))
})

export type SampleStore = (sample: SampleId, buffer: AudioBuffer) => void

export const loadBank = Effect.fn("SoundEngine.loadBank")(function* loadBank(
  ctx: AudioContext,
  base: string,
  store: SampleStore
) {
  yield* Effect.forEach(
    BankLoadOrder,
    (sample) =>
      loadSample(ctx, `${audioUrl(base, sample)}?v=${BankVersion}`).pipe(
        Effect.option,
        Effect.map(Option.flatten),
        Effect.tap((decoded) =>
          Effect.sync(() => {
            if (Option.isSome(decoded)) {
              store(sample, decoded.value)
            }
          })
        )
      ),
    { concurrency: 4, discard: true }
  )
})

export interface EngineHost {
  readonly createContext: () => AudioContext | null
  readonly gestures: EventTarget | undefined
  readonly load: (ctx: AudioContext, store: SampleStore) => Effect.Effect<void>
}

interface Buses {
  readonly ctx: AudioContext
  readonly master: GainNode
  readonly foley: GainNode
  readonly upper: GainNode
  readonly noise: AudioBuffer
}

interface ActiveVoice {
  readonly amp: GainNode
  readonly sources: readonly AudioScheduledSourceNode[]
  readonly endsAt: number
}

export const MasterGain = 0.9

export const MasterLowpassHz = 16_000

const DuckGain = 0.71

const ChokeSec = 0.035

const makeNoise = (ctx: AudioContext): AudioBuffer => {
  const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
  const channel = buffer.getChannelData(0)
  const random = seededRandom(0x0f_0e_a5_e1)

  for (let i = 0; i < channel.length; i += 1) {
    channel[i] = random() * 2 - 1
  }

  return buffer
}

const makeBuses = (ctx: AudioContext): Buses => {
  const master = ctx.createGain()
  master.gain.setValueAtTime(0, ctx.currentTime)
  master.gain.linearRampToValueAtTime(MasterGain, ctx.currentTime + 0.02)
  const air = ctx.createBiquadFilter()
  air.type = "lowpass"
  air.frequency.value = MasterLowpassHz
  air.Q.value = 0.5
  const glue = ctx.createDynamicsCompressor()
  glue.threshold.value = -14
  glue.knee.value = 18
  glue.ratio.value = 2.2
  glue.attack.value = 0.003
  glue.release.value = 0.18
  master.connect(air).connect(glue).connect(ctx.destination)
  const foley = ctx.createGain()
  const upper = ctx.createGain()
  foley.connect(master)
  upper.connect(master)

  return { ctx, master, foley, upper, noise: makeNoise(ctx) }
}

const envelope = (param: AudioParam, at: number, peak: number, attack: number, decay: number) => {
  param.setValueAtTime(0.0001, at)
  param.linearRampToValueAtTime(peak, at + attack)
  param.exponentialRampToValueAtTime(0.0001, at + attack + decay)
}

const makeFallback = (buses: Buses, out: GainNode, start: number, random: () => number) => {
  const { ctx, noise } = buses
  const sources: AudioScheduledSourceNode[] = []
  let endsAt = start

  const finish = (source: AudioScheduledSourceNode, at: number, length: number) => {
    source.start(at)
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
    finish(osc, when, decay + 0.0015)
  }

  const ring = (at: number, hz: number, decay: number, gain: number, attack = 0.001) => {
    const when = start + at
    const osc = ctx.createOscillator()
    const amp = ctx.createGain()
    osc.frequency.value = hz
    envelope(amp.gain, when, gain, attack, decay)
    osc.connect(amp).connect(out)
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
    source.start(when, random() * 0.9)
    source.stop(when + decay + 0.02)
    sources.push(source)
    endsAt = Math.max(endsAt, when + decay + 0.02)
  }

  const rub = (at: number, length: number, lowHz: number, highHz: number, gain: number, swell: boolean) => {
    const when = start + at
    const source = ctx.createBufferSource()
    const band = ctx.createBiquadFilter()
    const amp = ctx.createGain()
    const center = Math.sqrt(lowHz * highHz)
    source.buffer = noise
    source.loop = true
    band.type = "bandpass"
    band.frequency.value = center
    band.Q.value = clamp(center / (highHz - lowHz), 0.4, 6)
    amp.gain.setValueAtTime(0.0001, when)

    if (swell) {
      amp.gain.exponentialRampToValueAtTime(gain, when + length)
      amp.gain.exponentialRampToValueAtTime(0.0001, when + length + 0.03)
    } else {
      amp.gain.linearRampToValueAtTime(gain, when + 0.006)
      amp.gain.exponentialRampToValueAtTime(0.0001, when + length)
    }

    source.connect(band).connect(amp).connect(out)
    source.start(when, random() * 0.5)
    source.stop(when + length + 0.05)
    sources.push(source)
    endsAt = Math.max(endsAt, when + length + 0.05)
  }

  return { knock, ring, grain, rub, sources, endsAt: () => endsAt }
}

type Fallback = ReturnType<typeof makeFallback>

const ratchet = (f: Fallback, from: number, until: number, gap: number, growth: number, gain: number) => {
  let at = from
  let step = gap

  while (at < until) {
    f.grain(at, 3600, 10_500, 0.004, gain)
    at += step
    step *= growth
  }
}

const fallbackScore = {
  step: (f) => {
    f.knock(0, 120, 72, 0.05, 0.5)
    f.grain(0, 1800, 5200, 0.012, 0.16)
    f.knock(0.02, 180, 120, 0.025, 0.14)
  },
  wait: (f) => {
    f.grain(0, 3600, 10_000, 0.01, 0.22)
    f.ring(0, 3150, 0.008, 0.05)
    f.grain(0.15, 3100, 8600, 0.01, 0.16)
    f.ring(0.15, 2710, 0.008, 0.04)
  },
  bump: (f) => {
    f.knock(0, 104, 64, 0.08, 0.6)
    f.grain(0, 300, 1700, 0.03, 0.26)
  },
  push: (f) => {
    f.rub(0, 0.15, 220, 3000, 0.16, false)
    f.knock(0.15, 118, 58, 0.1, 0.62)
    f.grain(0.15, 900, 2200, 0.03, 0.22)
  },
  clunk: (f) => {
    f.knock(0, 96, 54, 0.12, 0.62)
    f.grain(0, 500, 1800, 0.03, 0.26)

    for (const [i, at] of [0.032, 0.058, 0.081, 0.104].entries()) {
      f.ring(at, 2980 + 140 * i, 0.006, 0.04 / (i + 1))
    }
  },
  switchOn: (f) => {
    f.grain(0, 3000, 9500, 0.008, 0.32)
    f.knock(0, 210, 140, 0.03, 0.22)
    f.grain(0.0085, 4200, 11_000, 0.005, 0.18)
    f.ring(0.009, 987.77, 0.15, 0.045)
    f.ring(0.009, 1975.5, 0.11, 0.02)
  },
  switchOff: (f) => {
    f.grain(0, 2200, 6800, 0.009, 0.28)
    f.knock(0, 180, 150, 0.025, 0.14)
    f.ring(0.006, 880, 0.09, 0.03)
  },
  door: (f, arg) => {
    f.grain(0, 1800, 6200, 0.012, 0.14)
    f.rub(0, 0.3, 150, 2400, 0.14, true)
    f.knock(0.3, arg === 0 ? 92 : 104, 46, 0.18, 0.68)
    f.grain(0.3025, 2600, 8800, 0.01, arg === 0 ? 0.2 : 0.15)
  },
  crumble: (f) => {
    f.grain(0, 900, 9000, 0.02, 0.36)
    f.knock(0, 180, 110, 0.05, 0.28)

    for (let i = 0; i < 10; i += 1) {
      f.grain(0.02 + 0.05 * i, 2300, 6100, 0.008, 0.16 * Math.exp(-0.25 * i))
    }
  },
  laser: (f) => {
    f.grain(0, 2600, 9800, 0.008, 0.28)
    f.knock(0.003, 450, 330, 0.16, 0.22)
    f.rub(0, 0.15, 2800, 7400, 0.05, false)
    f.knock(0.004, 86, 48, 0.2, 0.46)
  },
  pit: (f) => {
    f.knock(0, 150, 96, 0.06, 0.38)
    f.ring(0.002, 148, 0.25, 0.12, 0.003)
    f.rub(0, 0.42, 500, 4200, 0.07, true)
    f.knock(0.43, 78, 42, 0.2, 0.36)
  },
  sentinel: (f) => {
    for (const [i, at] of [0, 0.012, 0.022, 0.03, 0.037].entries()) {
      f.grain(at, 3000, 9000, 0.005, 0.1 + 0.03 * i)
    }

    f.grain(0.045, 1500, 9000, 0.015, 0.42)
    f.knock(0.045, 128, 72, 0.09, 0.46)
    f.ring(0.0455, 1310, 0.06, 0.05)
    f.ring(0.0455, 2240, 0.042, 0.04)
  },
  timeout: (f) => {
    for (const [i, at] of [0, 0.07, 0.155, 0.259, 0.385, 0.539].entries()) {
      f.grain(at, 3000, 9000, 0.008, 0.18 * Math.exp(-0.18 * i))
    }

    f.ring(0.68, 146.8, 0.45, 0.16, 0.0025)
    f.ring(0.68, 73.4, 0.6, 0.09, 0.0025)
    f.ring(0.68, 173.7, 0.32, 0.06, 0.0025)
    f.ring(0.68, 293.6, 0.18, 0.04, 0.0025)
  },
  rewind: (f) => {
    f.grain(0, 2400, 8200, 0.01, 0.1)
    f.rub(0, 0.186, 1300, 9800, 0.12, true)
    ratchet(f, 0.012, 0.17, 0.011, 1.16, 0.05)
    f.grain(0.186, 2200, 9000, 0.012, 0.32)
    f.knock(0.186, 220, 150, 0.03, 0.22)
  },
  forward: (f) => {
    f.grain(0, 2600, 10_000, 0.012, 0.32)
    f.knock(0, 240, 170, 0.025, 0.18)
    f.rub(0, 0.19, 1500, 10_500, 0.08, false)
    ratchet(f, 0.02, 0.16, 0.016, 1.22, 0.04)
    f.grain(0.188, 3800, 10_500, 0.006, 0.07)
  },
  foresight: (f) => {
    for (const [i, hz] of [987.77, 1174.66, 1479.98, 1760, 2349.32].entries()) {
      f.ring(i * 0.048, hz, 1.1, 0.06 * (1 - 0.07 * i), 0.0008)
      f.ring(i * 0.048, hz * 2.32, 0.5, 0.015, 0.0008)
    }
  },
  unwinnable: (f) => {
    f.knock(0, 196, 150, 0.06, 0.42)
    f.grain(0, 400, 2400, 0.02, 0.18)
    f.knock(0.14, 164.8, 130, 0.06, 0.36)
    f.grain(0.14, 380, 2200, 0.02, 0.15)
  },
  unknown: (f) => {
    f.ring(0, 880, 0.28, 0.1, 0.002)
    f.ring(0, 1760, 0.15, 0.035, 0.002)
    f.ring(0.13, 1174.66, 0.28, 0.085, 0.002)
    f.ring(0.13, 2349.32, 0.15, 0.03, 0.002)
  },
  ghosts: (f) => {
    f.ring(0, 987.77, 0.4, 0.06, 0.07)
    f.ring(0, 1479.98, 0.4, 0.04, 0.07)
    f.rub(0, 0.3, 1800, 5200, 0.025, false)
  },
  seal: (f) => {
    f.knock(0, 124, 66, 0.1, 0.56)
    f.grain(0, 2400, 8800, 0.012, 0.22)
    f.ring(0.002, 523.25, 0.16, 0.04, 0.002)

    for (const at of [0.2, 0.207, 0.216, 0.228]) {
      f.grain(at, 2600, 6800, 0.004, 0.05)
    }
  },
  wake: (f) => {
    f.grain(0, 2600, 9800, 0.008, 0.26)
    f.grain(0.009, 2600, 9800, 0.008, 0.17)
    f.ring(0.03, 1046.5, 0.9, 0.085)
    f.ring(0.03, 2888, 0.26, 0.01)
    f.ring(0.1, 1567.98, 0.9, 0.07)
  },
  win: (f) => {
    for (const [i, hz] of [261.63, 329.63, 392, 523.25].entries()) {
      f.ring(i * 0.13, hz, 0.62, 0.1 - 0.012 * i, 0.0016)
      f.ring(i * 0.13, hz * 3.93, 0.14, 0.02, 0.0016)
    }

    f.ring(0, 130.81, 0.8, 0.08, 0.003)

    for (const [at, hz] of [
      [0.42, 1567.98],
      [0.5, 2093],
      [0.6, 2637.02],
    ] as const) {
      f.ring(at, hz, 0.9, 0.03, 0.0007)
    }
  },
  tick: (f) => {
    f.grain(0, 3400, 10_500, 0.005, 0.16)
  },
  deny: (f) => {
    f.knock(0, 233, 180, 0.03, 0.28)
    f.grain(0, 300, 2200, 0.012, 0.1)
  },
  paint: (f) => {
    f.knock(0, 210, 150, 0.025, 0.28)
    f.grain(0, 3200, 9500, 0.006, 0.14)
  },
} satisfies Record<SoundCue, (f: Fallback, arg: number | undefined) => void>

const duck = (bus: GainNode, now: number) => {
  bus.gain.cancelScheduledValues(now)
  bus.gain.setValueAtTime(bus.gain.value, now)
  bus.gain.linearRampToValueAtTime(DuckGain, now + 0.015)
  bus.gain.setTargetAtTime(1, now + 0.12, 0.12)
}

export const makeHybridEngine = (host: EngineHost) => {
  const random = seededRandom(0x5f_0d_ca_fe)
  const plan = makeVoicePlanner(random)
  const buffers = new Map<SampleId, AudioBuffer>()
  const active = new Map<VoiceGroup, ActiveVoice[]>()
  let buses: Buses | undefined
  let loader: Fiber.Fiber<void> | undefined
  let closed = false

  const ensure = (): Buses | undefined => {
    if (closed) {
      return undefined
    }

    if (buses === undefined) {
      const ctx = host.createContext()

      if (ctx === null) {
        return undefined
      }

      buses = makeBuses(ctx)
      loader = Effect.runFork(
        host.load(ctx, (sample, buffer) => {
          buffers.set(sample, buffer)
        })
      )
    }

    if (buses.ctx.state === "suspended") {
      void buses.ctx.resume()
    }

    return buses
  }

  const unlock = () => {
    ensure()
  }

  host.gestures?.addEventListener("keydown", unlock, { capture: true, passive: true })
  host.gestures?.addEventListener("pointerdown", unlock, { capture: true, passive: true })

  const choke = (voiceToFade: ActiveVoice, now: number) => {
    const level = voiceToFade.amp.gain
    level.cancelScheduledValues(now)
    level.setValueAtTime(level.value, now)
    level.linearRampToValueAtTime(0, now + ChokeSec)

    for (const source of voiceToFade.sources) {
      try {
        source.stop(now + ChokeSec + 0.005)
      } catch {
        voiceToFade.amp.gain.setValueAtTime(0, now + ChokeSec)
      }
    }
  }

  const admit = (group: VoiceGroup, admitted: ActiveVoice, now: number) => {
    const live = (active.get(group) ?? []).filter((candidate) => candidate.endsAt > now)
    live.push(admitted)

    while (live.length > GroupVoiceCap[group]) {
      const oldest = live.shift()

      if (oldest !== undefined) {
        choke(oldest, now)
      }
    }

    active.set(group, live)
  }

  const playSample = (target: Buses, buffer: AudioBuffer, voicePlan: VoicePlan, bus: GainNode, now: number) => {
    const source = target.ctx.createBufferSource()
    const amp = target.ctx.createGain()
    source.buffer = buffer
    source.playbackRate.value = voicePlan.rate
    amp.gain.value = voicePlan.gain
    source.connect(amp).connect(bus)
    source.addEventListener("ended", () => {
      amp.disconnect()
    })
    source.start(now)

    return { amp, sources: [source], endsAt: now + buffer.duration / voicePlan.rate }
  }

  const playFallback = (target: Buses, voicePlan: VoicePlan, arg: number | undefined, bus: GainNode, now: number) => {
    const amp = target.ctx.createGain()
    amp.gain.value = voicePlan.gain
    amp.connect(bus)
    const score = makeFallback(target, amp, now, random)
    fallbackScore[voicePlan.cue](score, arg)

    return { amp, sources: score.sources, endsAt: score.endsAt() }
  }

  const play = (cue: SoundCue, arg?: number) => {
    const target = ensure()

    if (target === undefined) {
      return
    }

    const now = target.ctx.currentTime
    const voicePlan = plan(cue, arg, now * 1000)
    const upper = voicePlan.group === "verdict" || voicePlan.group === "insight"
    const bus = upper ? target.upper : target.foley

    if (voicePlan.group === "verdict") {
      duck(target.foley, now)
    }

    const buffer = buffers.get(voicePlan.sample)

    try {
      const started =
        buffer === undefined
          ? playFallback(target, voicePlan, arg, bus, now)
          : playSample(target, buffer, voicePlan, bus, now)

      admit(voicePlan.group, started, now)
    } catch {
      buffers.delete(voicePlan.sample)
    }
  }

  const close = Effect.suspend(() => {
    closed = true
    host.gestures?.removeEventListener("keydown", unlock, { capture: true })
    host.gestures?.removeEventListener("pointerdown", unlock, { capture: true })
    const fiber = loader
    const ctx = buses?.ctx
    loader = undefined
    buses = undefined
    buffers.clear()
    active.clear()

    return Effect.andThen(
      fiber === undefined ? Effect.void : Fiber.interrupt(fiber),
      ctx === undefined || ctx.state === "closed" ? Effect.void : Effect.ignore(Effect.tryPromise(() => ctx.close()))
    )
  })

  return { play, close, unlock, loaded: (sample: SampleId) => buffers.has(sample) }
}

const audioContextClass = (): (new () => AudioContext) | undefined => globalThis.AudioContext

const gestureTarget = (): EventTarget | undefined => globalThis.window

const browserHost = (): EngineHost => ({
  createContext: () => {
    const Ctor = audioContextClass()

    const activation: UserActivation | undefined = navigator.userActivation

    if (Ctor === undefined || (activation !== undefined && !activation.hasBeenActive)) {
      return null
    }

    return new Ctor()
  },
  gestures: gestureTarget(),
  load: (ctx, store) => loadBank(ctx, import.meta.env.BASE_URL, store).pipe(Effect.provide(FetchHttpClient.layer)),
})

export class SoundEngine extends Context.Service<
  SoundEngine,
  {
    readonly play: (cue: SoundCue, arg?: number) => Effect.Effect<void>
  }
>()("@forkscript-website/forkgame-web/SoundEngine") {
  static readonly layerBrowser: Layer.Layer<SoundEngine> = Layer.effect(
    SoundEngine,
    Effect.acquireRelease(
      Effect.sync(() => (gestureTarget() === undefined ? undefined : makeHybridEngine(browserHost()))),
      (engine) => (engine === undefined ? Effect.void : engine.close)
    ).pipe(
      Effect.map((engine) =>
        SoundEngine.of({
          play: (cue, arg) => Effect.sync(() => engine?.play(cue, arg)),
        })
      )
    )
  )

  static readonly layerNoop: Layer.Layer<SoundEngine> = Layer.succeed(
    SoundEngine,
    SoundEngine.of({ play: () => Effect.void })
  )
}
