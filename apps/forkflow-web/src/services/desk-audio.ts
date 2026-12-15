import { Mount } from "@effect/ui"
import { Context, Effect, Layer, Queue, Random, Schema, Stream } from "effect"

import { ignoresKeys } from "./desk-keys.ts"
import { deskSamples } from "./desk-synthesis.ts"
import type { DeskCue } from "./desk-synthesis.ts"

const reflections = [
  { delay: 0.0045, pan: -0.52, level: 0.31 },
  { delay: 0.0081, pan: 0.74, level: 0.26 },
  { delay: 0.0127, pan: 0.35, level: 0.19 },
  { delay: 0.0169, pan: -0.81, level: 0.14 },
  { delay: 0.023, pan: -0.17, level: 0.1 },
] as const

const cooldown = { detent: 0.045, stamp: 0.055, fork: 0.09, rewind: 0.03, seal: 0.12 } as const

const volume = 0.86

export const admitCue = (cue: DeskCue, active: number, now: number, last: number) =>
  active < 6 && now - last >= cooldown[cue]

export const deskRoom = (context: BaseAudioContext, output: AudioNode) => {
  const summing = context.createGain()
  const clip = context.createWaveShaper()
  const curve = new Float32Array(4097)

  for (let i = 0; i < curve.length; i += 1) {
    curve[i] = 0.49 * Math.tanh((i / 2048 - 1) / 0.49)
  }

  clip.curve = curve
  clip.oversample = "2x"
  summing.connect(clip).connect(output)

  const dry = context.createGain()
  const air = context.createBiquadFilter()
  air.type = "lowpass"
  air.frequency.value = 4600
  air.Q.value = -3
  const wet = context.createGain()
  wet.gain.value = 10 ** (-19 / 20)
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
  const room = deskRoom(context, master)
  const active = new Set<AudioBufferSourceNode>()
  const previous = new Map<DeskCue, number>()

  const play = (cue: DeskCue, variation: number) => {
    const now = context.currentTime

    if (!admitCue(cue, active.size, now, previous.get(cue) ?? -1)) {
      return
    }

    const samples = deskSamples(cue, context.sampleRate, variation)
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
    voice.start(now + (cue === "seal" ? 0.026 : 0))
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

  const activate = Effect.fn("DeskInstrument.activate")(function* activate(node: HTMLElement) {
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

  const play = Effect.fn("DeskInstrument.play")(function* sound(cue: DeskCue) {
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

export class DeskInstrument extends Context.Service<DeskInstrument, ReturnType<typeof controller>>()(
  "@forkscript-website/forkflow-web/DeskInstrument"
) {
  static readonly layer = Layer.effect(
    DeskInstrument,
    Effect.acquireRelease(Effect.sync(controller), (control) => control.close)
  )
}

type Gesture = "unlock" | DeskCue

const gestureCue = (event: Event): Gesture | null => {
  if (!event.isTrusted || !(event.target instanceof Element)) {
    return null
  }

  const { target } = event

  if (event.type === "pointerdown") {
    return "unlock"
  }

  if (event instanceof KeyboardEvent) {
    if (ignoresKeys(event) || target.closest("[role=dialog]")) {
      return null
    }

    const key = event.key.toLowerCase()

    if (key === "f") {
      return "fork"
    }

    if (key.startsWith("arrow") && target.closest("[role=tab],.seg")) {
      return "detent"
    }

    return ["1", "2", "3", "r", "v", "g", "c", "?"].includes(key) ? "detent" : "unlock"
  }

  if (target.closest(":disabled,#sound-toggle")) {
    return null
  }

  if (target.closest("[data-choice]")) {
    return "stamp"
  }

  if (target.closest(".crumb,.rewind-fork,.open-run")) {
    return "rewind"
  }

  if (target.closest('.fork-bridge,.auto-diverge,.compare-extremes,button[data-mode="split"]')) {
    return "fork"
  }

  if (target.closest(".seal-btn,.restore-submit")) {
    return null
  }

  return target.closest("button,[role=tab]") ? "detent" : null
}

const gestures = (node: HTMLElement) =>
  Stream.callback<Gesture>(
    Effect.fnUntraced(function* bindGestures(queue) {
      const doc = node.ownerDocument

      const handle = (event: Event) => {
        const intent = gestureCue(event)

        if (intent !== null) {
          Queue.offerUnsafe(queue, intent)
        }
      }

      const types = ["pointerdown", "keydown", "click"]
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          for (const type of types) {
            doc.addEventListener(type, handle, true)
          }
        }),
        () =>
          Effect.sync(() => {
            for (const type of types) {
              doc.removeEventListener(type, handle, true)
            }
          })
      )
    })
  )

const SoundStateSchema = Schema.Struct({
  muted: Schema.Boolean,
  frozen: Schema.Int,
  wakes: Schema.Int,
  verified: Schema.NullOr(Schema.String),
})

export type SoundState = typeof SoundStateSchema.Type

export const cueFor = (previous: SoundState, next: SoundState): DeskCue | null => {
  if (next.muted) {
    return null
  }

  if (previous.muted) {
    return "detent"
  }

  if (next.frozen !== previous.frozen || next.wakes !== previous.wakes) {
    return "seal"
  }

  return next.verified !== null && previous.verified !== next.verified ? "seal" : null
}

export const DeskAudio = Mount.makeStream(
  "DeskAudio",
  { args: SoundStateSchema.fields },
  (node: HTMLElement, initial, changes) =>
    Stream.unwrap(
      Effect.gen(function* connectDeskInstrument() {
        const control = yield* DeskInstrument
        let prior = initial
        control.setMuted(prior.muted)

        const gesture = Effect.fnUntraced(function* interact(intent: Gesture) {
          yield* control.activate(node)

          if (intent !== "unlock") {
            yield* control.play(intent)
          }
        })

        const change = Effect.fnUntraced(function* updateDeskInstrument(next: SoundState) {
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
