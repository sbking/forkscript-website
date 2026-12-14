import { Context, Effect, Layer } from "effect"

import { hoverCooldown, patches, polyphony, roomTaps, sequence, stealTime, wetReturn } from "#domain/sound-patches"
import type { Part } from "#domain/sound-patches"
import type { ScheduledCue, SoundCue } from "#domain/sound-score"

export const SoundPreferenceKey = "forkdeck.sound"

export const parseSoundPreference = (stored: string | null | undefined) => stored !== "false"

const readPreference = () => {
  try {
    return parseSoundPreference(globalThis.localStorage?.getItem(SoundPreferenceKey))
  } catch {
    return true
  }
}

const writePreference = (enabled: boolean) => {
  try {
    globalThis.localStorage?.setItem(SoundPreferenceKey, String(enabled))

    return true
  } catch {
    return false
  }
}

const filter = (ctx: BaseAudioContext, type: BiquadFilterType, hz: number) => {
  const node = ctx.createBiquadFilter()
  node.type = type
  node.frequency.value = Math.min(hz, ctx.sampleRate * 0.47)
  node.Q.value = -3

  return node
}

const buildRoom = (ctx: BaseAudioContext) => {
  const dry = ctx.createGain()
  const wet = ctx.createGain()
  const master = ctx.createGain()
  const damper = filter(ctx, "lowpass", 5200)
  const compressor = ctx.createDynamicsCompressor()
  compressor.threshold.value = -15
  compressor.knee.value = 12
  compressor.ratio.value = 3.5
  compressor.attack.value = 0.002
  compressor.release.value = 0.085
  master.gain.value = 0.78
  wet.gain.value = wetReturn
  dry.connect(compressor)
  damper.connect(wet).connect(compressor)
  compressor.connect(master).connect(ctx.destination)

  for (const [ms, pan] of roomTaps) {
    const delay = ctx.createDelay(0.03)
    const panner = ctx.createStereoPanner()
    const level = ctx.createGain()
    delay.delayTime.value = ms / 1000
    panner.pan.value = pan
    level.gain.value = 1 / Math.sqrt(roomTaps.length)
    dry.connect(delay).connect(panner).connect(level).connect(damper)
  }

  return { dry, master }
}

const noiseBank = (ctx: BaseAudioContext) => {
  const noise = sequence(0x5_ea_17)
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.26), ctx.sampleRate)
  const samples = buffer.getChannelData(0)

  for (let i = 0; i < samples.length; i += 1) {
    samples[i] = 2 * noise() - 1
  }

  return buffer
}

interface Studio {
  readonly ctx: BaseAudioContext
  readonly noise: AudioBuffer
  readonly jitter: () => number
}

const synthesize = (studio: Studio, part: Part, start: number, output: AudioNode, variation: number) => {
  const { ctx, noise, jitter } = studio
  const at = start + part.offset / 1000
  const peak = at + part.attack / 1000
  const end = peak + part.decay / 1000
  const envelope = ctx.createGain()
  envelope.gain.setValueAtTime(0, at)
  envelope.gain.linearRampToValueAtTime(part.gain, peak)
  envelope.gain.exponentialRampToValueAtTime(part.gain * 0.001, end)
  envelope.gain.linearRampToValueAtTime(0, end + 0.002)
  envelope.connect(output)

  if (part.source === "noise") {
    const source = ctx.createBufferSource()
    source.buffer = noise
    source.playbackRate.value = variation
    source
      .connect(filter(ctx, "highpass", part.low * variation))
      .connect(filter(ctx, "lowpass", part.high * variation))
      .connect(envelope)
    source.start(at, jitter() * 0.14)
    source.stop(end + 0.003)

    return source
  }

  const source = ctx.createOscillator()
  source.frequency.setValueAtTime(part.from * variation, at)
  source.frequency.exponentialRampToValueAtTime(part.to * variation, at + part.sweep / 1000)
  source.connect(filter(ctx, "lowpass", part.cutoff)).connect(envelope)
  source.start(at)
  source.stop(end + 0.003)

  return source
}

interface Voice {
  readonly level: GainNode
  readonly sources: Set<AudioScheduledSourceNode>
}

const fade = (voice: Voice, at: number) => {
  const finish = at + stealTime
  voice.level.gain.setValueAtTime(voice.level.gain.value, at)
  voice.level.gain.linearRampToValueAtTime(0, finish)

  for (const source of voice.sources) {
    source.stop(finish)
  }
}

