import { Context, Effect, Fiber, Function, Layer, Schema } from "effect"

import { fallbackLayers } from "./foley-score.ts"
import type { SampleId } from "./sound-choreography.ts"
import { CueSamples, SampleIds } from "./sound-choreography.ts"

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

export const SoundCueSchema = Schema.Literals(SoundCues)

export type SoundCue = typeof SoundCueSchema.Type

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

export type SampleStore = (sample: SampleId, buffer: AudioBuffer) => void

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

export const admitVoice = <V extends { readonly endsAt: number }>(
  group: VoiceGroup,
  voices: readonly V[],
  next: V,
  now: number
) => {
  const playing = voices.filter((current) => current.endsAt > now)
  playing.push(next)
  const excess = Math.max(0, playing.length - GroupVoiceCap[group])

  return { fade: playing.slice(0, excess), active: playing.slice(excess) }
}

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
  host.gestures?.addEventListener("pointerup", unlock, { capture: true, passive: true })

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
    const update = admitVoice(group, active.get(group) ?? [], admitted, now)

    for (const fading of update.fade) {
      choke(fading, now)
    }

    active.set(group, update.active)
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

    for (const layer of fallbackLayers(voicePlan.cue, arg)) {
      switch (layer.kind) {
        case "knock": {
          score.knock(...layer.parameters)

          break
        }

        case "ring": {
          score.ring(...layer.parameters)

          break
        }

        case "grain": {
          score.grain(...layer.parameters)

          break
        }

        case "rub": {
          score.rub(...layer.parameters)

          break
        }

        default: {
          return Function.absurd<never>(layer)
        }
      }
    }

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
    host.gestures?.removeEventListener("pointerup", unlock, { capture: true })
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

const browserHost = (load: EngineHost["load"]): EngineHost => ({
  createContext: () => {
    const Ctor = audioContextClass()

    const activation: UserActivation | undefined = navigator.userActivation

    if (Ctor === undefined || (activation !== undefined && !activation.hasBeenActive)) {
      return null
    }

    return new Ctor()
  },
  gestures: gestureTarget(),
  load,
})

export class SoundEngine extends Context.Service<
  SoundEngine,
  {
    readonly play: (cue: SoundCue, arg?: number) => Effect.Effect<void>
  }
>()("@forkscript-website/forkgame-web/SoundEngine") {
  static readonly layerBrowser = (load: EngineHost["load"]): Layer.Layer<SoundEngine> =>
    Layer.effect(
      SoundEngine,
      Effect.acquireRelease(
        Effect.sync(() => (gestureTarget() === undefined ? undefined : makeHybridEngine(browserHost(load)))),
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
