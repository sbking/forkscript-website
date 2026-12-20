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
  Match.valueTags(event, {
    None: () => {
      synth.play("none")
    },
    JackUnplug: () => {
      synth.playJackUnplug()
    },
    JackPlug: () => {
      synth.playJackPlug()
    },
    KnobTick: ({ norm }) => {
      synth.playKnobTick(norm)
    },
    Toggle: ({ on }) => {
      synth.playToggle(on)
    },
    ProgramSwitch: () => {
      synth.playProgramSwitch()
    },
    CartridgeLift: ({ index }) => {
      synth.playCartridgeLift(index)
    },
    CartridgeLaunch: () => {
      synth.playCartridgeLaunch()
    },
    CartridgeRelease: ({ index }) => {
      synth.playCartridgeRelease(index)
    },
    CartridgeSlot: () => {
      synth.playCartridgeSlot()
    },
    CartridgeSeat: () => {
      synth.playCartridgeSeat()
    },
    CrtPowerOn: () => {
      synth.playCrtPowerOn()
    },
    CartridgeEject: () => {
      synth.playCartridgeEject()
    },
    CartridgeRest: ({ index }) => {
      synth.playCartridgeRest(index)
    },
    StickerPeel: () => {
      synth.playSticker("peel")
    },
    StickerStick: () => {
      synth.playSticker("stick")
    },
    PaperPeel: () => {
      synth.playPaperPeel()
    },
    PaperHoverRustle: () => {
      synth.playPaperHoverRustle()
    },
    PaperTap: () => {
      synth.playPaperTap()
    },
    SelectBranch: ({ index }) => {
      synth.playSelectBranch(index)
    },
    ClipSpark: () => {
      synth.playClipSpark()
    },
  })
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