export const createTableMixer = (ctx: BaseAudioContext) => {
  const { dry, master } = buildRoom(ctx)
  const studio = { ctx, noise: noiseBank(ctx), jitter: sequence(0x5_c0_de) }
  const voices = new Set<Voice>()
  let lastBrush = -1

  const retire = (voice: Voice) => {
    fade(voice, ctx.currentTime)
    voices.delete(voice)
  }

  const schedule = (cue: SoundCue, at: number, gain = 1) => {
    if (cue === "card-hover") {
      if (at - lastBrush < hoverCooldown) {
        return
      }

      lastBrush = at
    }

    const oldest = voices.values().next().value

    if (voices.size >= polyphony && oldest !== undefined) {
      retire(oldest)
    }

    const level = ctx.createGain()
    level.gain.value = gain
    level.connect(dry)
    const voice: Voice = { level, sources: new Set() }
    voices.add(voice)
    const variation = cue === "win" ? 1 : 0.97 + studio.jitter() * 0.06

    for (const part of patches[cue]) {
      const source = synthesize(studio, part, at, level, variation)
      voice.sources.add(source)
      source.addEventListener(
        "ended",
        () => {
          voice.sources.delete(source)
          source.disconnect()

          if (voice.sources.size === 0) {
            level.disconnect()
            voices.delete(voice)
          }
        },
        { once: true }
      )
    }
  }

  const setEnabled = (enabled: boolean) => {
    if (!enabled) {
      for (const voice of voices) {
        retire(voice)
      }
    }

    const at = ctx.currentTime
    master.gain.cancelAndHoldAtTime(at)
    master.gain.linearRampToValueAtTime(enabled ? 0.78 : 0, at + stealTime)
  }

  return { schedule, setEnabled }
}

interface TableAudio {
  readonly play: (cues: readonly ScheduledCue[]) => Effect.Effect<void>
  readonly hover: Effect.Effect<void>
  readonly setEnabled: (enabled: boolean) => Effect.Effect<void>
  readonly loadEnabled: Effect.Effect<boolean>
  readonly saveEnabled: (enabled: boolean) => Effect.Effect<void>
}

const installAudio = Effect.fn("SoundEngine.install")(function* installAudio() {
  let ctx: AudioContext | undefined
  let mixer: ReturnType<typeof createTableMixer> | undefined
  let enabled = readPreference()
  const gestures = globalThis.window
  const run = Effect.runForkWith(yield* Effect.context())

  const unlock = (event: Event) => {
    if (!event.isTrusted || !("AudioContext" in globalThis)) {
      return
    }

    try {
      if (ctx === undefined || ctx.state === "closed") {
        ctx = new AudioContext({ latencyHint: "interactive" })
        mixer = createTableMixer(ctx)

        if (!enabled) {
          mixer.setEnabled(false)
        }
      }

      if (ctx.state === "suspended") {
        const suspended = ctx
        run(Effect.ignore(Effect.tryPromise(() => suspended.resume())))
      }
    } catch {
      mixer = undefined
    }
  }

  yield* Effect.acquireRelease(
    Effect.sync(() => {
      gestures?.addEventListener("pointerdown", unlock, { capture: true, passive: true })
      gestures?.addEventListener("keydown", unlock, { capture: true, passive: true })
    }),
    () =>
      Effect.suspend(() => {
        gestures?.removeEventListener("pointerdown", unlock, true)
        gestures?.removeEventListener("keydown", unlock, true)
        const current = ctx

        return current === undefined || current.state === "closed"
          ? Effect.void
          : Effect.ignore(Effect.tryPromise(() => current.close()))
      })
  )

  return {
    play: (cues) =>
      Effect.sync(() => {
        if (!enabled || mixer === undefined || ctx === undefined) {
          return
        }

        const now = ctx.currentTime

        for (const part of cues) {
          mixer.schedule(part.cue, now + part.delayMs / 1000, part.gain)
        }
      }),
    hover: Effect.sync(() => {
      if (enabled && ctx?.state === "running") {
        mixer?.schedule("card-hover", ctx.currentTime)
      }
    }),
    setEnabled: (next) =>
      Effect.sync(() => {
        if (enabled !== next) {
          enabled = next
          mixer?.setEnabled(next)
        }
      }),
    loadEnabled: Effect.sync(readPreference),
    saveEnabled: (next) =>
      Effect.sync(() => {
        writePreference(next)
      }),
  } satisfies TableAudio
})

export class SoundEngine extends Context.Service<SoundEngine, TableAudio>()(
  "@forkscript-website/forkdeck-web/SoundEngine"
) {
  static readonly layerBrowser: Layer.Layer<SoundEngine> = Layer.effect(SoundEngine, installAudio())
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
