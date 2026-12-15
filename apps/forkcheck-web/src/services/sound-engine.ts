import { Context, Effect, Layer } from "effect"

import { roomTaps, samplesFor, sequence, stepCooldown, wetReturn } from "#domain/sound-patches"
import type { Sound } from "#domain/sound-patches"

const lowpass = (ctx: BaseAudioContext, hz: number) => {
  const node = ctx.createBiquadFilter()
  node.type = "lowpass"
  node.frequency.value = hz
  node.Q.value = -3

  return node
}

const room = (ctx: BaseAudioContext) => {
  const input = ctx.createGain()
  const wet = ctx.createGain()
  const master = ctx.createGain()
  const damper = lowpass(ctx, 4800)
  const compressor = ctx.createDynamicsCompressor()
  compressor.threshold.value = -18
  compressor.knee.value = 12
  compressor.ratio.value = 2.4
  compressor.attack.value = 0.002
  compressor.release.value = 0.062
  master.gain.value = 0.76
  wet.gain.value = wetReturn / Math.sqrt(roomTaps.length)
  input.connect(compressor)
  damper.connect(wet).connect(compressor)
  compressor.connect(master).connect(ctx.destination)

  for (const [ms, pan] of roomTaps) {
    const delay = ctx.createDelay(0.025)
    delay.delayTime.value = ms / 1000
    const panner = ctx.createStereoPanner()
    panner.pan.value = pan
    input.connect(delay).connect(panner).connect(damper)
  }

  return { input, master }
}

export const createMixer = (ctx: BaseAudioContext) => {
  const { input, master } = room(ctx)
  const warm = lowpass(ctx, 2200)
  const damped = lowpass(ctx, 680)
  warm.connect(input)
  damped.connect(input)
  const output = { step: input, fork: input, violation: damped, verified: warm }
  const jitter = sequence(51_029)
  const bank = new Map<Sound, AudioBuffer>()
  let lastStep = -1

  const play = (cue: Sound) => {
    const at = ctx.currentTime

    if (cue === "step") {
      if (at - lastStep < stepCooldown) {
        return
      }

      lastStep = at
    }

    let buffer = bank.get(cue)

    if (buffer === undefined) {
      const samples = samplesFor(cue, ctx.sampleRate)
      buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate)
      buffer.copyToChannel(samples, 0)
      bank.set(cue, buffer)
    }

    const voice = ctx.createBufferSource()
    voice.buffer = buffer
    voice.playbackRate.value = cue === "step" ? 0.97 + 0.06 * jitter() : 1
    voice.connect(output[cue])
    voice.addEventListener(
      "ended",
      () => {
        voice.disconnect()
      },
      { once: true }
    )
    voice.start(at)
  }

  const mute = (muted: boolean) => {
    const now = ctx.currentTime
    master.gain.cancelAndHoldAtTime(now)
    master.gain.linearRampToValueAtTime(muted ? 0 : 0.76, now + 0.005)
  }

  return { play, mute }
}

interface Instrument {
  readonly play: (cue: Sound) => Effect.Effect<void>
  readonly setEnabled: (enabled: boolean) => Effect.Effect<void>
}

const install = Effect.fn("SoundEngine.install")(function* installInstrument() {
  let context: AudioContext | undefined
  let mixer: ReturnType<typeof createMixer> | undefined
  let enabled = true
  const run = Effect.runForkWith(yield* Effect.context())
  const gestures = globalThis.window

  const unlock = (event: Event) => {
    if (!event.isTrusted || !("AudioContext" in globalThis)) {
      return
    }

    try {
      if (context === undefined || context.state === "closed") {
        context = new AudioContext({ latencyHint: "interactive" })
        mixer = createMixer(context)
        mixer.mute(!enabled)
      }

      if (context.state === "suspended") {
        const suspended = context
        run(Effect.ignore(Effect.tryPromise(() => suspended.resume())))
      }
    } catch {
      mixer = undefined
    }
  }

  yield* Effect.acquireRelease(
    Effect.sync(() => {
      gestures.addEventListener("pointerdown", unlock, { capture: true, passive: true })
      gestures.addEventListener("keydown", unlock, { capture: true, passive: true })
    }),
    () =>
      Effect.suspend(() => {
        gestures.removeEventListener("pointerdown", unlock, true)
        gestures.removeEventListener("keydown", unlock, true)
        const current = context

        return current === undefined || current.state === "closed"
          ? Effect.void
          : Effect.ignore(Effect.tryPromise(() => current.close()))
      })
  )

  return {
    play: (cue) =>
      Effect.sync(() => {
        if (enabled) {
          mixer?.play(cue)
        }
      }),
    setEnabled: (next) =>
      Effect.sync(() => {
        enabled = next
        mixer?.mute(!next)
      }),
  } satisfies Instrument
})

export class SoundEngine extends Context.Service<SoundEngine, Instrument>()(
  "@forkscript-website/forkcheck-web/SoundEngine"
) {
  static readonly layerBrowser: Layer.Layer<SoundEngine> = Layer.effect(SoundEngine, install())
  static readonly layerNoop = Layer.succeed(
    SoundEngine,
    SoundEngine.of({ play: () => Effect.void, setEnabled: () => Effect.void })
  )
}
