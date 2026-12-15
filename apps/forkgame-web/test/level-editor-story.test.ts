import { Story } from "@effect/ui/testing"
import { assert, layer } from "@effect/vitest"
import { Predicate, Effect, Schema } from "effect"

import { LevelEditorMessageSchema, LevelEditorNoDeps, ProveLevel } from "#components/level-editor"
import type { LevelEditorMessage } from "#components/level-editor"
import { BuiltinLevels } from "#domain/level"

import { runPending, settle, TestServices } from "./fixtures.ts"
import { required } from "./required.ts"

const [first] = BuiltinLevels

const isEditorMessage = Schema.is(LevelEditorMessageSchema)

layer(TestServices, { excludeTestServices: true })("LevelEditor story", (it) => {
  it.effect("an edit during a proof interrupts it, and a proof for an older draft changes nothing", () =>
    Effect.gen(function* verifyAnEditDuringAProofInterruptsItAndAProofForAn() {
      const s = yield* Story.make(LevelEditorNoDeps, { initialLevel: first, sound: false, shortcuts: true })
      s.send(LevelEditorMessageSchema.RequestedProve()).expectExact(ProveLevel)
      assert.isTrue(s.model.proving)
      const proved = s.model.revision

      const stale = yield* runPending(s, ProveLevel)
      assert.isTrue(
        isEditorMessage(stale) && Predicate.isTagged(stale, "SucceededProveLevel") && stale.revision === proved
      )

      s.send(LevelEditorMessageSchema.ClickedMoreTurns())
      const [edited] = s.current.emitted
      assert.strictEqual(edited?._tag, "Edited")
      s.emitted(required(edited))
      assert.isFalse(s.model.proving, "the edit ends the wait for the old proof")
      assert.notStrictEqual(s.model.revision, proved)
      assert.strictEqual(s.interrupted.length, 1, "the running proof was interrupted")
      s.expectNone()

      const before = s.model

      if (isEditorMessage(stale)) {
        s.send(stale)
      }

      s.send(LevelEditorMessageSchema.FailedProveLevel({ revision: proved, kind: "vm", message: "late" }))
      assert.strictEqual(s.model, before)
      assert.isNull(s.model.proof)
      assert.isNull(s.model.error)

      s.send(LevelEditorMessageSchema.RequestedProve()).expectExact(ProveLevel)
      s.send(
        LevelEditorMessageSchema.FailedProveLevel({ revision: s.model.revision, kind: "vm", message: "worker crashed" })
      )
      assert.isFalse(s.model.proving)
      assert.strictEqual(s.model.error, "worker crashed")
      assert.strictEqual(s.model.errorKind, "vm")

      s.send(LevelEditorMessageSchema.RequestedProve()).expectExact(ProveLevel)
      yield* settle(s, ProveLevel)
      const answered = s.model
      assert.isFalse(answered.proving)
      assert.isTrue(answered.proof?.solvable)
      assert.strictEqual(answered.maxTurns, first.maxTurns + 1)
    }).pipe(Effect.scoped)
  )

  it.effect("Clear with no patrols changes nothing, so the proof stands", () =>
    Effect.gen(function* verifyClearWithNoPatrolsChangesNothingSoTheProofSt() {
      const s = yield* Story.make(LevelEditorNoDeps, { initialLevel: first, sound: false, shortcuts: true })
      s.send(LevelEditorMessageSchema.RequestedProve()).expectExact(ProveLevel)
      yield* settle(s, ProveLevel)
      assert.lengthOf(s.model.tracks, 0)
      assert.isTrue(s.model.proof?.solvable)
      const proved = s.model
      s.send(LevelEditorMessageSchema.ClickedClearPatrols()).expectNone()
      assert.strictEqual(s.model, proved)
      assert.deepStrictEqual(s.current.emitted, [], "no edit is reported")
    }).pipe(Effect.scoped)
  )

  it.effect("an edit that walls over or cuts off a patrol's tile drops that patrol and puts it down", () =>
    Effect.gen(function* verifyAnEditThatWallsOverOrCutsOffAPatrolSTileDrop() {
      const { 4: sentinel } = BuiltinLevels
      const s = yield* Story.make(LevelEditorNoDeps, { initialLevel: sentinel, sound: false, shortcuts: true })

      const edit = (message: LevelEditorMessage) => {
        s.send(message)
        const [edited] = s.current.emitted
        assert.strictEqual(edited?._tag, "Edited")
        s.emitted(required(edited))

        return required(edited)
      }

      s.send(LevelEditorMessageSchema.ClickedNewPatrol())
      edit(LevelEditorMessageSchema.RequestedPaintBoard({ tile: 16 }))
      edit(LevelEditorMessageSchema.RequestedPaintBoard({ tile: 17 }))
      assert.strictEqual(s.model.activeTrack, 1)
      assert.lengthOf(s.model.tracks, 2)

      const shorter = edit(LevelEditorMessageSchema.ClickedShorter())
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
      assert.isTrue(Predicate.isTagged(shorter, "Edited") && shorter.level.tracks?.length === 1)

      s.send(LevelEditorMessageSchema.ToggledPalette({ tools: ["#"] }))
      const walled = edit(LevelEditorMessageSchema.RequestedPaintBoard({ tile: 17 }))
      assert.deepStrictEqual(s.model.tracks, [])
      assert.isNull(s.model.activeTrack)
      assert.isTrue(Predicate.isTagged(walled, "Edited") && walled.level.tracks === undefined)
    }).pipe(Effect.scoped)
  )

  it.effect("a 1-tile patrol is unfinished: Prove, Play, New patrol and Phase refuse until its second tile", () =>
    Effect.gen(function* verifyA1TilePatrolIsUnfinishedProvePlayNewPatrolAn() {
      const s = yield* Story.make(LevelEditorNoDeps, { initialLevel: first, sound: false, shortcuts: true })

      const edit = (message: LevelEditorMessage) => {
        s.send(message)
        const [edited] = s.current.emitted
        assert.strictEqual(edited?._tag, "Edited")
        s.emitted(required(edited))
      }

      s.send(LevelEditorMessageSchema.ClickedNewPatrol()).expectNone()

      edit(LevelEditorMessageSchema.RequestedPaintBoard({ tile: 17 }))
      assert.deepStrictEqual(s.model.tracks, [{ path: [[2, 3]], phase: 0 }])
      const held = s.model.tracks

      s.send(LevelEditorMessageSchema.RequestedProve()).expectNone()
      assert.strictEqual(s.model.error, "Finish or clear the 1-tile patrol (a patrol needs at least 2 tiles)")
      assert.isNull(s.model.proof)
      assert.isFalse(s.model.proving)
      s.send(LevelEditorMessageSchema.RequestedPlay()).expectNone()
      assert.deepStrictEqual(s.current.emitted, [], "no level is played")

      s.send(LevelEditorMessageSchema.ClickedNewPatrol()).expectNone()
      assert.strictEqual(s.model.hint, "Finish or clear the current 1-tile patrol first")
      assert.strictEqual(s.model.activeTrack, 0)
      s.send(LevelEditorMessageSchema.ClickedLaterPhase()).expectNone()
      assert.strictEqual(s.model.tracks, held)
      assert.deepStrictEqual(s.current.emitted, [], "no refusal reports a draft")

      edit(LevelEditorMessageSchema.RequestedPaintBoard({ tile: 18 }))
      assert.isNull(s.model.error)
      s.send(LevelEditorMessageSchema.RequestedProve()).expectExact(ProveLevel)
      yield* settle(s, ProveLevel)
      assert.isNotNull(s.model.proof)
      s.send(LevelEditorMessageSchema.RequestedPlay())
      const [played] = s.current.emitted
      assert.isTrue(Predicate.isTagged(played, "RequestedPlay"))

      if (Predicate.isTagged(played, "RequestedPlay")) {
        assert.deepStrictEqual(played.level.tracks, [
          {
            path: [
              [2, 3],
              [2, 4],
            ],
            phase: 0,
          },
        ])
      }

      s.emitted(required(played))
    }).pipe(Effect.scoped)
  )

  it.effect("a step past a stepper's limit is refused with a note, and the proof stands", () =>
    Effect.gen(function* verifyAStepPastAStepperSLimitIsRefusedWithANoteAnd() {
      const s = yield* Story.make(LevelEditorNoDeps, {
        initialLevel: { ...first, maxTurns: 1 },
        sound: false,
        shortcuts: true,
      })

      s.send(LevelEditorMessageSchema.RequestedProve()).expectExact(ProveLevel)
      yield* settle(s, ProveLevel)
      const { proof } = s.model
      assert.isFalse(proof?.solvable)
      assert.isFalse(proof?.stats.truncated, "Unsolvable, not Unknown")
      const { revision } = s.model

      const refusedStep = (message: LevelEditorMessage, hint: string) => {
        s.send(message).expectNone()
        assert.strictEqual(s.model.hint, hint)
        assert.strictEqual(s.model.proof, proof)
        assert.strictEqual(s.model.revision, revision)
        assert.deepStrictEqual(s.current.emitted, [], "no edit is reported")
      }

      refusedStep(LevelEditorMessageSchema.ClickedFewerTurns(), "Turn limit is 1–256")
      assert.strictEqual(s.model.maxTurns, 1)
      refusedStep(LevelEditorMessageSchema.ClickedShorter(), "A level is 6–8 tiles tall")
      refusedStep(LevelEditorMessageSchema.ClickedEarlierPhase(), "Lay a patrol of two tiles or more first")

      const top = yield* Story.make(LevelEditorNoDeps, {
        initialLevel: { ...first, maxTurns: 256 },
        sound: false,
        shortcuts: true,
      })

      top.send(LevelEditorMessageSchema.ClickedMoreTurns()).expectNone()
      assert.strictEqual(top.model.maxTurns, 256)
      assert.strictEqual(top.model.hint, "Turn limit is 1–256")
      assert.strictEqual(top.model.revision, 0)
      assert.deepStrictEqual(top.current.emitted, [], "no edit is reported")
    }).pipe(Effect.scoped)
  )
})
