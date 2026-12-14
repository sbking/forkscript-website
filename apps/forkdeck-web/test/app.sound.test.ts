import { Story } from "@effect/ui/testing"
import { assert, describe, it, layer } from "@effect/vitest"
import { Effect } from "effect"

import { FxTiming, HeavyStrikeDamage } from "#domain/fx-sound"
import type { PlayFx } from "#domain/play-fx"
import { cue, StrikeRingMs, verdictAtMs, verdictCue } from "#domain/sound-score"
import type { ScheduledCue } from "#domain/sound-score"
import type { HandCard, TurnNode, TurnOutcome } from "#domain/turn"

import { OpenSession, SolveNode, StepCard } from "../src/app-commands.ts"
import { keyMessage } from "../src/app-keys.ts"
import type { KeyFacts } from "../src/app-keys.ts"
import { Messages } from "../src/app-message.ts"
import type { AppModel } from "../src/app-state.ts"
import { AppNoDeps } from "../src/app.ts"
import { initialOf, restoredModel, routeAt, settle, TestServices, uidOf } from "./fixtures.ts"

const defined = <T>(value: T | null | undefined, what: string): T => {
  if (value === null || value === undefined) {
    throw new Error(`expected ${what}`)
  }

  return value
}

const dealtStory = (url: string, puzzle: "brass-warden" | "gilded-sentinel" = "brass-warden") =>
  Effect.gen(function* dealt() {
    const s = yield* Story.make(AppNoDeps, { route: routeAt(url) })

    s.loaded("initial", yield* initialOf(puzzle))
    yield* settle(s, OpenSession)

    return s
  })

const activeOf = (model: AppModel): TurnNode => {
  const timeline = defined(model.timeline, "a dealt timeline")

  return defined(timeline.nodes[timeline.activeId], "the active node")
}

const fxOf = (model: AppModel): PlayFx => defined(model.playFx, "a play's fx")

const names = (cues: readonly ScheduledCue[]) => cues.map((scheduled) => `${scheduled.cue}@${scheduled.delayMs}`)

const key = (name: string): KeyFacts => ({
  key: name,
  shift: false,
  ctrl: false,
  alt: false,
  meta: false,
  repeat: false,
  editable: false,
  composing: false,
  defaultPrevented: false,
  modal: false,
})

const popupFullMs = FxTiming.popupLeadMs + FxTiming.popupRiseMs

const outcome = (result: TurnOutcome["result"]): TurnOutcome => ({
  result,
  enemyHp: result === "lethal" ? 0 : 3,
  overkill: 0,
  heroHp: result === "dead" ? 0 : 20,
  heroBlock: 0,
  damageDealt: 33,
  damageTaken: 0,
  plays: 4,
  poisonTick: 0,
})

const unplayable = (hand: readonly HandCard[]): HandCard =>
  defined(
    hand.find((card) => card.card === "twin-slash" && !card.playable),
    "an unplayable Twin Slash"
  )

