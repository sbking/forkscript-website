import { NodeServices } from "@effect/platform-node"
import { assert, describe, it, layer } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"

import type { StepDiff } from "#domain/board"
import type { DeathReason, Outcome } from "#domain/game-state"
import { Motion } from "#domain/motion"

import type { ScheduledCue } from "../src/services/sound-choreography.ts"
import {
  CueSamples,
  cueAt,
  jumpChoreography,
  RewindDetentMs,
  SampleIds,
  SampleMarkerMs,
  SamplePadMs,
  stepChoreography,
} from "../src/services/sound-choreography.ts"
import type { SoundCue } from "../src/services/sound-engine.ts"
import { SoundCues } from "../src/services/sound-engine.ts"

const audioDir = new URL("../public/audio/", import.meta.url)

const still: StepDiff = {
  moved: false,
  waited: false,
  bumped: false,
  pushed: false,
  pushFailed: false,
  crumbled: 0,
  switchOn: false,
  switchOff: false,
  doorOpened: false,
  doorClosed: false,
}

const walked: StepDiff = { ...still, moved: true }

const landsAt = (scheduled: ScheduledCue | undefined) =>
  scheduled === undefined ? Number.NaN : scheduled.delayMs + SampleMarkerMs[scheduled.cue] + SamplePadMs

const verdict = (diff: StepDiff, status: Outcome, reason: DeathReason) => stepChoreography(diff, status, reason).at(-1)

const cue = (scheduled: SoundCue, delayMs: number, arg: number | null = null): ScheduledCue => ({
  cue: scheduled,
  arg,
  delayMs,
})

const audioPath = (name: string) =>
  Effect.gen(function* audioFile() {
    const path = yield* Path.Path

    return yield* path.fromFileUrl(new URL(name, audioDir))
  })

const auditedMarkers = Effect.gen(function* audited() {
  const fs = yield* FileSystem.FileSystem
  const sources = yield* fs.readFileString(yield* audioPath("SOURCES.md"))
  const markers = new Map<string, number>()
  const rows = /^\| `(?<sample>[a-z0-9-]+)\.ogg` \|.*\| (?<design>\d+) → (?<measured>[\d.]+) ms \|/gmu

  for (const match of sources.matchAll(rows)) {
    markers.set(match.groups?.sample ?? "", Number(match.groups?.measured))
  }

  return markers
})

