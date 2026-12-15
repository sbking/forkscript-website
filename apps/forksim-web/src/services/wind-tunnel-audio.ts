import { Mount } from "@effect/ui"
import { Effect, Queue, Schema, Stream } from "effect"

import { DomainIdSchema } from "#domain/sim"

import { windSamples } from "./wind-tunnel-synthesis.ts"
import type { WindCue } from "./wind-tunnel-synthesis.ts"

const taps = [
  { time: 0.0046, pan: -0.58, level: 0.32 },
  { time: 0.0082, pan: 0.72, level: 0.26 },
  { time: 0.0125, pan: -0.2, level: 0.18 },
  { time: 0.0177, pan: 0.38, level: 0.14 },
  { time: 0.0232, pan: -0.68, level: 0.1 },
] as const

const cooldowns = { detent: 0.032, sweep: 0.08, converge: 0.17, fault: 0.1 } as const

export const admitCue = (cue: WindCue, active: number, now: number, last: number) =>
  active < 6 && now - last >= cooldowns[cue]

export const createRoom = (context: BaseAudioContext, output: AudioNode) => {
  const input = context.createGain()
  const sum = context.createGain()
  const clip = context.createWaveShaper()
  const curve = new Float32Array(4097)

  for (let index = 0; index < curve.length; index += 1) {
    curve[index] = 0.49 * Math.tanh((index / 2048 - 1) / 0.49)
  }

  clip.curve = curve
  clip.oversample = "2x"
  input.connect(sum).connect(clip).connect(output)
  const air = context.createBiquadFilter()
  air.type = "lowpass"
  air.frequency.value = 4600
  air.Q.value = -3
  input.connect(air)
  const wet = context.createGain()
  wet.gain.value = 10 ** (-19 / 20)
  wet.connect(sum)

  for (const tap of taps) {
    const lag = context.createDelay(0.025)
    lag.delayTime.value = tap.time
    const balance = context.createStereoPanner()
    balance.pan.value = tap.pan
    const send = context.createGain()
    send.gain.value = tap.level
    air.connect(lag).connect(balance).connect(send).connect(wet)
  }

  return input
}

const volume = 0.82

const mixer = (context: AudioContext, enabled: boolean) => {
  const level = context.createGain()
  level.connect(context.destination)
  level.gain.value = enabled ? volume : 0
  const room = createRoom(context, level)
  const voices = new Set<AudioBufferSourceNode>()
  const last = new Map<WindCue, number>()
  let seed = 71_311

  const play = (cue: WindCue) => {
    const now = context.currentTime

    if (context.state !== "running" || !admitCue(cue, voices.size, now, last.get(cue) ?? -1)) {
      return
    }

    seed = (seed * 48_271) % 2_147_483_647
    const samples = windSamples(cue, context.sampleRate, seed)
    const buffer = context.createBuffer(1, samples.length, context.sampleRate)
    buffer.getChannelData(0).set(samples)
    const voice = context.createBufferSource()
    voice.buffer = buffer
    voice.connect(room)
    voices.add(voice)
    last.set(cue, now)
    voice.addEventListener(
      "ended",
      () => {
        voice.disconnect()
        voices.delete(voice)
      },
      { once: true }
    )
    voice.start(now)
  }

  const fade = (on: boolean) => {
    const now = context.currentTime
    const param = level.gain

    if ("cancelAndHoldAtTime" in param) {
      param.cancelAndHoldAtTime(now)
    } else {
      const held = level.gain.value
      level.gain.cancelScheduledValues(now)
      level.gain.setValueAtTime(held, now)
    }

    param.linearRampToValueAtTime(on ? volume : 0, now + 0.015)
  }

  return { play, fade, context }
}

type Gesture = "unlock" | WindCue