layer(TestServices, { timeout: "180 seconds", excludeTestServices: true })("App sound", (test) => {
  describe("a step's score", () => {
    test.effect("deals with the hand coming off the deck", () =>
      Effect.gen(function* deals() {
        const s = yield* dealtStory("/?mode=hand")

        assert.isTrue(s.model.sound)
        assert.deepStrictEqual(names(s.model.sfx.cues), ["card-draw@0", "card-draw@55", "card-draw@110"])
      })
    )

    test.effect("snaps the card as its flight mounts and lands every hit of a multi-hit attack on the recoil", () =>
      Effect.gen(function* multiHit() {
        const s = yield* dealtStory("/?mode=hand")
        const before = s.model.sfx.seq

        s.send(Messages.RequestedPlayCard({ uid: uidOf(activeOf(s.model).view, "arc-coil") }))
        assert.strictEqual(s.model.sfx.seq, before, "nothing sounds until the step lands with its flight")
        yield* settle(s, StepCard)
        assert.strictEqual(s.model.sfx.seq, before + 1)
        assert.deepStrictEqual(names(s.model.sfx.cues), [
          "card-play@0",
          "hit-light@100",
          "hit-light@170",
          "hit-light@240",
          "hit-light@310",
        ])
        assert.deepStrictEqual(s.model.sfx.cues, fxOf(s.model).sound, "the score is the PlayFx's own")
        assert.isBelow(2, HeavyStrikeDamage)
      })
    )

    test.effect("voices a debuff as its popup rises", () =>
      Effect.gen(function* debuff() {
        const s = yield* dealtStory("/?mode=hand")

        s.send(Messages.RequestedPlayCard({ uid: uidOf(activeOf(s.model).view, "hex") }))
        yield* settle(s, StepCard)
        assert.include(names(s.model.sfx.cues), `debuff@${FxTiming.popupLeadMs + FxTiming.popupVoiceMs}`)
        assert.isTrue(fxOf(s.model).enemyPopups.some((popup) => popup.tone === "debuff"))
      })
    )

    test.effect(
      "blooms the win after the killing blow, then undo rewinds, a bead steps forward, and the root refuses",
      () =>
        Effect.gen(function* lethalThenTimeline() {
          const s = yield* dealtStory("/?mode=hand")

          for (const card of ["hex", "cogwork-fury", "arc-coil", "quick-dagger"] as const) {
            s.send(Messages.RequestedPlayCard({ uid: uidOf(activeOf(s.model).view, card) }))
            yield* settle(s, StepCard)
          }

          s.send(Messages.RequestedEndTurn())
          yield* settle(s, StepCard)
          assert.strictEqual(activeOf(s.model).view.outcome?.result, "lethal")

          const { cues } = s.model.sfx

          const win = defined(
            cues.find((scheduled) => scheduled.cue === "win"),
            "the win"
          )

          assert.strictEqual(cues[0]?.cue, "end-turn")
          assert.strictEqual(win.delayMs, verdictAtMs(fxOf(s.model).sound, popupFullMs))
          assert.isAtLeast(win.delayMs, popupFullMs)

          for (const strike of cues.filter((scheduled) => scheduled.cue.startsWith("hit-"))) {
            assert.isAtLeast(win.delayMs, strike.delayMs + StrikeRingMs)
          }

          const end = activeOf(s.model).id

          s.send(Messages.RequestedUndo()).expectNone()
          assert.deepStrictEqual(names(s.model.sfx.cues), ["rewind@0"])
          s.send(Messages.PickedBead({ id: end })).expectNone()
          assert.deepStrictEqual(names(s.model.sfx.cues), ["forward@0"])
          s.send(Messages.RequestedResetTurn()).expectNone()
          assert.deepStrictEqual(names(s.model.sfx.cues), ["rewind@0"])

          const { seq } = s.model.sfx

          s.send(Messages.RequestedUndo()).expectNone()
          assert.deepStrictEqual(names(s.model.sfx.cues), ["deny@0"])
          assert.strictEqual(s.model.sfx.seq, seq + 1)
          s.send(Messages.RequestedPlayCard({ uid: uidOf(activeOf(s.model).view, "hex") })).expectNone()
          assert.strictEqual(s.model.sfx.cues[0]?.cue, "card-play")
          assert.deepStrictEqual(s.model.sfx.cues, fxOf(s.model).sound)
        })
    )

    test.effect("refuses a card that can't be played now with a soft deny", () =>
      Effect.gen(function* refuses() {
        const s = yield* dealtStory("/?mode=hand&puzzle=gilded-sentinel", "gilded-sentinel")

        for (const card of ["bash", "strike"] as const) {
          s.send(Messages.RequestedPlayCard({ uid: uidOf(activeOf(s.model).view, card) }))
          yield* settle(s, StepCard)
        }

        s.send(Messages.RequestedPlayCard({ uid: unplayable(activeOf(s.model).view.hand).uid })).expectNone()
        assert.deepStrictEqual(names(s.model.sfx.cues), ["deny@0"])
      })
    )

    test.effect("chimes when Prove Lethal's proof lands", () =>
      Effect.gen(function* proves() {
        const s = yield* dealtStory("/?mode=hand")

        s.send(Messages.RequestedPlayCard({ uid: uidOf(activeOf(s.model).view, "hex") }))
        yield* settle(s, StepCard)

        const { seq } = s.model.sfx

        s.send(Messages.RequestedProveLethal())
        assert.strictEqual(s.model.sfx.seq, seq, "a new proof sounds when it lands, not when asked")
        yield* settle(s, SolveNode)
        assert.deepStrictEqual(names(s.model.sfx.cues), ["solver-done@0"])
      })
    )
  })

  describe("the sound toggle", () => {
    test.effect("mutes with M, schedules nothing while muted, and ticks when sound comes back", () =>
      Effect.gen(function* mutes() {
        const s = yield* dealtStory("/?mode=hand")
        const toggle = defined(keyMessage(s.model, key("M")), "the M key's message")

        assert.deepStrictEqual(toggle, Messages.ToggledSound())
        assert.isUndefined(keyMessage(s.model, { ...key("m"), editable: true }), "not while typing")
        s.send(toggle).expectNone()
        assert.isFalse(s.model.sound)

        const { seq } = s.model.sfx

        s.send(Messages.RequestedPlayCard({ uid: uidOf(activeOf(s.model).view, "hex") }))
        yield* settle(s, StepCard)
        s.send(Messages.RequestedUndo())
        assert.strictEqual(s.model.sfx.seq, seq, "a muted table schedules nothing")
        s.send(Messages.ToggledSound()).expectNone()
        assert.isTrue(s.model.sound)
        assert.deepStrictEqual(names(s.model.sfx.cues), ["tick@0"])
      })
    )

    test.effect("adopts the remembered preference, and history keeps it but replays no score", () =>
      Effect.gen(function* remembers() {
        const s = yield* dealtStory("/?mode=hand")

        s.send(Messages.LoadedSoundPreference({ enabled: false })).expectNone()
        assert.isFalse(s.model.sound)
        s.send(Messages.LoadedSoundPreference({ enabled: true })).expectNone()
        s.send(Messages.RequestedPlayCard({ uid: uidOf(activeOf(s.model).view, "hex") }))
        yield* settle(s, StepCard)

        const restored = restoredModel(s.model, { route: s.model.route })

        assert.isTrue(restored.sound)
        assert.strictEqual(restored.sfx.seq, s.model.sfx.seq)
        assert.isEmpty(restored.sfx.cues)
      })
    )
  })
})

describe("verdicts", () => {
  it("blooms a win, knocks a death, and knocks a turn that ends short only when exact lethal is the goal", () => {
    assert.deepStrictEqual(verdictCue(outcome("lethal"), "max-damage", 300), cue("win", 300))
    assert.deepStrictEqual(
      verdictCue({ ...outcome("lethal"), overkill: 1 }, "exact-lethal", 300),
      cue("solver-done", 300)
    )
    assert.deepStrictEqual(verdictCue(outcome("dead"), "max-survival", 300), cue("loss", 300))
    assert.deepStrictEqual(verdictCue(outcome("survived"), "exact-lethal", 260), cue("loss", 260, 0.85))
    assert.isNull(verdictCue(outcome("survived"), "max-survival", 260))
    assert.isNull(verdictCue(null, "exact-lethal", 260))
  })

  it("waits for the first popup to rise and the last strike to ring", () => {
    assert.strictEqual(verdictAtMs([cue("card-play"), cue("hit-light", 310)], popupFullMs), 310 + StrikeRingMs)
    assert.strictEqual(verdictAtMs([cue("end-turn")], popupFullMs), popupFullMs)
  })
})
