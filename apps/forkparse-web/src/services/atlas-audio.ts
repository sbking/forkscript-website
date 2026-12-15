import { Mount } from "@effect/ui"
import { Context, Effect, Layer, Queue, Random, Schema, Stream } from "effect"

import { atlasSamples } from "./atlas-synthesis.ts"
import type { AtlasCue } from "./atlas-synthesis.ts"

const reflections = [
  { delay: 0.0045, pan: -0.52, level: 0.31 },
  { delay: 0.0081, pan: 0.74, level: 0.26 },
  { delay: 0.0127, pan: 0.35, level: 0.19 },
  { delay: 0.0169, pan: -0.81, level: 0.14 },
  { delay: 0.023, pan: -0.17, level: 0.1 },
] as const

const cooldown = { detent: 0.038, key: 0.032, rewind: 0.023, settle: 0.118 } as const

const volume = 0.86

export const admitCue = (cue: AtlasCue, active: number, now: number, last: number) =>
  active < 6 && now - last >= cooldown[cue]

export const atlasRoom = (context: BaseAudioContext, output: AudioNode) => {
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
  const room = atlasRoom(context, master)
  const active = new Set<AudioBufferSourceNode>()
  const previous = new Map<AtlasCue, number>()

  const play = (cue: AtlasCue, variation: number) => {
    const now = context.currentTime

    if (!admitCue(cue, active.size, now, previous.get(cue) ?? -1)) {
      return
    }

    const samples = atlasSamples(cue, context.sampleRate, variation)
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
    voice.start(now + (cue === "settle" ? 0.026 : 0))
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

  const activate = Effect.fn("AtlasInstrument.activate")(function* activate(node: HTMLElement) {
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

  const play = Effect.fn("AtlasInstrument.play")(function* sound(cue: AtlasCue) {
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

export class AtlasInstrument extends Context.Service<AtlasInstrument, ReturnType<typeof controller>>()(
  "@forkscript-website/forkparse-web/AtlasInstrument"
) {
  static readonly layer = Layer.effect(
    AtlasInstrument,
    Effect.acquireRelease(Effect.sync(controller), (control) => control.close)
  )
}

type Gesture = "unlock" | AtlasCue

const keyboardGesture = (event: KeyboardEvent, target: Element): Gesture => {
  if (
    target.closest("input,textarea,select,[contenteditable=true],[role=dialog]") !== null ||
    event.altKey ||
    event.metaKey ||
    event.ctrlKey ||
    event.isComposing
  ) {
    return "unlock"
  }

  if (target.closest(".flame-path") !== null && (event.key === "Enter" || event.key === " ")) {
    return "rewind"
  }

  if (event.key.startsWith("Arrow") && target.closest("[role=tab],.segmented") !== null) {
    return "detent"
  }

  return ["1", "2", "3", "4", "[", "]"].includes(event.key) ? "detent" : "unlock"
}

const gestureCue = (event: Event): Gesture | null => {
  if (!event.isTrusted || (event instanceof KeyboardEvent && event.repeat)) {
    return null
  }

  const { target } = event

  if (!(target instanceof Element)) {
    return null
  }

  if (event.type === "pointerdown") {
    return "unlock"
  }

  if (event instanceof KeyboardEvent) {
    return keyboardGesture(event, target)
  }

  if (target.closest(":disabled,#sound-toggle") !== null) {
    return null
  }

  if (target.closest("#step-scrubber,.flame-path,.trace-pick,.scrub-row button") !== null) {
    return "rewind"
  }

  if (event.type === "input") {
    return null
  }

  if (
    target.closest(
      ".chip-phrase,#run-grammar,#reset-grammar,#compare-readings,#fix-regex,#reset-sentence,button[type=submit]"
    ) !== null
  ) {
    return "key"
  }

  return target.closest("button,[role=tab]") === null ? null : "detent"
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

      const types = ["pointerdown", "keydown", "click", "input"]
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
  specimen: Schema.String,
  settled: Schema.NullOr(Schema.Int),
})

export type SoundState = typeof SoundStateSchema.Type

export const cueFor = (previous: SoundState, next: SoundState): AtlasCue | null => {
  if (next.muted) {
    return null
  }

  if (previous.muted) {
    return "detent"
  }

  if (previous.specimen !== next.specimen) {
    return null
  }

  return next.settled !== null && previous.settled !== next.settled ? "settle" : null
}

export const AtlasAudio = Mount.makeStream(
  "AtlasAudio",
  { args: SoundStateSchema.fields },
  (node: HTMLElement, initial, changes) =>
    Stream.unwrap(
      Effect.gen(function* connectAtlasInstrument() {
        const control = yield* AtlasInstrument
        let prior = initial
        control.setMuted(prior.muted)

        const gesture = Effect.fnUntraced(function* interact(intent: Gesture) {
          yield* control.activate(node)

          if (intent !== "unlock") {
            yield* control.play(intent)
          }
        })

        const change = Effect.fnUntraced(function* updateAtlasInstrument(next: SoundState) {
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
