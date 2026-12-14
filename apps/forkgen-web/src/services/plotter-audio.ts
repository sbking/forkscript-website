import { Mount } from "@effect/ui"
import { Context, Effect, Layer, Queue, Random, Schema, Stream } from "effect"

import { plotterSamples } from "./plotter-synthesis.ts"
import type { PlotterCue } from "./plotter-synthesis.ts"

const taps = [
  { delay: 0.0043, pan: -0.61, level: 0.3 },
  { delay: 0.0077, pan: 0.46, level: 0.25 },
  { delay: 0.0121, pan: -0.22, level: 0.2 },
  { delay: 0.0178, pan: 0.79, level: 0.15 },
  { delay: 0.0236, pan: -0.86, level: 0.1 },
] as const

interface Mixer {
  readonly context: AudioContext
  readonly level: AudioParam
  readonly play: (cue: PlotterCue, variation: number) => void
}

const lowpass = (context: BaseAudioContext, frequency: number) => {
  const filter = context.createBiquadFilter()
  filter.type = "lowpass"
  filter.frequency.value = frequency
  filter.Q.value = -3

  return filter
}

export const plotterRoom = (context: BaseAudioContext, destination: AudioNode) => {
  const bus = context.createGain()
  const damping = lowpass(context, 4500)
  const wet = context.createGain()
  wet.gain.value = 0.1
  wet.connect(destination)
  bus.connect(destination)
  bus.connect(damping)

  for (const tap of taps) {
    const delay = context.createDelay(0.025)
    const pan = context.createStereoPanner()
    const gain = context.createGain()
    pan.pan.value = tap.pan
    delay.delayTime.value = tap.delay
    gain.gain.value = tap.level
    damping.connect(delay).connect(pan).connect(gain).connect(wet)
  }

  return bus
}

const connectPlotter = (context: AudioContext, muted: boolean): Mixer => {
  const main = context.createGain()
  main.gain.value = muted ? 0 : 0.86
  main.connect(context.destination)
  const room = plotterRoom(context, main)
  const felt = lowpass(context, 2050)
  felt.connect(room)

  const voices = new Set<AudioBufferSourceNode>()
  let lastAt = -1

  const play = (cue: PlotterCue, variation: number) => {
    const now = context.currentTime

    if (voices.size >= 8 || (now - lastAt < 0.02 && cue !== "verified" && cue !== "impossible")) {
      return
    }

    const samples = plotterSamples(cue, context.sampleRate, variation)
    const buffer = context.createBuffer(1, samples.length, context.sampleRate)
    buffer.getChannelData(0).set(samples)
    const node = context.createBufferSource()
    node.buffer = buffer
    node.connect(cue === "verified" ? felt : room)
    voices.add(node)
    lastAt = now
    node.addEventListener(
      "ended",
      () => {
        node.disconnect()
        voices.delete(node)
      },
      { once: true }
    )
    node.start()
  }

  return { context, level: main.gain, play }
}

interface PlotterControl {
  readonly activate: (node: HTMLElement) => Effect.Effect<void>
  readonly setMuted: (muted: boolean) => void
  readonly play: (cue: PlotterCue) => Effect.Effect<void>
  readonly close: Effect.Effect<void>
}

const plotterController = (): PlotterControl => {
  let mixer: Mixer | undefined
  let muted = false

  const activate = Effect.fn("Plotter.activate")(function* activatePlotter(node: HTMLElement) {
    const Audio = node.ownerDocument.defaultView?.AudioContext

    if (!Audio || muted) {
      return
    }

    yield* Effect.tryPromise({
      try: () => {
        mixer ??= connectPlotter(new Audio({ latencyHint: "interactive" }), muted)

        return mixer.context.state === "suspended" ? mixer.context.resume() : Promise.resolve()
      },
      catch: String,
    }).pipe(Effect.ignore)
  })

  const setMuted = (next: boolean) => {
    if (muted === next) {
      return
    }

    muted = next

    if (!mixer) {
      return
    }

    const now = mixer.context.currentTime
    const { level } = mixer
    level.cancelAndHoldAtTime(now)
    level.linearRampToValueAtTime(next ? 0 : 0.86, now + 0.015)
  }

  const play = Effect.fn("Plotter.play")(function* sound(cue: PlotterCue) {
    if (!mixer || muted || mixer.context.state !== "running") {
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

export class Plotter extends Context.Service<Plotter, PlotterControl>()("@forkscript-website/forkgen-web/Plotter") {
  static readonly layer = Layer.effect(
    Plotter,
    Effect.acquireRelease(Effect.sync(plotterController), (control) => control.close)
  )
}

const Gesture = Schema.Literals(["unlock", "switch"])

const gestures = (node: HTMLElement) =>
  Stream.callback<typeof Gesture.Type>(
    Effect.fnUntraced(function* listen(queue) {
      const doc = node.ownerDocument

      const onGesture = (event: Event) => {
        const { target } = event

        const detent =
          target instanceof Element &&
          target.closest("button,summary,[data-wall]") !== null &&
          !target.closest(".reason,.bt-row,.transport,#plotter-sound")

        Queue.offerUnsafe(queue, detent ? "switch" : "unlock")
      }

      const onKey = (event: KeyboardEvent) => {
        if (!event.repeat) {
          onGesture(event)
        }
      }

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          doc.addEventListener("pointerdown", onGesture, true)
          doc.addEventListener("keydown", onKey, true)
        }),
        () =>
          Effect.sync(() => {
            doc.removeEventListener("pointerdown", onGesture, true)
            doc.removeEventListener("keydown", onKey, true)
          })
      )
    })
  )

const AudioState = Schema.Struct({
  muted: Schema.Boolean,
  status: Schema.String,
  trace: Schema.String,
  position: Schema.Int,
})

const cueFor = (prior: typeof AudioState.Type, next: typeof AudioState.Type): PlotterCue | null => {
  if (next.muted || next.status === "solving") {
    return null
  }

  if (prior.muted) {
    return "detent"
  }

  if (prior.status === "solving") {
    if (next.status === "verified") {
      return "verified"
    }

    return next.status === "unsat" ? "impossible" : null
  }

  if (prior.position === next.position) {
    return null
  }

  if (next.trace === "solved" && next.status === "verified") {
    return "verified"
  }

  return next.trace === "rewind" || next.trace === "fail" || next.position < prior.position ? "eraser" : "pen"
}

export const PlotterAudio = Mount.makeStream(
  "PlotterAudio",
  { args: AudioState.fields },
  (node: HTMLElement, initial, changes) =>
    Stream.unwrap(
      Effect.gen(function* bindPlotter() {
        const control = yield* Plotter
        control.setMuted(initial.muted)
        let prior = initial

        const gesture = Effect.fnUntraced(function* handleGesture(kind: typeof Gesture.Type) {
          yield* control.activate(node)

          if (kind === "switch") {
            yield* control.play("detent")
          }
        })

        const change = Effect.fnUntraced(function* handleChange(next: typeof AudioState.Type) {
          const cue = cueFor(prior, next)
          control.setMuted(next.muted)

          if (prior.muted && !next.muted) {
            yield* control.activate(node)
          }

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
