import { NodeServices } from "@effect/platform-node"
import { assert, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"

import type { PatchRun, PatchRunRequest } from "#domain/patchbay"

import { runAudioKey, shouldTriggerRunAudio } from "../src/components/audio-mount.ts"
import { AudioSampleFiles, AudioSampleIds, createAudioSynth } from "../src/render/audio-synth.ts"

const audioDirUrl = new URL("../public/audio/", import.meta.url)

const OggMagic: readonly number[] = [0x4f, 0x67, 0x67, 0x53]

const VorbisIdHeader: readonly number[] = [0x01, 0x76, 0x6f, 0x72, 0x62, 0x69, 0x73]

const findSubsequence = (haystack: Uint8Array, needle: readonly number[]): number => {
  const limit = haystack.byteLength - needle.length

  for (let offset = 0; offset <= limit; offset += 1) {
    let matched = true

    for (let i = 0; i < needle.length; i += 1) {
      if (haystack[offset + i] !== needle[i]) {
        matched = false
        break
      }
    }

    if (matched) {
      return offset
    }
  }

  return -1
}

const readUint32Le = (bytes: Uint8Array, offset: number): number => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

  return view.getUint32(offset, true)
}

const makeSampleRun = (request: PatchRunRequest, settledCount: number, clippedCount: number): PatchRun => ({
  request,
  result: {
    programId: request.programId,
    handler: request.handler,
    middleware: request.middleware,
    setupRuns: 1,
    forks: settledCount + clippedCount,
    expansions: settledCount + clippedCount,
    clippedCount,
    settledCount,
    cleanupRuns: 1,
    traces: [],
  },
  elapsedMs: 1.2,
})

const baseRunRequest: PatchRunRequest = {
  programId: "maze",
  handler: "branchAll",
  middleware: "budgetCap",
  budgetLimit: 40,
  samples: 32,
  seed: 42,
  singleBias: "low",
}

