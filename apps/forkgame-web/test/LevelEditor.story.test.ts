/**
 * The level editor's proof as a story: a proof answers only for the draft it proved, and an edit while one runs
 * interrupts it.
 */
import { Story } from "@effect/ui/testing"
import { assert, layer } from "@effect/vitest"
import { Effect, Schema } from "effect"

import { LevelEditorMessage, LevelEditorNoDeps, ProveLevel } from "#components/LevelEditor"
import { BuiltinLevels } from "#domain/Level"

import { runPending, settle, TestServices } from "./fixtures.ts"

const first = BuiltinLevels[0]!
const isEditorMessage = Schema.is(LevelEditorMessage)

layer(TestServices, { timeout: "120 seconds", excludeTestServices: true })("LevelEditor story", (it) => {
  it.effect("an edit during a proof interrupts it, and a proof for an older draft changes nothing", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(LevelEditorNoDeps, { initialLevel: first, sound: false, shortcuts: true })
      s.send(LevelEditorMessage.RequestedProve()).expectExact(ProveLevel)
      assert.isTrue(s.model.proving)
      const proved = s.model.revision
      // The VM finishes the proof of the opening draft, but the editor hears of it only after an edit.
      const stale = yield* runPending(s, ProveLevel)
      assert.isTrue(isEditorMessage(stale) && stale._tag === "SucceededProveLevel" && stale.revision === proved)

      s.send(LevelEditorMessage.ClickedMoreTurns())
      const [edited] = s.current.emitted
      assert.strictEqual(edited?._tag, "Edited")
      s.emitted(edited!)
      assert.isFalse(s.model.proving, "the edit ends the wait for the old proof")
      assert.notStrictEqual(s.model.revision, proved)
      assert.strictEqual(s.interrupted.length, 1, "the running proof was interrupted")
      s.expectNone()

      // Had it answered anyway, neither its success nor a failure touches the edited draft.
      const before = s.model
      if (isEditorMessage(stale)) s.send(stale)
      s.send(LevelEditorMessage.FailedProveLevel({ revision: proved, kind: "vm", message: "late" }))
      assert.strictEqual(s.model, before)
      assert.isNull(s.model.proof)
      assert.isNull(s.model.error)

      // A VM failure on the active draft records `errorKind: "vm"` rather than blaming the board as invalid.
      s.send(LevelEditorMessage.RequestedProve()).expectExact(ProveLevel)
      s.send(LevelEditorMessage.FailedProveLevel({ revision: s.model.revision, kind: "vm", message: "worker crashed" }))
      assert.isFalse(s.model.proving)
      assert.strictEqual(s.model.error, "worker crashed")
      assert.strictEqual(s.model.errorKind, "vm")

      // A proof of the edited draft answers for it.
      s.send(LevelEditorMessage.RequestedProve()).expectExact(ProveLevel)
      yield* settle(s, ProveLevel)
      const answered = s.model
      assert.isFalse(answered.proving)
      assert.isTrue(answered.proof?.solvable)
      assert.strictEqual(answered.maxTurns, first.maxTurns + 1)
    }).pipe(Effect.scoped)
  )

  it.effect("Clear with no patrols changes nothing, so the proof stands", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(LevelEditorNoDeps, { initialLevel: first, sound: false, shortcuts: true })
      s.send(LevelEditorMessage.RequestedProve()).expectExact(ProveLevel)
      yield* settle(s, ProveLevel)
      assert.lengthOf(s.model.tracks, 0)
      assert.isTrue(s.model.proof?.solvable)
      const proved = s.model
      s.send(LevelEditorMessage.ClickedClearPatrols()).expectNone()
      assert.strictEqual(s.model, proved)
      assert.deepStrictEqual(s.current.emitted, [], "no edit is reported")
    }).pipe(Effect.scoped)
  )

  it.effect("an edit that walls over or cuts off a patrol's tile drops that patrol and puts it down", () =>
    Effect.gen(function* () {
      const sentinel = BuiltinLevels[4]!
      const s = yield* Story.make(LevelEditorNoDeps, { initialLevel: sentinel, sound: false, shortcuts: true })
      /** Sends an edit and takes the draft it reports. */
      const edit = (message: LevelEditorMessage) => {
        s.send(message)
        const [edited] = s.current.emitted
        assert.strictEqual(edited?._tag, "Edited")
        s.emitted(edited!)
        return edited!
      }
      // A second patrol in hand, on row 3: [2, 2] → [2, 3].
      s.send(LevelEditorMessage.ClickedNewPatrol())
      edit(LevelEditorMessage.RequestedPaintBoard({ tile: 16 }))
      edit(LevelEditorMessage.RequestedPaintBoard({ tile: 17 }))
      assert.strictEqual(s.model.activeTrack, 1)
      assert.lengthOf(s.model.tracks, 2)
      // One row shorter cuts off the first patrol (on row 8); the one in hand moves up to first.
      const shorter = edit(LevelEditorMessage.ClickedShorter())
      assert.deepStrictEqual(s.model.tracks, [
        {
          path: [
            [2, 2],
            [2, 3],
          ],
          phase: 0,
        },
      ])
      assert.strictEqual(s.model.activeTrack, 0)
      assert.isTrue(shorter._tag === "Edited" && shorter.level.tracks?.length === 1)
      // A wall over the patrol in hand drops it, and nothing is in hand.
      s.send(LevelEditorMessage.ToggledPalette({ tools: ["#"] }))
      const walled = edit(LevelEditorMessage.RequestedPaintBoard({ tile: 17 }))
      assert.deepStrictEqual(s.model.tracks, [])
      assert.isNull(s.model.activeTrack)
      assert.isTrue(walled._tag === "Edited" && walled.level.tracks === undefined)
    }).pipe(Effect.scoped)
  )

  it.effect("a 1-tile patrol is unfinished: Prove, Play, New patrol and Phase refuse until its second tile", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(LevelEditorNoDeps, { initialLevel: first, sound: false, shortcuts: true })
      const edit = (message: LevelEditorMessage) => {
        s.send(message)
        const [edited] = s.current.emitted
        assert.strictEqual(edited?._tag, "Edited")
        s.emitted(edited!)
      }
      s.send(LevelEditorMessage.ClickedNewPatrol()).expectNone()
      // Row 3, column 4 is floor.
      edit(LevelEditorMessage.RequestedPaintBoard({ tile: 17 }))
      assert.deepStrictEqual(s.model.tracks, [{ path: [[2, 3]], phase: 0 }])
      const held = s.model.tracks

      // Neither a proof nor a play goes ahead with the patrol silently left out.
      s.send(LevelEditorMessage.RequestedProve()).expectNone()
      assert.strictEqual(s.model.error, "Finish or clear the 1-tile patrol (a patrol needs at least 2 tiles)")
      assert.isNull(s.model.proof)
      assert.isFalse(s.model.proving)
      s.send(LevelEditorMessage.RequestedPlay()).expectNone()
      assert.deepStrictEqual(s.current.emitted, [], "no level is played")

      // Nor does a second patrol begin, or the phase move.
      s.send(LevelEditorMessage.ClickedNewPatrol()).expectNone()
      assert.strictEqual(s.model.hint, "Finish or clear the current 1-tile patrol first")
      assert.strictEqual(s.model.activeTrack, 0)
      s.send(LevelEditorMessage.ClickedLaterPhase()).expectNone()
      assert.strictEqual(s.model.tracks, held)
      assert.deepStrictEqual(s.current.emitted, [], "no refusal reports a draft")

      // A tile beside it finishes it, and the proof and the play both carry it.
      edit(LevelEditorMessage.RequestedPaintBoard({ tile: 18 }))
      assert.isNull(s.model.error)
      s.send(LevelEditorMessage.RequestedProve()).expectExact(ProveLevel)
      yield* settle(s, ProveLevel)
      assert.isNotNull(s.model.proof)
      s.send(LevelEditorMessage.RequestedPlay())
      const [played] = s.current.emitted
      assert.isTrue(played?._tag === "RequestedPlay")
      if (played?._tag === "RequestedPlay")
        assert.deepStrictEqual(played.level.tracks, [
          {
            path: [
              [2, 3],
              [2, 4],
            ],
            phase: 0,
          },
        ])
      s.emitted(played!)
    }).pipe(Effect.scoped)
  )

  it.effect("a step past a stepper's limit is refused with a note, and the proof stands", () =>
    Effect.gen(function* () {
      // First Step is 7 wide and 6 tall; with 1 turn it can't be won.
      const s = yield* Story.make(LevelEditorNoDeps, {
        initialLevel: { ...first, maxTurns: 1 },
        sound: false,
        shortcuts: true,
      })
      s.send(LevelEditorMessage.RequestedProve()).expectExact(ProveLevel)
      yield* settle(s, ProveLevel)
      const proof = s.model.proof
      assert.isFalse(proof?.solvable)
      assert.isFalse(proof?.stats.truncated, "Unsolvable, not Unknown")
      const { revision } = s.model
      /** Sends a step that changes nothing, and checks it left the proof and reported no draft. */
      const refusedStep = (message: LevelEditorMessage, hint: string) => {
        s.send(message).expectNone()
        assert.strictEqual(s.model.hint, hint)
        assert.strictEqual(s.model.proof, proof)
        assert.strictEqual(s.model.revision, revision)
        assert.deepStrictEqual(s.current.emitted, [], "no edit is reported")
      }
      refusedStep(LevelEditorMessage.ClickedFewerTurns(), "Turn limit is 1–256")
      assert.strictEqual(s.model.maxTurns, 1)
      refusedStep(LevelEditorMessage.ClickedShorter(), "A level is 6–8 tiles tall")
      refusedStep(LevelEditorMessage.ClickedEarlierPhase(), "Lay a patrol of two tiles or more first")

      const top = yield* Story.make(LevelEditorNoDeps, {
        initialLevel: { ...first, maxTurns: 256 },
        sound: false,
        shortcuts: true,
      })
      top.send(LevelEditorMessage.ClickedMoreTurns()).expectNone()
      assert.strictEqual(top.model.maxTurns, 256)
      assert.strictEqual(top.model.hint, "Turn limit is 1–256")
      assert.strictEqual(top.model.revision, 0)
      assert.deepStrictEqual(top.current.emitted, [], "no edit is reported")
    }).pipe(Effect.scoped)
  )
})