const gestures = (node: HTMLElement) =>
  Stream.callback<Gesture>(
    Effect.fnUntraced(function* subscribe(queue) {
      const doc = node.ownerDocument
      const view = doc.defaultView

      if (!view) {
        return
      }

      const send = (intent: Gesture) => {
        Queue.offerUnsafe(queue, intent)
      }

      const unlock = (event: Event) => {
        if (event.isTrusted) {
          send("unlock")
        }
      }

      const key = (event: KeyboardEvent) => {
        if (event.repeat || event.isComposing || !event.isTrusted) {
          return
        }

        unlock(event)

        if (
          event.key.startsWith("Arrow") &&
          event.target instanceof view.Element &&
          event.target.closest("[role=tab],.switch")
        ) {
          send("detent")
        }
      }

      const click = (event: MouseEvent) => {
        if (!event.isTrusted || !(event.target instanceof view.Element)) {
          return
        }

        const button = event.target.closest("button")

        if (!button || button.disabled || button.id === "sound-toggle") {
          return
        }

        if (button.matches("#run-scenarios,#auto-tune,#brief-auto-tune,#inject-loop,[data-matrix-tab=autotune]")) {
          send("sweep")

          return
        }

        if (button.id !== "apply-optimal") {
          send("detent")
        }
      }

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          doc.addEventListener("pointerdown", unlock, true)
          doc.addEventListener("keydown", key, true)
          doc.addEventListener("click", click, true)
        }),
        () =>
          Effect.sync(() => {
            doc.removeEventListener("pointerdown", unlock, true)
            doc.removeEventListener("keydown", key, true)
            doc.removeEventListener("click", click, true)
          })
      )
    })
  )

const AudioStateSchema = Schema.Struct({
  enabled: Schema.Boolean,
  gate: Schema.Literals(["Running", "Allowed", "Blocked", "Confined", "Fault"]),
  parityMatched: Schema.Boolean,
  sweeping: Schema.Boolean,
  sweepFailed: Schema.Boolean,
  domain: DomainIdSchema,
  param: Schema.Finite,
})

type AudioState = typeof AudioStateSchema.Type

export const resultCue = (before: AudioState, next: AudioState): WindCue | null => {
  if (!next.enabled) {
    return null
  }

  if (!before.enabled) {
    return "detent"
  }

  if (next.parityMatched && !before.parityMatched) {
    return "converge"
  }

  if (next.sweepFailed && !before.sweepFailed) {
    return "fault"
  }

  if (next.gate === "Running" || before.domain !== next.domain) {
    return null
  }

  if (next.gate === before.gate && before.param === next.param) {
    return null
  }

  return next.gate === "Allowed" ? "converge" : "fault"
}

export const WindTunnelAudio = Mount.makeStream(
  "WindTunnelAudio",
  { args: AudioStateSchema.fields },
  (node: HTMLElement, initial, changes) =>
    Stream.unwrap(
      Effect.gen(function* listen() {
        let previous = initial
        let desk: ReturnType<typeof mixer> | undefined
        const Audio = node.ownerDocument.defaultView?.AudioContext

        yield* Effect.addFinalizer(() =>
          Effect.tryPromise({ try: () => desk?.context.close() ?? Promise.resolve(), catch: String }).pipe(
            Effect.ignore
          )
        )

        const interact = Effect.fn("WindTunnelAudio.interact")(function* interact(intent: Gesture) {
          if (intent === "unlock") {
            if (!Audio || desk?.context.state === "running") {
              return
            }

            yield* Effect.tryPromise({
              try: () => {
                desk ??= mixer(new Audio({ latencyHint: "interactive" }), previous.enabled)

                return desk.context.resume()
              },
              catch: String,
            }).pipe(Effect.ignore)
          } else if (previous.enabled) {
            desk?.play(intent)
          }
        })

        const changed = (next: AudioState) =>
          Effect.sync(() => {
            const cue = resultCue(previous, next)

            if (next.enabled !== previous.enabled) {
              desk?.fade(next.enabled)
            }

            previous = next

            if (cue !== null) {
              desk?.play(cue)
            }
          })

        return Stream.merge(
          gestures(node).pipe(Stream.mapEffect(interact)),
          changes.pipe(Stream.mapEffect(changed))
        ).pipe(Stream.drain)
      })
    )
)