it.layer(NodeServices.layer)("Eurorack hardware foley sound bank & WebAudio engine", (testIt) => {
  testIt.effect("ships all 14 high-quality 48 kHz stereo hardware foley OGG files with zero musical chimes", () =>
    Effect.gen(function* verifyAudioBankFiles() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const audioDir = yield* path.fromFileUrl(audioDirUrl)
      assert.strictEqual(AudioSampleIds.length, 14)
      assert.strictEqual(AudioSampleFiles.length, 14)

      const entries = yield* fs.readDirectory(audioDir)
      const oggFiles = entries.filter((entry) => entry.endsWith(".ogg")).toSorted()
      assert.deepStrictEqual(oggFiles, [...AudioSampleFiles].toSorted())

      const sourcesDoc = yield* fs.readFileString(path.join(audioDir, "SOURCES.md"))
      assert.notInclude(sourcesDoc.toLowerCase(), "marimba")
      assert.notInclude(sourcesDoc.toLowerCase(), "kalimba")
      assert.notInclude(sourcesDoc.toLowerCase(), "rhodes")

      let totalBytes = 0

      for (const fileName of AudioSampleFiles) {
        const filePath = path.join(audioDir, fileName)
        const bytes = yield* fs.readFile(filePath)
        assert.isAbove(bytes.byteLength, 2048, `${fileName} should be non-trivial`)
        assert.deepStrictEqual([...bytes.subarray(0, 4)], OggMagic, `${fileName} should have OggS header`)

        const vorbisOffset = findSubsequence(bytes, VorbisIdHeader)
        assert.isAtLeast(vorbisOffset, 0, `${fileName} should contain a Vorbis identification header`)

        const channels = bytes[vorbisOffset + 11]
        const sampleRate = readUint32Le(bytes, vorbisOffset + 12)
        const nominalBitrate = readUint32Le(bytes, vorbisOffset + 20)

        assert.strictEqual(channels, 2, `${fileName} should be stereo`)
        assert.strictEqual(sampleRate, 48_000, `${fileName} should be 48 kHz`)
        assert.isAtLeast(nominalBitrate, 160_000, `${fileName} should encode at high bitrate`)
        assert.include(sourcesDoc, fileName, `SOURCES.md should document ${fileName}`)

        totalBytes += bytes.byteLength
      }

      assert.isAtLeast(totalBytes, 55 * 1024)
      assert.isAtMost(totalBytes, 240 * 1024)
    })
  )

  testIt.effect("never triggers run audio on budgetLimit or samples dial changes, only on CRT mode or topology", () =>
    Effect.sync(() => {
      const initialRun = makeSampleRun(baseRunRequest, 5, 3)

      const afterLimitDial = makeSampleRun({ ...baseRunRequest, budgetLimit: 75 }, 8, 0)
      assert.strictEqual(runAudioKey(initialRun), runAudioKey(afterLimitDial))
      assert.strictEqual(shouldTriggerRunAudio(initialRun, afterLimitDial), false)

      const search = makeSampleRun({ ...baseRunRequest, branchMode: "astar" }, 1, 0)
      assert.isTrue(shouldTriggerRunAudio(initialRun, search))

      const afterSamplesDial = makeSampleRun({ ...baseRunRequest, handler: "monteCarlo", samples: 16 }, 12, 4)
      const afterSamplesDialNext = makeSampleRun({ ...baseRunRequest, handler: "monteCarlo", samples: 64 }, 50, 14)
      assert.strictEqual(runAudioKey(afterSamplesDial), runAudioKey(afterSamplesDialNext))
      assert.strictEqual(shouldTriggerRunAudio(afterSamplesDial, afterSamplesDialNext), false)

      const afterProgramSwitch = makeSampleRun({ ...baseRunRequest, programId: "odds" }, 4, 4)
      assert.strictEqual(shouldTriggerRunAudio(initialRun, afterProgramSwitch), true)

      const afterHandlerPatch = makeSampleRun({ ...baseRunRequest, handler: "monteCarlo" }, 20, 12)
      assert.strictEqual(shouldTriggerRunAudio(initialRun, afterHandlerPatch), true)

      const afterCapBypass = makeSampleRun({ ...baseRunRequest, middleware: "none" }, 8, 0)
      assert.strictEqual(shouldTriggerRunAudio(initialRun, afterCapBypass), true)

      const afterReseed = makeSampleRun({ ...baseRunRequest, seed: 999 }, 5, 3)
      assert.strictEqual(shouldTriggerRunAudio(initialRun, afterReseed), true)

      const afterBiasToggle = makeSampleRun({ ...baseRunRequest, handler: "singleRun", singleBias: "high" }, 1, 0)
      const beforeBiasToggle = makeSampleRun({ ...baseRunRequest, handler: "singleRun", singleBias: "low" }, 1, 0)
      assert.strictEqual(shouldTriggerRunAudio(beforeBiasToggle, afterBiasToggle), true)

      assert.strictEqual(shouldTriggerRunAudio(initialRun, null), false)
    })
  )

  testIt.effect("exports the full AudioSynth contract and handles all cues safely without browser AudioContext", () =>
    Effect.sync(() => {
      const synth = createAudioSynth()

      synth.unlock()
      synth.setEnabled(true)
      synth.playJackUnplug()
      synth.playJackPlug()
      synth.playKnobTick(0)
      synth.playKnobTick(0.5)
      synth.playKnobTick(1)
      synth.playKnobTick(Number.NaN)
      synth.playToggle(true)
      synth.playToggle(false)
      synth.playProgramSwitch()
      synth.playCrtSwitch()

      for (let i = -1; i <= 11; i += 1) {
        synth.playCartridgeLift(i)
      }

      synth.playCartridgeLaunch()
      synth.playPaperPeel()
      synth.playBranchCascade(8, 2, 0.92)
      synth.playBranchCascade(0, 3, 1.5)
      synth.playMonteCarlo(32, 4)
      synth.playMonteCarlo(16, 0)
      synth.playSingleRun(false)
      synth.playSingleRun(true)
      synth.playClipSpark()
      synth.playSelectBranch(0)
      synth.playSelectBranch(-3)
      synth.playSelectBranch(9)

      for (const cue of ["none", "plug", "unplug", "tick", "toggle", "chime"] as const) {
        synth.play(cue)
      }

      synth.setEnabled(false)
      synth.playJackPlug()
      synth.dispose()
      synth.dispose()
      synth.playCartridgeLaunch()

      const mutedInitial = createAudioSynth(false)
      mutedInitial.playJackPlug()
      mutedInitial.setEnabled(true)
      mutedInitial.playCrtSwitch()
      mutedInitial.dispose()
    })
  )
})
