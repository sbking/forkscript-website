import { Mount } from "@effect/ui"
import { Context, Effect, Layer, Queue, Random, Schema, Stream } from "effect"

import { benchSamples } from "./bench-synthesis.ts"
import type { BenchCue } from "./bench-synthesis.ts"

const reflections = [
  { delay: 0.0046, pan: -0.52, level: 0.31 },
  { delay: 0.0081, pan: 0.74, level: 0.26 },
  { delay: 0.0127, pan: 0.35, level: 0.19 },
  { delay: 0.0169, pan: -0.81, level: 0.14 },
  { delay: 0.0233, pan: -0.17, level: 0.1 },
] as const

const cooldown = { relay: 0.048, pulse: 0.031, collision: 0.135, safe: 0.29 } as const

const volume = 0.88

export const benchRoom = (context: BaseAudioContext, output: AudioNode) => {
  const summing = context.createGain()
  const clip = context.createWaveShaper()
  const curve = new Float32Array(4097)

  for (let i = 0; i < curve.length; i += 1) {
    curve[i] = 0.49 * Math.tanh((i / 2048 - 1) / 0.49)
  }

  clip.curve = curve
  summing.connect(clip).connect(output)

  const dry = context.createGain()
  const air = context.createBiquadFilter()
  air.type = "lowpass"
  air.frequency.value = 4500
  air.Q.value = -3
  const wet = context.createGain()
  wet.gain.value = 10 ** (-18 / 20)
  wet.connect(summing)
  dry.connect(summing)
  dry.connect(air)

  for (const reflection of reflections) {
    const delay = context.createDelay(0.025)
    const pan = context.createStereoPanner()
    const tap = context.createGain()
    delay.delayTime.value = reflection.delay
    pan.pan.value = reflection.pan
    tap.gain.value = reflection.level
    air.connect(delay).connect(pan).connect(tap).connect(wet)
  }

  return dry
}

const makeMixer = (context: AudioContext, muted: boolean) => {
  const master = context.createGain()
  const level = master.gain
  level.value = muted ? 0 : volume
  master.connect(context.destination)
  const room = benchRoom(context, master)
  const active = new Set<AudioBufferSourceNode>()
  const previous = new Map<BenchCue, number>()

  const play = (cue: BenchCue, variation: number) => {
    const now = context.currentTime

    if (active.size >= 6 || now - (previous.get(cue) ?? -1) < cooldown[cue]) {
      return
    }

    const samples = benchSamples(cue, context.sampleRate, variation)
    const buffer = context.createBuffer(1, samples.length, context.sampleRate)
    buffer.getChannelData(0).set(samples)
    const voice = context.createBufferSource()
    voice.buffer = buffer
    voice.connect(room)
    active.add(voice)
    previous.set(cue, now)
    voice.addEventListener(
      "ended",
      () => {
        voice.disconnect()
        active.delete(voice)
      },
      { once: true }
    )
    voice.start(now + (cue === "safe" ? 0.032 : 0))
  }

  const fade = (off: boolean) => {
    const now = context.currentTime

    if ("cancelAndHoldAtTime" in level) {
      level.cancelAndHoldAtTime(now)
    } else {
      master.gain.cancelScheduledValues(now)
      master.gain.setValueAtTime(master.gain.value, now)
    }

    level.linearRampToValueAtTime(off ? 0 : volume, now + 0.015)
  }

  return { context, play, fade }
}

const controller = () => {
  let muted = false
  let mixer: ReturnType<typeof makeMixer> | undefined

  const activate = Effect.fn("Bench.activate")(function* activate(node: HTMLElement) {
    const Audio = node.ownerDocument.defaultView?.AudioContext

    if (!Audio || mixer?.context.state === "running") {
      return
    }

    yield* Effect.tryPromise({
      try: () => {
        mixer ??= makeMixer(new Audio({ latencyHint: "interactive" }), muted)

        return mixer.context.resume()
      },
      catch: String,
    }).pipe(Effect.ignore)
  })

  const setMuted = (next: boolean) => {
    if (muted !== next) {
      muted = next
      mixer?.fade(next)
    }
  }

  const play = Effect.fn("Bench.play")(function* sound(cue: BenchCue) {
    if (muted || mixer?.context.state !== "running") {
      return
    }

    const variation = yield* Random.next
    mixer.play(cue, variation * 2 - 1)
  })

  const close = Effect.tryPromise({ try: () => mixer?.context.close() ?? Promise.resolve(), catch: String }).pipe(
    Effect.ignore
  )

  return { activate, setMuted, play, close }
}

export class Bench extends Context.Service<Bench, ReturnType<typeof controller>>()(
  "@forkscript-website/forkrace-web/Bench"
) {
  static readonly layer = Layer.effect(
    Bench,
    Effect.acquireRelease(Effect.sync(controller), (control) => control.close)
  )
}

const gestures = (node: HTMLElement) =>
  Stream.callback<boolean>(
    Effect.fnUntraced(function* listen(queue) {
      const doc = node.ownerDocument

      const handle = (event: Event) => {
        if (!event.isTrusted || (event instanceof KeyboardEvent && event.repeat)) {
          return
        }

        const { target } = event

        const selector =
          ".mode, [role=tab], .monitor, .schedule-pill, .bar-tools button:not(#sound), .code-tools button"

        const triggered =
          !(event instanceof KeyboardEvent) ||
          event.key === " " ||
          event.key === "Enter" ||
          event.key.startsWith("Arrow")

        Queue.offerUnsafe(queue, triggered && target instanceof Element && target.closest(selector) !== null)
      }

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          doc.addEventListener("pointerdown", handle, true)
          doc.addEventListener("keydown", handle, true)
        }),
        () =>
          Effect.sync(() => {
            doc.removeEventListener("pointerdown", handle, true)
            doc.removeEventListener("keydown", handle, true)
          })
      )
    })
  )

const BenchState = Schema.Struct({
  muted: Schema.Boolean,
  tick: Schema.Int,
  schedule: Schema.String,
  fault: Schema.Boolean,
  proven: Schema.Boolean,
})

type SoundState = typeof BenchState.Type

export const cueFor = (previous: SoundState, next: SoundState): BenchCue | null => {
  if (next.muted) {
    return null
  }

  if (previous.muted) {
    return "relay"
  }

  if (!previous.proven && next.proven) {
    return "safe"
  }

  if (next.tick < 0 || previous.schedule !== next.schedule || previous.tick === next.tick) {
    return null
  }

  return next.fault ? "collision" : "pulse"
}

export const BenchAudio = Mount.makeStream(
  "BenchAudio",
  { args: BenchState.fields },
  (node: HTMLElement, initial, changes) =>
    Stream.unwrap(
      Effect.gen(function* bindBench() {
        const control = yield* Bench
        let prior = initial
        control.setMuted(prior.muted)

        const gesture = Effect.fnUntraced(function* unlock(relay: boolean) {
          yield* control.activate(node)

          if (relay) {
            yield* control.play("relay")
          }
        })

        const change = Effect.fnUntraced(function* listenToPlayback(next: SoundState) {
          const cue = cueFor(prior, next)
          control.setMuted(next.muted)
          prior = next

          if (cue !== null) {
            yield* control.play(cue)
          }
        })

        return Stream.merge(
          gestures(node).pipe(Stream.mapEffect(gesture)),
          changes.pipe(Stream.mapEffect(change))
        ).pipe(Stream.drain)
      })
    )
)
