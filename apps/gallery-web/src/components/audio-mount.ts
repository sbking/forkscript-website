import { Component, Mount } from "@effect/ui"
import { Effect, Match, Predicate, Schema, Stream } from "effect"

import type { PatchRun } from "#domain/patchbay"
import { PatchRunSchema } from "#domain/patchbay"

import type { AudioEvent } from "../app-message.ts"
import { AudioEventSchema } from "../app-message.ts"
import type { AudioSynth } from "../render/audio-synth.ts"
import { createAudioSynth } from "../render/audio-synth.ts"

export const UnlockListenerOptions: AddEventListenerOptions = { capture: true, passive: true }

export const runAudioKey = (run: PatchRun | null): string => {
  if (run === null) {
    return "none"
  }

  const req = run.request

  return `${req.programId}|${req.handler}|${req.branchMode ?? "all"}|${req.middleware}|${req.seed}|${req.singleBias}`
}

export const shouldTriggerRunAudio = (prevRun: PatchRun | null, nextRun: PatchRun | null): boolean => {
  if (nextRun === null) {
    return false
  }

  return runAudioKey(prevRun) !== runAudioKey(nextRun)
}

const triggerAudioEvent = (synth: AudioSynth, event: AudioEvent): void => {
  const action: () => void = Match.value(event).pipe(
    Match.tag("None", () => () => {
      synth.play("none")
    }),
    Match.tag("JackUnplug", () => () => {
      synth.playJackUnplug()
    }),
    Match.tag("JackPlug", () => () => {
      synth.playJackPlug()
    }),
    Match.tag("KnobTick", ({ norm }) => () => {
      synth.playKnobTick(norm)
    }),
    Match.tag("Toggle", ({ on }) => () => {
      synth.playToggle(on)
    }),
    Match.tag("ProgramSwitch", () => () => {
      synth.playProgramSwitch()
    }),
    Match.tag("CartridgeLift", ({ index }) => () => {
      synth.playCartridgeLift(index)
    }),
    Match.tag("CartridgeLaunch", () => () => {
      synth.playCartridgeLaunch()
    }),
    Match.tag("CartridgeRelease", ({ index }) => () => {
      synth.playCartridgeRelease(index)
    }),
    Match.tag("CartridgeSlot", () => () => {
      synth.playCartridgeSlot()
    }),
    Match.tag("CartridgeSeat", () => () => {
      synth.playCartridgeSeat()
    }),
    Match.tag("CrtPowerOn", () => () => {
      synth.playCrtPowerOn()
    }),
    Match.tag("CartridgeEject", () => () => {
      synth.playCartridgeEject()
    }),
    Match.tag("CartridgeRest", ({ index }) => () => {
      synth.playCartridgeRest(index)
    }),
    Match.tag("PaperPeel", () => () => {
      synth.playPaperPeel()
    }),
    Match.tag("PaperHoverRustle", () => () => {
      synth.playPaperHoverRustle()
    }),
    Match.tag("PaperTap", () => () => {
      synth.playPaperTap()
    }),
    Match.tag("SelectBranch", ({ index }) => () => {
      synth.playSelectBranch(index)
    }),
    Match.tag("ClipSpark", () => () => {
      synth.playClipSpark()
    }),
    Match.exhaustive
  )

  action()
}

export const MountAudioEngine = Mount.make(
  "MountAudioEngine",
  {
    args: {
      enabled: Schema.Boolean,
      seq: Schema.Int,
      event: AudioEventSchema,
      run: Schema.NullOr(PatchRunSchema),
    },
  },
  (_node: HTMLElement, initial, changes) =>
    Effect.gen(function* mountAudio() {
      const synth = yield* Effect.acquireRelease(
        Effect.sync(() => createAudioSynth(initial.enabled)),
        (engine) =>
          Effect.sync(() => {
            engine.dispose()
          })
      )

      let unlocked = false

      const unlockOnce = () => {
        unlocked = true
        synth.unlock()
      }

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          globalThis.addEventListener("pointerdown", unlockOnce, UnlockListenerOptions)
          globalThis.addEventListener("keydown", unlockOnce, UnlockListenerOptions)
        }),
        () =>
          Effect.sync(() => {
            globalThis.removeEventListener("pointerdown", unlockOnce, UnlockListenerOptions)
            globalThis.removeEventListener("keydown", unlockOnce, UnlockListenerOptions)
          })
      )

      let lastSeq = initial.seq
      let lastEnabled = initial.enabled
      let lastRun: PatchRun | null = initial.run

      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          const toggledOff = lastEnabled && !next.enabled
          const toggledOn = !lastEnabled && next.enabled

          if (toggledOn) {
            synth.setEnabled(true)
            synth.playToggle(true)
          } else if (toggledOff) {
            synth.playToggle(false)
            synth.setEnabled(false)
          } else if (next.enabled !== lastEnabled) {
            synth.setEnabled(next.enabled)
          }

          lastEnabled = next.enabled

          if (next.seq !== lastSeq) {
            lastSeq = next.seq

            if (
              next.enabled &&
              !toggledOn &&
              !toggledOff &&
              (unlocked || !Predicate.isTagged(next.event, "PaperHoverRustle"))
            ) {
              triggerAudioEvent(synth, next.event)
            }
          }

          if (shouldTriggerRunAudio(lastRun, next.run) && next.enabled && unlocked) {
            synth.playCrtSwitch()
          }

          lastRun = next.run
        })
      ).pipe(Effect.forkScoped)

      return Component.noop
    })
)