describe("SoundChoreography", () => {
  it("draws every cue from rendered samples, and every rendered sample belongs to a cue", () => {
    const used = new Set(SoundCues.flatMap((name) => CueSamples[name]))

    assert.deepStrictEqual([...used].toSorted(), [...SampleIds].toSorted())
  })

  it("lands a walk's heel as the pawn reaches its tile", () => {
    const cues = stepChoreography(walked, "playing", null)

    assert.deepStrictEqual(cues, [cue("step", 44)])
    assert.approximately(landsAt(cues[0]), Motion.stepContactMs, 1)
  })

  it("lands a shove on the wall it meets, and a wait's tock on the pawn's breath", () => {
    assert.deepStrictEqual(stepChoreography({ ...still, bumped: true }, "playing", null), [cue("bump", 58)])
    assert.deepStrictEqual(stepChoreography({ ...still, bumped: true, pushFailed: true }, "playing", null), [
      cue("clunk", 58),
    ])
    assert.deepStrictEqual(stepChoreography({ ...still, waited: true }, "playing", null), [cue("wait", 0)])
  })

  it("settles a pushed crate on its plate and slides the door it opens home at the end of its travel", () => {
    const cues = stepChoreography({ ...walked, pushed: true, switchOn: true, doorOpened: true }, "playing", null)

    assert.deepStrictEqual(cues, [cue("push", 0), cue("switchOn", 148), cue("door", 108, 1)])
    assert.approximately(landsAt(cues[0]), Motion.pushSettleMs, 2)
    assert.approximately(landsAt(cues[1]), Motion.pushSettleMs, 1)
    assert.approximately(landsAt(cues[2]), Motion.doorDelayMs + Motion.doorMs, 1)
  })

  it("closes a door with the closing sample when the pawn steps off its plate", () => {
    assert.deepStrictEqual(stepChoreography({ ...walked, switchOff: true, doorClosed: true }, "playing", null), [
      cue("step", 44),
      cue("switchOff", 10),
      cue("door", 108, 0),
    ])
  })

  it("presses a plate when a sentinel's tread arrives on it", () => {
    assert.deepStrictEqual(stepChoreography({ ...still, waited: true, switchOn: true }, "playing", null), [
      cue("wait", 0),
      cue("switchOn", 188),
    ])
  })

  it("shatters a crumbling tile as the renderer breaks it", () => {
    assert.deepStrictEqual(stepChoreography({ ...walked, crumbled: 1 }, "playing", null), [
      cue("step", 44),
      cue("crumble", 53),
    ])
  })

  it("lands each verdict when the stage shows it, sooner when the pawn stood still", () => {
    assert.deepStrictEqual(verdict(walked, "dead", "laser"), cue("laser", 103))
    assert.deepStrictEqual(verdict(still, "dead", "laser"), cue("laser", 38))
    assert.deepStrictEqual(verdict(walked, "dead", "pit"), cue("pit", 103))
    assert.deepStrictEqual(verdict(walked, "dead", "sentinel"), cue("sentinel", 58))
    assert.deepStrictEqual(verdict(still, "dead", "sentinel"), cue("sentinel", 0))
    assert.deepStrictEqual(verdict(walked, "timeout", "out_of_turns"), cue("timeout", 103))
    assert.deepStrictEqual(verdict(walked, "win", "goal"), cue("win", 103))
    assert.approximately(landsAt(verdict(walked, "dead", "sentinel")), Motion.terminalMovedMs, 1)
    assert.lengthOf(stepChoreography(walked, "playing", null), 1)
  })

  it("lands a rewind's detent as the pieces finish sliding home, and a redo's on the press", () => {
    const rewind = jumpChoreography(false)

    assert.deepStrictEqual(rewind, cue("rewind", 2))
    assert.approximately(landsAt(rewind), Motion.snapMs, 1)
    assert.strictEqual(RewindDetentMs, Motion.snapMs - 4)
    assert.deepStrictEqual(jumpChoreography(true), cue("forward", 0))
  })

  it("never schedules a cue before now", () => {
    assert.strictEqual(cueAt("door", 0).delayMs, 0)
    assert.strictEqual(cueAt("sentinel", Motion.terminalStillMs).delayMs, 0)
  })
})

layer(NodeServices.layer)("the rendered audio bank", (bank) => {
  bank.effect("retains 33 stereo 48 kHz Vorbis samples", () =>
    Effect.gen(function* files() {
      const fs = yield* FileSystem.FileSystem

      const decoder = new TextDecoder()
      assert.lengthOf(SampleIds, 33)

      for (const sample of SampleIds) {
        const data = yield* fs.readFile(yield* audioPath(`${sample}.ogg`))
        const header = new DataView(data.buffer, data.byteOffset, data.byteLength)
        const offset = 27 + header.getUint8(26)
        assert.strictEqual(decoder.decode(data.subarray(0, 4)), "OggS", sample)
        assert.strictEqual(header.getUint8(offset), 1, sample)
        assert.strictEqual(decoder.decode(data.subarray(offset + 1, offset + 7)), "vorbis", sample)
        assert.strictEqual(header.getUint8(offset + 11), 2, sample)
        assert.strictEqual(header.getUint32(offset + 12, true), 48_000, sample)
      }
    })
  )

  bank.effect("puts each staged cue's marker where the audit measured the transient in its encoded samples", () =>
    Effect.gen(function* markers() {
      const measured = yield* auditedMarkers
      const staged = SoundCues.filter((name) => SampleMarkerMs[name] > 0)

      assert.deepStrictEqual(staged.toSorted(), ["door", "push", "rewind", "sentinel", "wait"])

      for (const name of staged) {
        for (const sample of CueSamples[name]) {
          assert.approximately(measured.get(sample) ?? Number.NaN, SampleMarkerMs[name], 4, sample)
        }
      }
    })
  )
})
