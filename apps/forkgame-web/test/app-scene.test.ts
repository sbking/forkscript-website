import { Command, Router } from "@effect/ui"
import { Dialog, DialogEvents, Tabs, TabsEvents, ToggleGroup, ToggleGroupEvents } from "@effect/ui-kit"
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, describe, it as test, layer } from "@effect/vitest"
import { Predicate, Effect, Schema } from "effect"

import {
  CodeModal,
  CodeModalEventsSchema,
  CodeModalNoDeps,
  CopyCode,
  ObserveCodeOverflow,
  FutureSearchSource,
  PuzzleLoopSource,
} from "#components/code-modal"
import { DrawBoard, GameStage, GameStageEventsSchema } from "#components/game-stage"
import {
  LevelEditor,
  LevelEditorEventsSchema,
  LevelEditorNoDeps,
  PaintSwatch,
  ProveLevel,
} from "#components/level-editor"
import { SealModal, SealModalEventsSchema } from "#components/seal-modal"
import { FollowActive, TimelineTree, TimelineTreeEventsSchema } from "#components/timeline-tree"
import { ExposeForkgameTools, WebMcpBridge, WebMcpBridgeEvents } from "#components/web-mcp-bridge"
import { previewBoard } from "#domain/board"
import { EditorTools, NodeIdSchema } from "#domain/game-state"
import type { Move, TimelineNode } from "#domain/game-state"
import { BuiltinLevels, LevelSchema } from "#domain/level"
import { encodeCustomLevel } from "#domain/seal-token"
import type { StageScene } from "#domain/stage"
import { layoutTree } from "#domain/timeline"
import type { TimelineGraph } from "#domain/timeline"

import {
  JumpToNode,
  LoadPreferences,
  OpenSession,
  ReadSaveLink,
  RunForesight,
  SavePreferences,
  StepMove,
  WaitBeforeDismissal,
  WakeSave,
} from "../src/app-commands.ts"
import { Messages } from "../src/app-message.ts"
import { AppNoDeps } from "../src/app.ts"
import { opening } from "./agent-view.ts"
import { decodeNavigation, routeAt, settle, snapshotOf, TestServices } from "./fixtures.ts"
import { required } from "./required.ts"

const [first] = BuiltinLevels

const { 3: crossfire, 4: sentinel } = BuiltinLevels

const cls = (name: string) => Locator.className(name)

const quiet = { sound: false, progress: { "first-step": 7 } }

const verdict = Locator.inside(cls("foresight"), cls("verdict"))

const open = (url = "/", level = first) =>
  Effect.gen(function* verifyOpen() {
    const snapshot = yield* snapshotOf(level)
    const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt(url) })
    const expected = `Solvable in ${required(snapshot.insight).optimalMoves.length} moves`

    s.loaded("initial", snapshot)
      .expect(cls("turn-now"))
      .toHaveText("0")
      .expect(verdict)
      .toHaveText(expected)
      .resolve(LoadPreferences, Messages.CompletedLoadPreferences({ preferences: quiet }))
      .resolve(ReadSaveLink, Messages.CompletedReadSaveLink({ hash: "" }))
    yield* settle(s, OpenSession)

    s.expectNone().expect(cls("foresight")).toHaveAttribute("data-state", "win").expect(verdict).toHaveText(expected)

    return s
  })

type AppScene = Effect.Success<ReturnType<typeof open>>

const expectGuideSwatches = (scene: AppScene) => {
  for (const symbol of ["@", "G", "B", ">", "S", "D", "C", "X", "patrol"]) {
    scene.expectMount(PaintSwatch({ symbol }))
  }
}

const press = (s: AppScene, key: string) =>
  Effect.gen(function* verifyPress() {
    s.fireDocument("keydown", { key }).expectDefaultPrevented().expectExact(StepMove)
    yield* settle(s, StepMove)
  })

const solved = () =>
  Effect.gen(function* verifySolved() {
    const keys: Readonly<Record<Move, string>> = { N: "w", S: "s", E: "d", W: "a", WAIT: " " }
    const solution = required((yield* snapshotOf(first)).insight).optimalMoves
    const s = yield* open()

    for (const move of solution) {
      yield* press(s, keys[move])
    }

    yield* settle(s, SavePreferences)
    s.expect(cls("banner"))
      .toHaveAttribute("data-state", "win")
      .expect(cls("turn-now"))
      .toHaveText(String(solution.length))

    return s
  })

const pushedRoute = (s: AppScene) => {
  const push = s.pending.find((pending) => pending.command.name === Command.nameOf(Router.Push))
  assert.isDefined(push, "a navigation is pending")

  return decodeNavigation(required(push).command.args).route
}

layer(TestServices, { excludeTestServices: true })("App scene", (it) => {
  it.effect("shows the level, its turn counter, pips, best and par, and the six plates", () =>
    Effect.gen(function* verifyShowsTheLevelItsTurnCounterPipsBestAndParAnd() {
      const s = yield* open()
      s.expect(cls("lvl-name"))
        .toHaveText("First Step")
        .expect(Locator.inside(cls("lvl"), cls("label")))
        .toHaveText("LEVEL 01")
        .expect(cls("turn-now"))
        .toHaveText("0")
        .expect(cls("turn-max"))
        .toHaveText("/ 12")
        .expect(Locator.inside(cls("pips"), Locator.tag("i")))
        .toHaveCount(12)
        .expect(cls("meta"))
        .toHaveText("PAR 5BEST 7LEFT 12")
        .expect(cls("plate"))
        .toHaveCount(6)
        .expect(Locator.and(cls("plate"), cls("on")))
        .toHaveText(/First Step\s*par 5/u)
        .expect(Locator.and(cls("plate"), cls("solved")))
        .toHaveText(/✓ 7/u)

        .expect(verdict)
        .toHaveText("Solvable in 5 moves")
        .expect(Locator.inside(cls("foresight"), cls("badge")))
        .toHaveText("LIVE")
        .expect(Locator.inside(cls("foresight"), cls("telemetry")))
        .toHaveText(
          /^\d+ unique boards? · \d+ dead ends? · [\d.]+ msPress G for Ghost Trails, or F to trace the shortest route\.Tap Ghost Trails to preview futures, or Show Path for the route\.$/u
        )
        .expect(Locator.inside(cls("tape"), Locator.tag("i")))
        .toHaveCount(0)
        .expect(cls("power"))
        .toHaveCount(4)
        .expect(HtmlLocator.role("button", { name: /Ghost Trails/u }))
        .toHaveAttribute("aria-pressed", "false")
        .expect(Locator.and(cls("power"), cls("on")))
        .toHaveCount(0)
        .expect(HtmlLocator.role("button", { name: /Show Path/u }))
        .toHaveAttribute("aria-keyshortcuts", "F")
        .expect(HtmlLocator.role("button", { name: /Show Path/u }))
        .toHaveAttribute("aria-pressed", "false")
        .expect(HtmlLocator.role("button", { name: /Step Hint/u }))
        .toExist()
        .expect(HtmlLocator.role("button", { name: /Seal Turn/u }))
        .toHaveAttribute("aria-keyshortcuts", "L")
        .expect(Locator.inside(cls("util-strip"), cls("key")))
        .toHaveCount(4)

        .expect(HtmlLocator.role("button", { name: /Undo/u }))
        .toHaveAttribute("disabled", "")
        .expect(HtmlLocator.role("button", { name: /Redo/u }))
        .toHaveAttribute("disabled", "")
        .expect(HtmlLocator.role("button", { name: /Restart/u }))
        .toHaveAttribute("disabled", "")
        .expect(Locator.and(cls("key"), Locator.attr("disabled", "")))
        .toHaveCount(3)
        .expect(Locator.and(cls("power"), Locator.attr("disabled", "")))
        .toHaveCount(0)
        .expect(HtmlLocator.role("button", { name: /^L\s*Seal$/u }))
        .toHaveAttribute("aria-keyshortcuts", "L")
        .expect(HtmlLocator.role("button", { name: /Code/u }))
        .toHaveAttribute("aria-keyshortcuts", "I")
        .expect(Locator.attr("id", "demos-link"))
        .toHaveAttribute("href", "/")
        .expect(Locator.attr("id", "demos-link"))
        .toHaveText("←All 10 DemosDemos")
        .expect(cls("stage-caption"))
        .toHaveText(
          "Plain imperative puzzle rules. ForkScript keeps every paused turn alive so you can rewind, branch, and search futures without writing undoMove()."
        )
        .expect(cls("banner"))
        .toHaveAttribute("hidden", "")
        .expect(cls("app"))
        .toHaveAttribute("data-route", "Play")
    }).pipe(Effect.scoped)
  )

  it.effect("moves on WASD and arrows, and leaves keys typed into a field alone", () =>
    Effect.gen(function* verifyMovesOnWASDAndArrowsAndLeavesKeysTypedIntoAF() {
      const s = yield* open()
      yield* press(s, "s")
      s.expect(cls("turn-now"))
        .toHaveText("1")
        .expect(Locator.inside(cls("pips"), cls("used")))
        .toHaveCount(1)
        .expect(cls("meta"))
        .toHaveText(/LEFT 11/u)
      s.fireDocument("keydown", { key: "s", editable: true }).expectIgnored()
      s.fireDocument("keydown", { key: "s", ctrl: true }).expectIgnored()
      yield* press(s, "ArrowRight")
      s.expect(cls("turn-now")).toHaveText("2")
    }).pipe(Effect.scoped)
  )

  it.effect("F shows the known winning line and its tape at once, and F again hides it", () =>
    Effect.gen(function* verifyFShowsTheKnownWinningLineAndItsTapeAtOnceAnd() {
      const s = yield* open()
      s.fireDocument("keydown", { key: "f" })
        .expectDefaultPrevented()
        .expectNone()
        .expect(cls("foresight"))
        .toHaveAttribute("data-state", "win")
        .expect(verdict)
        .toHaveText("Solvable in 5 moves")
        .expect(Locator.inside(cls("tape"), Locator.tag("i")))
        .toHaveCount(5)
        .expect(HtmlLocator.role("button", { name: /Hide Path/u }))
        .toExist()
        .fireDocument("keydown", { key: "f" })
        .expectDefaultPrevented()
        .expectNone()
        .expect(Locator.inside(cls("tape"), Locator.tag("i")))
        .toHaveCount(0)
        .expect(HtmlLocator.role("button", { name: /Show Path/u }))
        .toExist()
    }).pipe(Effect.scoped)
  )

  it.effect("G previews sampled futures without the path; F shows the path; each toggles on its own", () =>
    Effect.gen(function* verifyGPreviewsSampledFuturesWithoutThePathFShowsT() {
      const s = yield* open()
      const tape = Locator.inside(cls("tape"), Locator.tag("i"))
      const telemetry = Locator.inside(cls("foresight"), cls("telemetry"))
      s.fireDocument("keydown", { key: "g" })
        .expectDefaultPrevented()
        .expectNone()
        .expect(HtmlLocator.role("button", { name: /Hide Ghosts/u }))
        .toHaveAttribute("aria-pressed", "true")
        .expect(HtmlLocator.role("button", { name: /Hide Ghosts/u }))
        .toHaveText(/trails active/u)

        .expect(HtmlLocator.role("button", { name: /Show Path/u }))
        .toHaveAttribute("aria-pressed", "false")
        .expect(tape)
        .toHaveCount(0)
        .expect(telemetry)
        .toHaveText(
          /Showing Ghost Trails — press F to trace the shortest route\.Showing Ghost Trails — tap Show Path for the route\.$/u
        )
        .fireDocument("keydown", { key: "f" })
        .expectDefaultPrevented()
        .expectNone()
        .expect(HtmlLocator.role("button", { name: /Hide Path/u }))
        .toHaveAttribute("aria-pressed", "true")
        .expect(HtmlLocator.role("button", { name: /Hide Ghosts/u }))
        .toHaveAttribute("aria-pressed", "true")
        .expect(tape)
        .toHaveCount(5)

        .fireDocument("keydown", { key: "g" })
        .expectNone()
        .expect(HtmlLocator.role("button", { name: /Ghost Trails/u }))
        .toHaveAttribute("aria-pressed", "false")
        .expect(tape)
        .toHaveCount(5)
        .fireDocument("keydown", { key: "f" })
        .expectNone()
        .expect(HtmlLocator.role("button", { name: /Show Path/u }))
        .toHaveAttribute("aria-pressed", "false")
        .expect(tape)
        .toHaveCount(0)
        .expect(Locator.and(cls("power"), cls("on")))
        .toHaveCount(0)
    }).pipe(Effect.scoped)
  )

  it.effect("a won board turns off every control that needs an active turn; Undo and Restart stay", () =>
    Effect.gen(function* verifyAWonBoardTurnsOffEveryControlThatNeedsAnActi() {
      const keys: Readonly<Record<Move, string>> = { N: "w", S: "s", E: "d", W: "a", WAIT: " " }
      const solution = required((yield* snapshotOf(first)).insight).optimalMoves
      const s = yield* open()

      for (const move of solution) {
        yield* press(s, keys[move])
      }

      yield* settle(s, SavePreferences)
      s.expect(cls("banner")).toHaveAttribute("data-state", "win")

      for (const name of [/Wait/u, /Ghost Trails/u, /Foresight|Show Path/u, /Step Hint/u, /Seal Turn/u]) {
        s.expect(HtmlLocator.role("button", { name })).toHaveAttribute("disabled", "")
      }

      s.expect(Locator.and(cls("power"), Locator.attr("disabled", "")))
        .toHaveCount(4)
        .expect(Locator.and(cls("key"), cls("util"), Locator.attr("disabled", "")))
        .toHaveCount(2)
    }).pipe(Effect.scoped)
  )

  it.effect("Enter on a focused Undo or Restart is that button's, never the next level", () =>
    Effect.gen(function* verifyEnterOnAFocusedUndoOrRestartIsThatButtonSNev() {
      const s = yield* solved()

      s.keydown(HtmlLocator.role("button", { name: /Undo/u }), "Enter")
        .expectDefaultPrevented()
        .expectExact(JumpToNode)
      yield* settle(s, JumpToNode)
      s.fireDocument("keydown", { key: "Enter", defaultPrevented: true })
        .expectIgnored()
        .expect(cls("turn-now"))
        .toHaveText("4")
        .expect(cls("banner"))
        .toHaveAttribute("hidden", "")
      s.fireDocument("keydown", { key: "Z", shift: true }).expectExact(JumpToNode)
      yield* settle(s, JumpToNode)
      s.expect(cls("banner")).toHaveAttribute("data-state", "win")

      s.keydown(HtmlLocator.role("button", { name: /Restart/u }), "Enter")
        .expectDefaultPrevented()
        .expectExact(JumpToNode)
      yield* settle(s, JumpToNode)
      s.fireDocument("keydown", { key: "Enter", defaultPrevented: true })
        .expectIgnored()
        .expect(cls("turn-now"))
        .toHaveText("0")

      s.keydown(HtmlLocator.role("button", { name: /Redo/u }), "Enter", { shift: true }).expectIgnored()
      s.keydown(HtmlLocator.role("button", { name: /Restart/u }), "Enter").expectIgnored()
    }).pipe(Effect.scoped)
  )

  it.effect("on a won board, Enter with no control focused takes the next level, as the banner's Enter does", () =>
    Effect.gen(function* verifyOnAWonBoardEnterWithNoControlFocusedTakesThe() {
      const s = yield* solved()
      s.fireDocument("keydown", { key: "Enter" }).expectDefaultPrevented().expectExact(Router.Push)
      assert.deepStrictEqual(pushedRoute(s), routeAt("/?level=bridge-burn"))
      s.resolve(Router.Push, "navigated")
    }).pipe(Effect.scoped)
  )

  it.effect("the focused win banner takes Enter as its click: the next level", () =>
    Effect.gen(function* verifyTheFocusedWinBannerTakesEnterAsItsClickTheNe() {
      const s = yield* solved()
      s.keydown(cls("banner"), "Enter").expectDefaultPrevented().expectExact(Router.Push)
      assert.deepStrictEqual(pushedRoute(s), routeAt("/?level=bridge-burn"))
      s.resolve(Router.Push, "navigated")
    }).pipe(Effect.scoped)
  )

  it.effect("Space on a focused button is that button's, never Wait", () =>
    Effect.gen(function* verifySpaceOnAFocusedButtonIsThatButtonSNeverWait() {
      const s = yield* open()
      yield* press(s, "s")
      s.expect(cls("turn-now")).toHaveText("1")

      s.keydown(HtmlLocator.role("button", { name: /Undo/u }), " ")
        .expectDefaultPrevented()
        .expectExact(JumpToNode)
      yield* settle(s, JumpToNode)
      s.fireDocument("keydown", { key: " ", defaultPrevented: true })
        .expectIgnored()
        .expect(cls("turn-now"))
        .toHaveText("0")

      s.keydown(HtmlLocator.role("button", { name: /Ghost Trails/u }), " ")
        .expectDefaultPrevented()
        .expectNone()
        .expect(HtmlLocator.role("button", { name: /Hide Ghosts/u }))
        .toHaveAttribute("aria-pressed", "true")
        .expect(cls("turn-now"))
        .toHaveText("0")
    }).pipe(Effect.scoped)
  )

  it.effect("while the session opens, the powers are off and Wait stays on; they turn on once it opens", () =>
    Effect.gen(function* verifyWhileTheSessionOpensThePowersAreOffAndWaitSt() {
      const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt("/") })
      s.loaded("initial", yield* snapshotOf(first))
        .resolve(LoadPreferences, Messages.CompletedLoadPreferences({ preferences: quiet }))
        .resolve(ReadSaveLink, Messages.CompletedReadSaveLink({ hash: "" }))
        .expectExact(OpenSession)

      for (const name of [/Ghost Trails/u, /Show Path/u, /Step Hint/u, /Seal Turn/u]) {
        s.expect(HtmlLocator.role("button", { name })).toHaveAttribute("disabled", "")
      }

      s.expect(Locator.and(cls("power"), Locator.attr("disabled", "")))
        .toHaveCount(4)

        .expect(Locator.and(cls("util"), Locator.attr("disabled", "")))
        .toHaveCount(3)
        .expect(HtmlLocator.role("button", { name: /Wait/u }))
        .toHaveAttribute("aria-keyshortcuts", "Space")

        .expectExact(OpenSession)
      yield* settle(s, OpenSession)
      s.expect(Locator.and(cls("power"), Locator.attr("disabled", ""))).toHaveCount(0)
      s.expectNone()
    }).pipe(Effect.scoped)
  )

  it.effect(
    "while a step runs, every control but Wait is off; Wait queues behind it, and all come back as it lands",
    () =>
      Effect.gen(function* verifyWhileAStepRunsEveryControlButWaitIsOffWaitQu() {
        const s = yield* open()
        yield* press(s, "s")
        yield* press(s, "d")
        s.fireDocument("keydown", { key: "z" }).expectExact(JumpToNode)
        yield* settle(s, JumpToNode)

        s.expect(cls("turn-now"))
          .toHaveText("1")
          .expect(Locator.and(cls("power"), Locator.attr("disabled", "")))
          .toHaveCount(0)
          .expect(Locator.and(cls("util"), Locator.attr("disabled", "")))
          .toHaveCount(0)
          .click(HtmlLocator.role("button", { name: /Wait/u }))
          .expectExact(StepMove)

        for (const name of [
          /Ghost Trails/u,
          /Foresight|Show Path/u,
          /Step Hint/u,
          /Seal Turn/u,
          /Undo/u,
          /Redo/u,
          /Restart/u,
        ]) {
          s.expect(HtmlLocator.role("button", { name })).toHaveAttribute("disabled", "")
        }

        s.expect(Locator.and(cls("power"), Locator.attr("disabled", "")))
          .toHaveCount(4)
          .expect(Locator.and(cls("util"), Locator.attr("disabled", "")))
          .toHaveCount(3)

          .click(HtmlLocator.role("button", { name: /Wait/u }))
          .expectExact(StepMove)
        yield* settle(s, StepMove)

        s.expectExact(StepMove)
          .expect(Locator.and(cls("power"), Locator.attr("disabled", "")))
          .toHaveCount(4)
        yield* settle(s, StepMove)
        s.expect(cls("turn-now"))
          .toHaveText("3")
          .expect(Locator.and(cls("power"), Locator.attr("disabled", "")))
          .toHaveCount(0)

          .expect(Locator.and(cls("util"), Locator.attr("disabled", "")))
          .toHaveCount(1)
          .expect(HtmlLocator.role("button", { name: /Redo/u }))
          .toHaveAttribute("disabled", "")
      }).pipe(Effect.scoped)
  )

  it.effect("a proven soft-lock has no path to show: the path's key says so and is off", () =>
    Effect.gen(function* verifyAProvenSoftLockHasNoPathToShowThePathSKeySay() {
      const s = yield* open()

      for (const key of ["a", "s", "d", "d"]) {
        yield* press(s, key)
      }

      s.fireDocument("keydown", { key: "f" }).expectExact(RunForesight)
      yield* settle(s, RunForesight)
      s.expect(cls("foresight"))
        .toHaveAttribute("data-state", "lock")
        .expect(HtmlLocator.role("button", { name: /No Path/u }))
        .toHaveAttribute("disabled", "")
        .expect(HtmlLocator.role("button", { name: /No Path/u }))
        .toHaveText(/proven locked/u)
        .expect(HtmlLocator.role("button", { name: /Step Hint/u }))
        .toHaveAttribute("disabled", "")

        .expect(Locator.and(cls("power"), Locator.attr("disabled", "")))
        .toHaveCount(2)
    }).pipe(Effect.scoped)
  )

  it.effect("on a turn that inherits a soft-lock's proof, F and H start nothing, as their buttons are off", () =>
    Effect.gen(function* verifyOnATurnThatInheritsASoftLockSProofFAndHStart() {
      const s = yield* open()

      for (const key of ["a", "s", "d", "d"]) {
        yield* press(s, key)
      }

      s.fireDocument("keydown", { key: "f" }).expectExact(RunForesight)
      yield* settle(s, RunForesight)
      yield* press(s, " ")
      s.expect(cls("turn-now"))
        .toHaveText("5")
        .expect(cls("foresight"))
        .toHaveAttribute("data-state", "lock")
        .expect(HtmlLocator.role("button", { name: /No Path/u }))
        .toHaveAttribute("disabled", "")
        .expect(HtmlLocator.role("button", { name: /Step Hint/u }))
        .toHaveAttribute("disabled", "")
        .fireDocument("keydown", { key: "f" })
        .expectNone()
        .fireDocument("keydown", { key: "h" })
        .expectNone()
        .expect(cls("foresight"))
        .toHaveAttribute("data-state", "lock")
        .expect(HtmlLocator.role("button", { name: /No Path/u }))
        .toHaveAttribute("disabled", "")
    }).pipe(Effect.scoped)
  )

  it.effect("Foresight searches a board it knows nothing about, saying so while it runs", () =>
    Effect.gen(function* verifyForesightSearchesABoardItKnowsNothingAboutSa() {
      const s = yield* open()

      yield* press(s, " ")
      s.expect(verdict)
        .toHaveText("Ready to search")
        .expect(Locator.inside(cls("foresight"), cls("telemetry")))
        .toHaveText("Press F to search future timelines from this turn.Tap Foresight to search future timelines.")
        .expect(HtmlLocator.role("button", { name: /Foresight/u }))
        .toExist()
        .fireDocument("keydown", { key: "f" })
        .expectExact(RunForesight)
        .expect(cls("foresight"))
        .toHaveAttribute("data-state", "busy")
        .expect(verdict)
        .toHaveText("Searching…")
        .expect(Locator.inside(cls("foresight"), cls("badge")))
        .toHaveText("SEARCHING")
      yield* settle(s, RunForesight)
      s.expect(verdict).toHaveText(/^(?:Solvable in \d+ moves?|Unwinnable from here|Inconclusive)$/u)
    }).pipe(Effect.scoped)
  )

  it.effect("a tap on the board and a pick on the timeline reach the VM", () =>
    Effect.gen(function* verifyATapOnTheBoardAndAPickOnTheTimelineReachTheV() {
      const s = yield* open()
      s.childEmit(GameStage, "play", GameStageEventsSchema.RequestedMove({ move: "S" })).expectExact(StepMove)
      yield* settle(s, StepMove)
      s.expect(cls("turn-now")).toHaveText("1")
      s.childEmit(TimelineTree, "timeline", TimelineTreeEventsSchema.Picked({ id: NodeIdSchema.make(0) })).expectExact(
        JumpToNode
      )
      yield* settle(s, JumpToNode)
      s.expect(cls("turn-now")).toHaveText("0")
    }).pipe(Effect.scoped)
  )

  it.effect("a death shows its banner, and the undo key is the way back", () =>
    Effect.gen(function* verifyADeathShowsItsBannerAndTheUndoKeyIsTheWayBac() {
      const s = yield* open("/?level=crossfire", crossfire)

      for (const key of ["s", "s", "d", "s", "d", "d"]) {
        yield* press(s, key)
      }

      s.expect(cls("banner"))
        .toHaveAttribute("data-state", "dead")
        .expect(cls("banner"))
        .toHaveText(/LASERED\s*turn 6\s*Z undo · R restart/u)
        .expect(Locator.inside(cls("foresight"), cls("verdict")))
        .toHaveText("Branch ended")
      s.click(cls("banner")).expectExact(JumpToNode)
      yield* settle(s, JumpToNode)
      s.expect(cls("turn-now")).toHaveText("5").expect(cls("banner")).toHaveAttribute("hidden", "")
    }).pipe(Effect.scoped)
  )

  it.effect("a wake pasted into the seal dialog opens the sealed turn", () =>
    Effect.gen(function* verifyAWakePastedIntoTheSealDialogOpensTheSealedTu() {
      const s = yield* open()
      s.click(HtmlLocator.role("button", { name: /^L\s*Seal$/u }))
      s.childEmit(SealModal, "seal-modal-0", SealModalEventsSchema.RequestedWake({ text: "#save=nope" })).expectExact(
        WakeSave
      )
      yield* settle(s, WakeSave)
      s.expect(HtmlLocator.role("status"))
        .toHaveText(/^Save did not resume/u)
        .resolve(WaitBeforeDismissal, Messages.CompletedWaitBeforeDismissal({ seq: 1 }))
        .expect(HtmlLocator.role("status"))
        .toBeAbsent()
    }).pipe(Effect.scoped)
  )

  it.effect(
    "one step along the winning line: the path button reads Foresight, its touch hint says so, and it shows the rest",
    () =>
      Effect.gen(function* verifyOneStepAlongTheWinningLineThePathButtonReads() {
        const s = yield* open()
        const telemetry = Locator.inside(cls("foresight"), cls("telemetry"))
        const foresight = HtmlLocator.role("button", { name: /Foresight/u })
        yield* press(s, "s")
        s.expect(cls("turn-now"))
          .toHaveText("1")
          .expect(verdict)
          .toHaveText("Solvable in 4 moves")
          .expect(HtmlLocator.role("button", { name: /Show Path/u }))
          .toBeAbsent()
          .expect(foresight)
          .toHaveAttribute("aria-keyshortcuts", "F")
          .expect(Locator.inside(telemetry, cls("for-keys")))
          .toHaveText("Press G for Ghost Trails, or F to trace the shortest route.")
          .expect(Locator.inside(telemetry, cls("for-touch")))
          .toHaveText("Tap Ghost Trails to preview futures, or Foresight for the route.")
          .click(foresight)
          .expectExact(RunForesight)
        yield* settle(s, RunForesight)
        s.expect(HtmlLocator.role("button", { name: /Hide Path/u }))
          .toHaveAttribute("aria-pressed", "true")
          .expect(Locator.inside(cls("tape"), Locator.tag("i")))
          .toHaveCount(4)
      }).pipe(Effect.scoped)
  )

  it.effect("a Ghost Trails search on turn 1 gives it its own verdict: button and touch hint both say Show Path", () =>
    Effect.gen(function* verifyAGhostSwarmSearchedOnTurn1GivesItItsOwnVerdi() {
      const s = yield* open()
      yield* press(s, "s")
      s.fireDocument("keydown", { key: "g" }).expectDefaultPrevented().expectExact(RunForesight)
      yield* settle(s, RunForesight)
      s.expect(HtmlLocator.role("button", { name: /Hide Ghosts/u }))
        .toHaveAttribute("aria-pressed", "true")
        .expect(HtmlLocator.role("button", { name: /Show Path/u }))
        .toHaveAttribute("aria-pressed", "false")
        .expect(Locator.inside(Locator.inside(cls("foresight"), cls("telemetry")), cls("for-touch")))
        .toHaveText("Showing Ghost Trails — tap Show Path for the route.")
    }).pipe(Effect.scoped)
  )

  it.effect("the 404 takes no play keys or timeline picks, and Back to level 01 goes to level 01", () =>
    Effect.gen(function* verifyThe404TakesNoPlayKeysOrTimelinePicksAndBackT() {
      const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt("/nowhere") })
      s.loaded("initial", yield* snapshotOf(first))
        .resolve(LoadPreferences, Messages.CompletedLoadPreferences({ preferences: quiet }))
        .resolve(ReadSaveLink, Messages.CompletedReadSaveLink({ hash: "" }))
      yield* settle(s, OpenSession)
      s.expectNone()
      s.expect(cls("app"))
        .toHaveAttribute("data-route", "NotFound")
        .expect(Locator.inside(cls("missing"), cls("verdict")))
        .toHaveText("No timeline here")

      for (const key of [
        { key: "ArrowDown" },
        { key: "s" },
        { key: " " },
        { key: "z" },
        { key: "r" },
        { key: "f" },
        { key: "h" },
        { key: "g" },
        { key: "S", shift: true },
        { key: "c" },
        { key: "Enter" },
      ]) {
        s.fireDocument("keydown", key).expectIgnored()
      }

      s.childEmit(TimelineTree, "timeline", TimelineTreeEventsSchema.Picked({ id: NodeIdSchema.make(0) }))
        .expectNone()
        .click(HtmlLocator.role("button", { name: /Back to level 01/u }))
        .expectExact(Router.Push)
      assert.deepStrictEqual(pushedRoute(s), routeAt("/?level=first-step"))
      s.resolve(Router.Push, "navigated")
    }).pipe(Effect.scoped)
  )

  it.effect("toasts show over the editor and the 404 too, not only over the board", () =>
    Effect.gen(function* verifyToastsShowOverTheEditorAndThe404TooNotOnlyOv() {
      const root = yield* snapshotOf(first)
      const editor = yield* HtmlScene.make(AppNoDeps, { route: routeAt("/editor?level=first-step") })
      editor
        .loaded("initial", root)
        .resolve(LoadPreferences, Messages.CompletedLoadPreferences({ preferences: quiet }))
        .resolve(ReadSaveLink, Messages.CompletedReadSaveLink({ hash: "" }))
      yield* settle(editor, OpenSession)
      editor.expectNone()

      const playerless = { ...first, grid: first.grid.map((row) => row.replace("@", ".")) }
      editor
        .expect(cls("app"))
        .toHaveAttribute("data-route", "Editor")
        .childEmit(LevelEditor, "editor-first-step", LevelEditorEventsSchema.RequestedPlay({ level: playerless }))
        .expect(HtmlLocator.role("status"))
        .toHaveText("Expected one player and one goal")
        .resolve(WaitBeforeDismissal, Messages.CompletedWaitBeforeDismissal({ seq: 1 }))
        .expect(HtmlLocator.role("status"))
        .toBeAbsent()

      const missing = yield* HtmlScene.make(AppNoDeps, { route: routeAt("/nowhere") })
      missing
        .loaded("initial", root)
        .resolve(LoadPreferences, Messages.CompletedLoadPreferences({ preferences: quiet }))
        .resolve(ReadSaveLink, Messages.CompletedReadSaveLink({ hash: "" }))
      yield* settle(missing, OpenSession)
      missing.expectNone()
      missing
        .expect(cls("app"))
        .toHaveAttribute("data-route", "NotFound")
        .click(HtmlLocator.role("button", { name: /^L\s*Seal$/u }))
        .childEmit(SealModal, "seal-modal-0", SealModalEventsSchema.RequestedWake({ text: "#save=nope" }))
        .expectExact(WakeSave)
      yield* settle(missing, WakeSave)
      missing
        .expect(HtmlLocator.role("status"))
        .toHaveText(/^Save did not resume/u)
        .resolve(WaitBeforeDismissal, Messages.CompletedWaitBeforeDismissal({ seq: 1 }))
        .expect(HtmlLocator.role("status"))
        .toBeAbsent()
    }).pipe(Effect.scoped)
  )

  it.effect(
    "in the editor the custom plate plays its level, by click or by Enter, and Enter on it proves nothing",
    () =>
      Effect.gen(function* verifyInTheEditorTheCustomPlatePlaysItsLevelByClic() {
        const custom = yield* Schema.decodeEffect(LevelSchema)({ ...first, id: "custom", name: "Custom", par: null })
        const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt(`/editor?custom=${encodeCustomLevel(custom)}`) })
        s.loaded("initial", yield* snapshotOf(custom))
          .resolve(LoadPreferences, Messages.CompletedLoadPreferences({ preferences: quiet }))
          .resolve(ReadSaveLink, Messages.CompletedReadSaveLink({ hash: "" }))
        yield* settle(s, OpenSession)
        s.expectNone()
        const plate = Locator.and(cls("plate"), Locator.attr("title", "Custom"))
        s.expect(cls("app"))
          .toHaveAttribute("data-route", "Editor")
          .expect(plate)
          .toHaveAttribute("aria-pressed", "true")
          .expect(Locator.and(cls("plate"), Locator.attr("aria-pressed", "true")))
          .toHaveCount(1)

          .click(plate)
          .expectExact(Router.Push)
          .resolve(Router.Push, "navigated")

          .keydown(plate, "Enter")
          .expectDefaultPrevented()
          .expectExact(Router.Push)
          .resolve(Router.Push, "navigated")
          .fireDocument("keydown", { key: "Enter", defaultPrevented: true })
          .expectIgnored()
      }).pipe(Effect.scoped)
  )

  it.effect("provides a single guide and no inline help controls", () =>
    Effect.gen(function* guideControls() {
      const s = yield* open()
      s.expect(cls("guide-tool"))
        .toHaveCount(1)
        .expect(cls("guide-tool"))
        .toHaveAttribute("aria-expanded", "false")
        .expect(cls("explain-btn"))
        .toBeAbsent()
        .expect(cls("xray-card"))
        .toBeAbsent()
        .click(cls("guide-tool"))
        .expect(cls("guide-tool"))
        .toHaveAttribute("aria-expanded", "true")
        .expect(cls("guide-popup"))
        .toExist()
        .expect(cls("guide-elements"))
        .toHaveText(/Brass pawn.*Emerald vault seal.*Clockwork sentinel/u)
      expectGuideSwatches(s)
      s.fireDocument("keydown", { key: "i", modal: true })
        .expect(cls("guide-tool"))
        .toHaveAttribute("aria-expanded", "false")
        .expect(cls("guide-popup"))
        .toBeAbsent()
        .fireDocument("keydown", { key: "s" })
        .expectIgnored()
        .childEmit(CodeModal, "code-modal", CodeModalEventsSchema.RequestedClose())
      yield* press(s, "s")
    }).pipe(Effect.scoped)
  )

  it.effect("clicking another level plate from a solved board navigates to that level cleanly", () =>
    Effect.gen(function* verifyClickingAnotherLevelPlateFromASolvedBoardNav() {
      const s = yield* solved()
      s.click(cls("guide-tool"))
      expectGuideSwatches(s)
      s.fireDocument("keydown", { key: "Escape" })
        .expect(cls("banner"))
        .toHaveAttribute("data-state", "win")
        .click(HtmlLocator.role("button", { name: /Bridge Burn/u }))
        .expectExact(Router.Push)
      assert.deepStrictEqual(pushedRoute(s), routeAt("/?level=bridge-burn"))
      s.resolve(Router.Push, "navigated")
    }).pipe(Effect.scoped)
  )
})

const acknowledgeAll = <E>(s: {
  readonly current: { readonly emitted: readonly E[] }
  readonly emitted: (...events: readonly [E, ...E[]]) => void
}) => {
  const [head, ...rest] = s.current.emitted

  if (head !== undefined) {
    s.emitted(head, ...rest)
  }
}

const sceneOf = (editing: boolean): StageScene => ({
  level: first,
  board: previewBoard(first),
  status: "playing",
  reason: null,
  cue: { seq: 0, kind: "snap", move: null, from: null },
  insight: null,
  ghosts: null,
  softlock: false,
  editing,
})

const pointer = (kind: "down" | "move" | "up", tile: number, x: number, y: number) => ({
  kind,
  tile,
  x,
  y,
  pointerType: "mouse",
})

describe("GameStage scene", () => {
  test.effect("hands the renderer the scene, its own clock (capped per frame) and the hovered tile", () =>
    Effect.gen(function* verifyHandsTheRendererTheSceneItsOwnClockCappedPer() {
      const scene = sceneOf(false)
      const s = yield* HtmlScene.make(GameStage, { scene, interactive: true, paused: false })
      s.expectMount(DrawBoard({ scene, clock: 0, hover: -1 }))
        .expect(Locator.tag("canvas"))
        .toHaveAttribute("aria-label", "Game board")
        .frame(16)
        .expectMount(DrawBoard({ scene, clock: 16, hover: -1 }))
        .frame(400)
        .expectMount(DrawBoard({ scene, clock: 66, hover: -1 }))

        .mounted(DrawBoard, pointer("move", 10, 300, 100))
        .expectMount(DrawBoard({ scene, clock: 66, hover: 10 }))
        .mounted(DrawBoard, pointer("move", 17, 340, 160))
        .expectMount(DrawBoard({ scene, clock: 66, hover: -1 }))
    })
  )

  test.effect("a tap beside the pawn moves toward it, and a swipe moves its way", () =>
    Effect.gen(function* verifyATapBesideThePawnMovesTowardItAndASwipeMoves() {
      const scene = sceneOf(false)
      const s = yield* HtmlScene.make(GameStage, { scene, interactive: true, paused: false })
      s.expectMount(DrawBoard({ scene, clock: 0, hover: -1 }))
        .mounted(DrawBoard, pointer("down", 16, 200, 200))
        .mounted(DrawBoard, pointer("up", 16, 202, 201))
        .emitted(GameStageEventsSchema.RequestedMove({ move: "S" }))
        .mounted(DrawBoard, pointer("down", 9, 200, 200))
        .mounted(DrawBoard, pointer("up", 9, 200, 200))
        .emitted(GameStageEventsSchema.RequestedMove({ move: "WAIT" }))
        .mounted(DrawBoard, pointer("down", 9, 200, 200))
        .mounted(DrawBoard, pointer("up", 30, 120, 210))
        .emitted(GameStageEventsSchema.RequestedMove({ move: "W" }))
    })
  )

  test.effect("in the editor a press and a drag paint", () =>
    Effect.gen(function* verifyInTheEditorAPressAndADragPaint() {
      const scene = sceneOf(true)
      const s = yield* HtmlScene.make(GameStage, { scene, interactive: true, paused: false })
      s.expectMount(DrawBoard({ scene, clock: 0, hover: -1 }))
        .mounted(DrawBoard, pointer("down", 8, 100, 100))
        .emitted(GameStageEventsSchema.RequestedPaint({ tile: 8 }))
        .mounted(DrawBoard, pointer("move", 15, 100, 140))
        .emitted(GameStageEventsSchema.RequestedPaint({ tile: 15 }))
        .expectMount(DrawBoard({ scene, clock: 0, hover: 15 }))
        .mounted(DrawBoard, pointer("up", 15, 100, 140))
        .mounted(DrawBoard, pointer("move", 22, 100, 180))
        .expectMount(DrawBoard({ scene, clock: 0, hover: 22 }))
    })
  )
})

const firstBoard = previewBoard(first)

const node = (id: number, parentId: number | null, move: Move | null, turn: number, status: TimelineNode["status"]) =>
  ({
    board: firstBoard,
    moves: null,
    id: NodeIdSchema.make(id),
    parentId: parentId === null ? null : NodeIdSchema.make(parentId),
    move,
    turn,
    status,
    reason: status === "dead" ? "laser" : null,
    live: status === "playing",
  }) satisfies TimelineNode

const branching: TimelineGraph = {
  levelKey: "first-step",
  rootId: NodeIdSchema.make(0),
  activeId: NodeIdSchema.make(2),
  nodes: [
    node(0, null, null, 0, "playing"),
    node(1, 0, "W", 1, "playing"),
    node(2, 1, "S", 2, "playing"),
    node(3, 0, "S", 1, "dead"),
  ],
}

describe("TimelineTree scene", () => {
  test.effect("draws every node in its lane, marks the path to the active one, and jumps on a click", () =>
    Effect.gen(function* verifyDrawsEveryNodeInItsLaneMarksThePathToTheActi() {
      const s = yield* HtmlScene.make(TimelineTree, {
        timeline: branching,
        maxTurns: 12,
        marks: { "1": "locked", "0": "proven" },
        rewindTo: NodeIdSchema.make(0),
        disabled: false,
      })

      s.mounted(FollowActive, 900)
        .expect(Locator.tag("svg"))
        .toExist()
        .expect(cls("node"))
        .toHaveCount(4)
        .expect(cls("edge"))
        .toHaveCount(3)
        .expect(Locator.and(cls("node"), cls("active")))
        .toHaveAttribute("data-id", "2")
        .expect(Locator.and(cls("node"), cls("on")))
        .toHaveCount(3)
        .expect(Locator.and(cls("node"), cls("dead")))
        .toHaveAttribute("aria-label", "turn 1 · S · lasered")
        .expect(Locator.and(cls("node"), cls("locked")))
        .toHaveAttribute("data-id", "1")
        .expect(Locator.and(cls("node"), cls("rewind-here")))
        .toHaveAttribute("data-id", "0")
        .expect(cls("timeline-stats"))
        .toHaveText("4 turns · 2 branches · 3 live")
        .expect(Locator.and(cls("node"), cls("root")))
        .toHaveAttribute("aria-label", "turn 0 · start · live turn")

        .expect(Locator.inside(Locator.and(cls("node"), cls("root")), cls("glyph")))
        .toHaveText("0")
        .expect(cls("timeline-legend"))
        .toHaveText("currentlivesolvedendedlockedClick any node to jump")
        .expect(Locator.inside(cls("axis"), Locator.and(Locator.tag("text"), cls("now"))))
        .toHaveAttribute("y", "13")
        .expect(Locator.inside(cls("axis"), Locator.tag("text")))
        .toHaveCount(13)
        .expect(cls("timeline-touch-hint"))
        .toHaveText("Tap any node to rewind")

        .expect(cls("tree-hint"))
        .toHaveCount(0)
        .expect(Locator.and(Locator.tag("path"), cls("limit")))
        .toHaveCount(1)
        .click(Locator.attr("data-id", "3"))
        .emitted(TimelineTreeEventsSchema.Picked({ id: NodeIdSchema.make(3) }))

        .click(Locator.attr("data-id", "2"))
    })
  )

  test.effect("ignores picks while a step runs, without dimming the tree", () =>
    Effect.gen(function* verifyIgnoresPicksWhileAStepRunsWithoutDimmingTheT() {
      const s = yield* HtmlScene.make(TimelineTree, {
        timeline: branching,
        maxTurns: 12,
        marks: {},
        rewindTo: null,
        disabled: false,
        busy: true,
      })

      s.mounted(FollowActive, 900)
        .expect(cls("timeline"))
        .toHaveAttribute("class", "timeline")
        .expect(Locator.attr("data-id", "3"))
        .toHaveAttribute("aria-disabled", "true")
        .click(Locator.attr("data-id", "3"))
        .keydown(Locator.attr("data-id", "1"), "Enter")
    })
  )

  test.effect("ignores picks while dimmed", () =>
    Effect.gen(function* verifyIgnoresPicksWhileDimmed() {
      const s = yield* HtmlScene.make(TimelineTree, {
        timeline: branching,
        maxTurns: 12,
        marks: {},
        rewindTo: null,
        disabled: true,
      })

      s.mounted(FollowActive, 900)
        .expect(cls("timeline"))
        .toHaveAttribute("class", "timeline dimmed")
        .click(Locator.attr("data-id", "3"))
    })
  )
})

layer(TestServices, { excludeTestServices: true })("LevelEditor scene", (it) => {
  it.effect("paints with the palette, proves the level in the VM, and hands it back to play", () =>
    Effect.gen(function* verifyPaintsWithThePaletteProvesTheLevelInTheVMAnd() {
      const s = yield* HtmlScene.make(LevelEditorNoDeps, { initialLevel: first, sound: false, shortcuts: true })

      for (const [symbol] of EditorTools) {
        s.expectMount(PaintSwatch({ symbol }))
      }

      s.expect(Locator.inside(cls("palette"), Locator.tag("button")))
        .toHaveCount(EditorTools.length + 1)
        .expect(HtmlLocator.role("button", { name: "Wall" }))
        .toHaveAttribute("aria-pressed", "true")

        .childEmit(ToggleGroup, ToggleGroupEvents.Toggled({ value: ["."] }))
        .expect(HtmlLocator.role("button", { name: "Floor" }))
        .toHaveAttribute("aria-pressed", "true")

        .click(HtmlLocator.role("button", { name: "More turns" }))
        .expect(cls("steppers"))
        .toHaveText(/Turns\s*−\s*13\s*\+/u)

      const [edited] = s.current.emitted
      assert.strictEqual(edited?._tag, "Edited")
      acknowledgeAll(s)
      s.click(HtmlLocator.role("button", { name: /Prove Solvable/u }))
        .expectExact(ProveLevel)
        .expect(cls("editor"))
        .toHaveAttribute("data-state", "busy")
      yield* settle(s, ProveLevel)
      s.expect(cls("editor"))
        .toHaveAttribute("data-state", "win")
        .expect(Locator.inside(cls("editor"), cls("verdict")))
        .toHaveText("Solvable · par 5")
        .expect(Locator.inside(cls("tape"), Locator.tag("i")))
        .toHaveCount(5)

        .childEmit(GameStage, "editor", GameStageEventsSchema.RequestedPaint({ tile: 10 }))
        .expect(cls("editor"))
        .toHaveAttribute("data-state", "idle")

      assert.deepStrictEqual(
        s.current.emitted.map((event) => event._tag),
        ["Edited"]
      )
      acknowledgeAll(s)
      s.click(HtmlLocator.role("button", { name: /Play it/u }))
      const played = s.current.emitted.at(-1)
      assert.isDefined(played)
      assert.strictEqual(played?._tag, "RequestedPlay")

      if (Predicate.isTagged(played, "RequestedPlay")) {
        assert.strictEqual(played.level.maxTurns, 13)
        assert.strictEqual(played.level.par, null)
        acknowledgeAll(s)
      }
    }).pipe(Effect.scoped)
  )

  it.effect("Prove Solvable is off while its proof runs, and back on once the proof answers", () =>
    Effect.gen(function* verifyProveSolvableIsOffWhileItsProofRunsAndBackOn() {
      const s = yield* HtmlScene.make(LevelEditorNoDeps, { initialLevel: first, sound: false, shortcuts: true })

      for (const [symbol] of EditorTools) {
        s.expectMount(PaintSwatch({ symbol }))
      }

      const proveButton = HtmlLocator.role("button", { name: /Prove Solvable/u })
      s.expect(proveButton)
        .toBeDisabled(false)
        .click(proveButton)
        .expectExact(ProveLevel)
        .expect(Locator.inside(cls("editor"), cls("verdict")))
        .toHaveText("Proving…")
        .expect(proveButton)
        .toHaveAttribute("disabled", "")

        .fireDocument("keydown", { key: "Enter" })
        .expectExact(ProveLevel)
      yield* settle(s, ProveLevel)
      s.expect(Locator.inside(cls("editor"), cls("verdict")))
        .toHaveText("Solvable · par 5")
        .expect(proveButton)
        .toBeDisabled(false)
    }).pipe(Effect.scoped)
  )

  it.effect("the turn stepper turns off at 1 and at 256, so an Unsolvable proof at 1 turn stands", () =>
    Effect.gen(function* verifyTheTurnStepperTurnsOffAt1AndAt256SoAnUnsolva() {
      const low = yield* HtmlScene.make(LevelEditorNoDeps, {
        initialLevel: { ...first, maxTurns: 1 },
        sound: false,
        shortcuts: true,
      })

      for (const [symbol] of EditorTools) {
        low.expectMount(PaintSwatch({ symbol }))
      }

      low.click(HtmlLocator.role("button", { name: /Prove Solvable/u })).expectExact(ProveLevel)
      yield* settle(low, ProveLevel)
      low
        .expect(Locator.inside(cls("editor"), cls("verdict")))
        .toHaveText("Unsolvable")
        .expect(Locator.inside(cls("editor"), Locator.tag("small")))
        .toHaveText("exhaustive within 1 turn")
        .expect(HtmlLocator.role("button", { name: "Fewer turns" }))
        .toBeDisabled()
        .expect(HtmlLocator.role("button", { name: "More turns" }))
        .toBeDisabled(false)

      const high = yield* HtmlScene.make(LevelEditorNoDeps, {
        initialLevel: { ...first, maxTurns: 256 },
        sound: false,
        shortcuts: true,
      })

      for (const [symbol] of EditorTools) {
        high.expectMount(PaintSwatch({ symbol }))
      }

      high
        .expect(HtmlLocator.role("button", { name: "More turns" }))
        .toBeDisabled()
        .expect(HtmlLocator.role("button", { name: "Fewer turns" }))
        .toBeDisabled(false)
    }).pipe(Effect.scoped)
  )

  it.effect("Enter on a focused button is that button's, never Prove Solvable; Enter with none focused proves", () =>
    Effect.gen(function* verifyEnterOnAFocusedButtonIsThatButtonSNeverProve() {
      const s = yield* HtmlScene.make(LevelEditorNoDeps, { initialLevel: first, sound: false, shortcuts: true })

      for (const [symbol] of EditorTools) {
        s.expectMount(PaintSwatch({ symbol }))
      }

      const taken = { key: "Enter", defaultPrevented: true }
      s.keydown(HtmlLocator.role("button", { name: /Play it/u }), "Enter").expectDefaultPrevented()
      assert.deepStrictEqual(
        s.current.emitted.map((event) => event._tag),
        ["RequestedPlay"]
      )
      acknowledgeAll(s)
      s.fireDocument("keydown", taken)
        .expectIgnored()

        .keydown(HtmlLocator.role("button", { name: "More turns" }), "Enter")
        .expectDefaultPrevented()
        .expect(cls("steppers"))
        .toHaveText(/Turns\s*−\s*13\s*\+/u)

      assert.deepStrictEqual(
        s.current.emitted.map((event) => event._tag),
        ["Edited"]
      )
      acknowledgeAll(s)
      s.fireDocument("keydown", taken)
        .expectIgnored()

        .keydown(HtmlLocator.role("button", { name: "Floor" }), "Enter")
        .expectDefaultPrevented()
        .expect(HtmlLocator.role("button", { name: "Floor" }))
        .toHaveAttribute("aria-pressed", "true")
      acknowledgeAll(s)
      s.fireDocument("keydown", taken)
        .expectIgnored()

        .keydown(HtmlLocator.role("button", { name: "New patrol" }), "Enter", { shift: true })
        .expectIgnored()
        .expectNone()
      acknowledgeAll(s)

      s.fireDocument("keydown", { key: "Enter" }).expectDefaultPrevented().expectExact(ProveLevel)
      yield* settle(s, ProveLevel)
      s.expect(Locator.inside(cls("editor"), cls("verdict"))).toHaveText("Solvable · par 5")
    }).pipe(Effect.scoped)
  )

  it.effect("reports a broken level instead of proving it", () =>
    Effect.gen(function* verifyReportsABrokenLevelInsteadOfProvingIt() {
      const s = yield* HtmlScene.make(LevelEditorNoDeps, { initialLevel: first, sound: false, shortcuts: true })

      for (const [symbol] of EditorTools) {
        s.expectMount(PaintSwatch({ symbol }))
      }

      s.childEmit(ToggleGroup, ToggleGroupEvents.Toggled({ value: [] }))
        .expect(HtmlLocator.role("button", { name: "Wall" }))
        .toHaveAttribute("aria-pressed", "true")
        .childEmit(GameStage, "editor", GameStageEventsSchema.RequestedPaint({ tile: 32 }))
      acknowledgeAll(s)
      s.click(HtmlLocator.role("button", { name: /Prove Solvable/u }))
        .expect(cls("editor"))
        .toHaveAttribute("data-state", "unknown")
        .expect(Locator.inside(cls("editor"), cls("verdict")))
        .toHaveText("Invalid level")
        .expect(Locator.inside(cls("editor"), cls("telemetry")))
        .toHaveText("Expected one player and one goal")
      acknowledgeAll(s)
    })
  )
})

describe("GameStage scene: when the clock runs", () => {
  test.effect("holds still while paused, in the editor, and under reduced motion, where every cue cuts", () =>
    Effect.gen(function* verifyHoldsStillWhilePausedInTheEditorAndUnderRedu() {
      const scene = sceneOf(false)
      const paused = yield* HtmlScene.make(GameStage, { scene, interactive: true, paused: true })
      paused.expectMount(DrawBoard({ scene, clock: 0, hover: -1 }))
      assert.throws(() => {
        paused.frame(16)
      }, /animation frames/u)

      const editing = yield* HtmlScene.make(GameStage, { scene: sceneOf(true), interactive: true, paused: false })
      editing.expectMount(DrawBoard({ scene: sceneOf(true), clock: 0, hover: -1 }))
      assert.throws(() => {
        editing.frame(16)
      }, /animation frames/u)

      const stepping: StageScene = { ...scene, cue: { seq: 1, kind: "step", move: "S", from: scene.board } }
      const reduced = yield* HtmlScene.make(GameStage, { scene: stepping, interactive: true, paused: false })
      reduced
        .expectMount(DrawBoard({ scene: stepping, clock: 0, hover: -1 }))
        .mediaQuery("(prefers-reduced-motion: reduce)", true)
        .expectMount(
          DrawBoard({ scene: { ...stepping, cue: { ...stepping.cue, kind: "snap", from: null } }, clock: 0, hover: -1 })
        )
      assert.throws(() => {
        reduced.frame(16)
      }, /animation frames/u)
    })
  )
})

describe("TimelineTree scene: keyboard", () => {
  test.effect("each node is a tab stop that Enter or Space picks; a dimmed tree takes none", () =>
    Effect.gen(function* verifyEachNodeIsATabStopThatEnterOrSpacePicksADimm() {
      const s = yield* HtmlScene.make(TimelineTree, {
        timeline: branching,
        maxTurns: 12,
        marks: {},
        rewindTo: null,
        disabled: false,
      })

      s.mounted(FollowActive, 900)
        .expect(Locator.attr("data-id", "3"))
        .toHaveAttribute("tabindex", "0")
        .expect(Locator.attr("data-id", "3"))
        .toHaveAttribute("role", "button")
        .keydown(Locator.attr("data-id", "3"), "Enter")
        .emitted(TimelineTreeEventsSchema.Picked({ id: NodeIdSchema.make(3) }))
        .keydown(Locator.attr("data-id", "1"), " ")
        .emitted(TimelineTreeEventsSchema.Picked({ id: NodeIdSchema.make(1) }))

      const dimmed = yield* HtmlScene.make(TimelineTree, {
        timeline: branching,
        maxTurns: 12,
        marks: {},
        rewindTo: null,
        disabled: true,
      })

      dimmed
        .mounted(FollowActive, 900)
        .expect(Locator.attr("data-id", "3"))
        .toHaveAttribute("tabindex", "-1")
        .expect(Locator.attr("data-id", "3"))
        .toHaveAttribute("aria-disabled", "true")
    })
  )
})

const notice = {
  main: "6.2 KB turn snapshot link copied",
  sub: "6,200 bytes · turn 1 of First Step · 8,400-char URL",
  href: "https://x/#save=abc",
}

describe("SealModal scene", () => {
  test.effect("L seals, C copies, and Enter in the paste box wakes, as its badges say", () =>
    Effect.gen(function* verifySSealsCCopiesAndEnterInThePasteBoxWakesAsIts() {
      const s = yield* HtmlScene.make(SealModal, { open: true, notice, canSeal: true, busy: false })
      s.expect(HtmlLocator.role("dialog"))
        .toExist()
        .expect(HtmlLocator.role("heading", { name: "Seal & wake a turn" }))
        .toExist()
        .expect(HtmlLocator.role("button", { name: /Copy link/u }))
        .toHaveAttribute("aria-keyshortcuts", "C")
        .expect(HtmlLocator.role("button", { name: /Seal this turn/u }))
        .toHaveAttribute("aria-keyshortcuts", "L")
        .fireDocument("keydown", { key: "l", modal: true })
        .emitted(SealModalEventsSchema.RequestedSeal())
        .fireDocument("keydown", { key: "S", shift: true, modal: true })
        .emitted(SealModalEventsSchema.RequestedSeal())
        .fireDocument("keydown", { key: "c", modal: true })
        .emitted(SealModalEventsSchema.RequestedCopy())
        .type(HtmlLocator.label("WAKE TURN"), "  #save=pasted  ")
        .keydown(HtmlLocator.label("WAKE TURN"), "Enter")
        .emitted(SealModalEventsSchema.RequestedWake({ text: "#save=pasted" }))

        .keydown(HtmlLocator.label("WAKE TURN"), "Enter", { shift: true })
        .expectIgnored()

        .expect(HtmlLocator.label("WAKE TURN"))
        .toHaveValue("  #save=pasted  ")
    })
  )

  test.effect("refuses to seal an ended turn or while busy, and has nothing to copy before a seal", () =>
    Effect.gen(function* verifyRefusesToSealAnEndedTurnOrWhileBusyAndHasNot() {
      const s = yield* HtmlScene.make(SealModal, { open: true, notice: null, canSeal: false, busy: false })
      s.expect(HtmlLocator.role("button", { name: /Seal this turn/u }))
        .toBeDisabled()
        .expect(HtmlLocator.role("button", { name: /Copy link/u }))
        .toBeDisabled()
        .fireDocument("keydown", { key: "S", shift: true, modal: true })
        .fireDocument("keydown", { key: "c", modal: true })
      assert.deepStrictEqual(s.current.emitted, [])
      const busy = yield* HtmlScene.make(SealModal, { open: true, notice, canSeal: true, busy: true })
      busy.fireDocument("keydown", { key: "S", shift: true, modal: true })
      assert.deepStrictEqual(busy.current.emitted, [])
    })
  )

  test.effect("listens for no shortcut while closed", () =>
    Effect.gen(function* verifyListensForNoShortcutWhileClosed() {
      const s = yield* HtmlScene.make(SealModal, { open: false, notice, canSeal: true, busy: false })
      assert.isFalse(
        s.subscriptions.some((key) => key.includes("keydown")),
        String(s.subscriptions)
      )
    })
  )
})

describe("LevelEditor scene: notes and keys", () => {
  test.effect("a patrol step that skips a tile is refused with a note, and the next good edit clears it", () =>
    Effect.gen(function* verifyAPatrolStepThatSkipsATileIsRefusedWithANoteA() {
      const s = yield* HtmlScene.make(LevelEditorNoDeps, { initialLevel: sentinel, sound: false, shortcuts: true })

      for (const [symbol] of EditorTools) {
        s.expectMount(PaintSwatch({ symbol }))
      }

      s.click(HtmlLocator.role("button", { name: "New patrol" }))
        .childEmit(GameStage, "editor", GameStageEventsSchema.RequestedPaint({ tile: 15 }))
        .expect(cls("editor-hint"))
        .toHaveText("Patrols only walk on floor, switches, crumbling tiles, or the goal")
        .expect(cls("patrols-summary"))
        .toHaveText(/^1 patrol · track 1: 3 tiles$/u)
      assert.deepStrictEqual(s.current.emitted, [], "a refused patrol tile reports no draft")
      s.childEmit(GameStage, "editor", GameStageEventsSchema.RequestedPaint({ tile: 16 }))
      acknowledgeAll(s)
      s.childEmit(GameStage, "editor", GameStageEventsSchema.RequestedPaint({ tile: 18 }))
        .expect(cls("editor-hint"))
        .toHaveText(/A patrol steps one tile at a time: pick a tile beside row 3, column 3/u)
      assert.deepStrictEqual(s.current.emitted, [], "a refused step reports no draft")
      s.childEmit(GameStage, "editor", GameStageEventsSchema.RequestedPaint({ tile: 17 }))
      acknowledgeAll(s)
      s.expect(cls("editor-hint"))
        .toHaveAttribute("hidden", "")
        .expect(cls("patrols-summary"))
        .toHaveText(/track 2: 2 tiles/u)
        .expect(HtmlLocator.role("button", { name: "More width" }))
        .toBeDisabled(false)
        .click(HtmlLocator.role("button", { name: "More width" }))
      acknowledgeAll(s)

      s.expect(HtmlLocator.role("button", { name: "More width" }))
        .toBeDisabled()
        .expect(HtmlLocator.role("button", { name: "Fewer width" }))
        .toBeDisabled(false)
    })
  )

  test.effect(
    "a 1-tile patrol reads as unfinished, turns Phase off, and holds back Prove and Play until its second tile",
    () =>
      Effect.gen(function* verifyA1TilePatrolReadsAsUnfinishedTurnsPhaseOffAn() {
        const s = yield* HtmlScene.make(LevelEditorNoDeps, { initialLevel: first, sound: false, shortcuts: true })

        for (const [symbol] of EditorTools) {
          s.expectMount(PaintSwatch({ symbol }))
        }

        s.expect(HtmlLocator.role("button", { name: "Fewer phase" }))
          .toBeDisabled()
          .click(HtmlLocator.role("button", { name: "New patrol" }))
          .childEmit(GameStage, "editor", GameStageEventsSchema.RequestedPaint({ tile: 17 }))
        acknowledgeAll(s)
        s.expect(cls("patrols-summary"))
          .toHaveText("1 patrol · track 1: 1 tile — pick an adjacent floor tile to finish")
          .expect(cls("steppers"))
          .toHaveText(/Phase\s*−\s*—\s*\+/u)
          .expect(HtmlLocator.role("button", { name: "Fewer phase" }))
          .toBeDisabled()
          .expect(HtmlLocator.role("button", { name: "More phase" }))
          .toBeDisabled()
          .click(HtmlLocator.role("button", { name: /Prove Solvable/u }))
          .expect(Locator.inside(cls("editor"), cls("verdict")))
          .toHaveText("Invalid level")
          .expect(Locator.inside(cls("editor"), cls("telemetry")))
          .toHaveText("Finish or clear the 1-tile patrol (a patrol needs at least 2 tiles)")
          .click(HtmlLocator.role("button", { name: /Play it/u }))
        assert.deepStrictEqual(s.current.emitted, [], "no level is played without its patrol")
        s.click(HtmlLocator.role("button", { name: "New patrol" }))
          .expect(cls("editor-hint"))
          .toHaveText("Finish or clear the current 1-tile patrol first")
          .childEmit(GameStage, "editor", GameStageEventsSchema.RequestedPaint({ tile: 18 }))
        acknowledgeAll(s)
        s.expect(cls("patrols-summary"))
          .toHaveText("1 patrol · track 1: 2 tiles")
          .expect(cls("steppers"))
          .toHaveText(/Phase\s*−\s*0\s*\+/u)
          .expect(HtmlLocator.role("button", { name: "More phase" }))
          .toBeDisabled(false)
          .click(HtmlLocator.role("button", { name: /Play it/u }))
        const played = s.current.emitted.at(-1)
        assert.isTrue(
          Predicate.isTagged(played, "RequestedPlay") && played.level.tracks?.length === 1,
          "the level played has its patrol"
        )
        acknowledgeAll(s)
      })
  )

  test.effect(
    "a 1-tile patrol survives leaving and reopening the editor, still unfinished, and the next tile finishes it",
    () =>
      Effect.gen(function* verifyA1TilePatrolSurvivesLeavingAndReopeningTheEd() {
        const s = yield* HtmlScene.make(LevelEditorNoDeps, { initialLevel: first, sound: false, shortcuts: true })

        for (const [symbol] of EditorTools) {
          s.expectMount(PaintSwatch({ symbol }))
        }

        s.click(HtmlLocator.role("button", { name: "New patrol" })).childEmit(
          GameStage,
          "editor",
          GameStageEventsSchema.RequestedPaint({ tile: 17 })
        )

        const edited = s.current.emitted.at(-1)
        assert.isTrue(Predicate.isTagged(edited, "Edited"), "the paint reported its draft")
        const draft = Predicate.isTagged(edited, "Edited") ? edited.level : first
        assert.deepStrictEqual(draft.tracks, [{ path: [[2, 3]], phase: 0 }])
        acknowledgeAll(s)

        s.fireDocument("keydown", { key: "Escape" }).emitted(LevelEditorEventsSchema.RequestedClose())

        const reopened = yield* HtmlScene.make(LevelEditorNoDeps, {
          initialLevel: draft,
          sound: false,
          shortcuts: true,
        })

        for (const [symbol] of EditorTools) {
          reopened.expectMount(PaintSwatch({ symbol }))
        }

        reopened
          .expect(cls("patrols-summary"))
          .toHaveText("1 patrol · track 1: 1 tile — pick an adjacent floor tile to finish")
          .expect(HtmlLocator.role("button", { name: "Patrol track" }))
          .toHaveAttribute("aria-pressed", "true")
          .click(HtmlLocator.role("button", { name: /Prove Solvable/u }))
          .expect(Locator.inside(cls("editor"), cls("verdict")))
          .toHaveText("Invalid level")
          .expect(Locator.inside(cls("editor"), cls("telemetry")))
          .toHaveText("Finish or clear the 1-tile patrol (a patrol needs at least 2 tiles)")
          .fireDocument("keydown", { key: "Enter" })
          .expect(Locator.inside(cls("editor"), cls("verdict")))
          .toHaveText("Invalid level")
          .click(HtmlLocator.role("button", { name: /Play it/u }))
          .fireDocument("keydown", { key: "p" })
        assert.deepStrictEqual(reopened.current.emitted, [], "no level is proved or played without its patrol")

        reopened.childEmit(GameStage, "editor", GameStageEventsSchema.RequestedPaint({ tile: 18 }))
        const finished = reopened.current.emitted.at(-1)
        assert.isTrue(
          Predicate.isTagged(finished, "Edited") && finished.level.tracks?.[0]?.path.length === 2,
          "the draft's patrol has its second tile"
        )
        acknowledgeAll(reopened)
        reopened
          .expect(cls("patrols-summary"))
          .toHaveText("1 patrol · track 1: 2 tiles")
          .click(HtmlLocator.role("button", { name: /Play it/u }))
        const played = reopened.current.emitted.at(-1)
        assert.isTrue(
          Predicate.isTagged(played, "RequestedPlay") && played.level.tracks?.length === 1,
          "the level played has its patrol"
        )
        acknowledgeAll(reopened)
      })
  )

  test.effect(
    "a wall painted over a patrol's tile drops that patrol, as the draft played does, and Clear turns off",
    () =>
      Effect.gen(function* verifyAWallPaintedOverAPatrolSTileDropsThatPatrolA() {
        const s = yield* HtmlScene.make(LevelEditorNoDeps, { initialLevel: sentinel, sound: false, shortcuts: true })

        for (const [symbol] of EditorTools) {
          s.expectMount(PaintSwatch({ symbol }))
        }

        s.expect(cls("patrols-summary"))
          .toHaveText(/^1 patrol · track 1: 3 tiles$/u)
          .expect(Locator.and(HtmlLocator.role("button", { name: "Clear" }), Locator.attr("disabled", "")))
          .toHaveCount(0)

          .childEmit(GameStage, "editor", GameStageEventsSchema.RequestedPaint({ tile: 7 * 7 + 3 }))
          .expect(cls("patrols-summary"))
          .toHaveText("No patrols. Pick ⟲ and click a path of floor tiles.")
          .expect(cls("steppers"))
          .toHaveText(/Phase\s*−\s*—\s*\+/u)
          .expect(HtmlLocator.role("button", { name: "Clear" }))
          .toHaveAttribute("disabled", "")
        const [edited] = s.current.emitted
        assert.isTrue(
          Predicate.isTagged(edited, "Edited") && edited.level.tracks === undefined,
          "the draft has no patrols"
        )
        acknowledgeAll(s)
        s.click(HtmlLocator.role("button", { name: /Play it/u }))
        const played = s.current.emitted.at(-1)
        assert.isTrue(
          Predicate.isTagged(played, "RequestedPlay") && played.level.tracks === undefined,
          "nor does the level played"
        )
        acknowledgeAll(s)
      })
  )

  test.effect("its keys run only while its parent says they're live", () =>
    Effect.gen(function* verifyItsKeysRunOnlyWhileItsParentSaysTheyReLive() {
      const live = yield* HtmlScene.make(LevelEditorNoDeps, { initialLevel: first, sound: false, shortcuts: true })

      for (const [symbol] of EditorTools) {
        live.expectMount(PaintSwatch({ symbol }))
      }

      live.fireDocument("keydown", { key: "Escape" }).emitted(LevelEditorEventsSchema.RequestedClose())
      const covered = yield* HtmlScene.make(LevelEditorNoDeps, { initialLevel: first, sound: false, shortcuts: false })
      assert.isFalse(
        covered.subscriptions.some((key) => key.includes("keydown")),
        String(covered.subscriptions)
      )

      for (const [symbol] of EditorTools) {
        covered.expectMount(PaintSwatch({ symbol }))
      }
    })
  )
})

describe("TimelineTree scene: turn 0", () => {
  const lone: TimelineGraph = {
    levelKey: "first-step",
    rootId: NodeIdSchema.make(0),
    activeId: NodeIdSchema.make(0),
    nodes: [node(0, null, null, 0, "playing")],
  }

  test.effect("a lone root on a wide timeline says what the tree is for; a narrow one stays quiet", () =>
    Effect.gen(function* verifyALoneRootOnAWideTimelineSaysWhatTheTreeIsFor() {
      const wide = yield* HtmlScene.make(TimelineTree, {
        timeline: lone,
        maxTurns: 12,
        marks: {},
        rewindTo: null,
        disabled: false,
      })

      wide
        .mounted(FollowActive, 1200)
        .expect(cls("tree-hint"))
        .toHaveText("Every move stays live here — rewind and branch without losing earlier paths")
        .expect(cls("timeline-stats"))
        .toHaveText("1 turn · 1 branch · 1 live")

      const narrow = yield* HtmlScene.make(TimelineTree, {
        timeline: lone,
        maxTurns: 12,
        marks: {},
        rewindTo: null,
        disabled: false,
      })

      narrow
        .mounted(FollowActive, 390)
        .expect(cls("tree-hint"))
        .toHaveCount(0)

        .expect(Locator.inside(cls("axis"), Locator.tag("text")))
        .toHaveCount(13)
    })
  )
})

describe("layoutTree", () => {
  test("fits every turn of a 12-turn level inside a 390px phone timeline", () => {
    const layout = layoutTree(branching, 12, 390)
    assert.isAtMost(layout.width, 390)
    assert.isAtMost(layout.turnX(12) + layout.radius + 5, 390)
    assert.isAtLeast(layout.stepX, 22)
  })

  test("keeps the desktop spacing on a wide timeline", () => {
    const layout = layoutTree(branching, 12, 1400)
    assert.strictEqual(layout.turnX(0), 30)
    assert.isAtLeast(layout.stepX, 34)
  })

  test("keeps the first and third lane halos between the bottom of the ticks and the SVG edge", () => {
    const last = node(4, 0, "WAIT", 1, "playing")
    const timeline = { ...branching, nodes: [...branching.nodes, last], activeId: last.id }
    const layout = layoutTree(timeline, 12, 1216)
    const halo = layout.radius + 5

    assert.strictEqual(layout.leaves, 3)
    assert.isAbove(layout.laneY(timeline.rootId) - halo, 29)
    assert.isAbove(layout.laneY(last.id) - layout.laneY(timeline.rootId), 4 * halo)
    assert.isBelow(layout.laneY(last.id) + halo, layout.height)
  })
})

layer(TestServices, { excludeTestServices: true })("CodeModal scene", (it) => {
  it.effect("shows the real puzzle loop and the search that forks it, highlighted, and copies the tab on screen", () =>
    Effect.gen(function* verifyShowsTheRealPuzzleLoopAndTheSearchThatForksI() {
      const s = yield* HtmlScene.make(CodeModalNoDeps, { open: true })
      s.expectMount(ObserveCodeOverflow({ tab: "loop" }))
        .expect(HtmlLocator.role("dialog"))
        .toExist()
        .expect(HtmlLocator.role("heading", { name: "How ForkScript drives this vault" }))
        .toExist()
        .expect(HtmlLocator.role("tab", { name: "Puzzle Loop" }))
        .toHaveAttribute("aria-selected", "true")
        .expect(HtmlLocator.role("tab", { name: "Future Search" }))
        .toHaveAttribute("aria-selected", "false")
        .expect(cls("tk-fork"))
        .toHaveText("nextMove")
        .expect(cls("is-focal"))
        .toHaveText(/Game\.nextMove\(board\)/u)

        .expect(cls("code"))
        .toHaveText(/^1const Game = Fx\.define<\{ nextMove\(board: Board\): Move \}>\("Game"\)/u)
        .expect(cls("code"))
        .toHaveText(/Game\.nextMove\(board\)/u)
        .expect(cls("code"))
        .toHaveText(/^(?![\s\S]*(?:abort|effscript|import|Fx\.perform|Fx\.handle\())/u)
        .expect(cls("code-frame"))
        .toHaveAttribute("data-more-below", "true")
        .expect(cls("code-count"))
        .toHaveText(`${PuzzleLoopSource.split("\n").length} lines · scroll ↓`)
        .expect(cls("code-note"))
        .toHaveText("Runnable ForkScript rules & breadth-first handler")
        .expect(HtmlLocator.role("button", { name: "Close" }))
        .toHaveText("×")

        .childEmit(Tabs, TabsEvents.Selected({ value: "search", activationDirection: "right" }))
        .expectMount(ObserveCodeOverflow({ tab: "search" }))
        .expect(HtmlLocator.role("tab", { name: "Future Search" }))
        .toHaveAttribute("aria-selected", "true")
        .expect(cls("code"))
        .toHaveText(/function solve\(level: Level\): ForesightResult/u)
        .expect(cls("code"))
        .toHaveText(/Fx\.handler\(Game,/u)
        .expect(cls("code"))
        .toHaveText(/Fx\.use\(capture\)\.run\(playLevel, level\)/u)
        .expect(cls("is-focal"))
        .toHaveText(/turn\.game\.resume\(move\)/u)

        .expect(cls("code-frame"))
        .toHaveAttribute("data-more-below", "true")
        .expect(cls("code-count"))
        .toHaveText(`${FutureSearchSource.split("\n").length} lines · scroll ↓`)
        .expect(cls("code"))
        .toHaveText(/^(?![\s\S]*(?:abort|Fx\.handle\())/u)
        .click(HtmlLocator.role("button", { name: "Copy" }))
        .expectExact(CopyCode)
      yield* settle(s, CopyCode)
      s.expect(cls("code-copy"))
        .toHaveText("Copied ✓")

        .expect(cls("code-explain"))
        .toBeAbsent()
        .expect(cls("code-note"))
        .toHaveText("Runnable ForkScript rules & breadth-first handler")
        .childEmit(Dialog, DialogEvents.RequestedClose({ reason: "escape-key" }))
        .emitted(CodeModalEventsSchema.RequestedClose())
        .expectMount(ObserveCodeOverflow({ tab: "loop" }))
    }).pipe(Effect.scoped)
  )
})

describe("WebMcpBridge scene", () => {
  test.effect("relays what a browser agent asks for to the app as the bridge's event", () =>
    Effect.gen(function* bridgeRelaysRequests() {
      const s = yield* HtmlScene.make(WebMcpBridge, { view: opening })

      s.expectMount(ExposeForkgameTools({ view: opening }))
        .mounted(ExposeForkgameTools, Messages.RequestedUndo())
        .emitted(WebMcpBridgeEvents.Requested({ message: Messages.RequestedUndo() }))
        .mounted(ExposeForkgameTools, Messages.ToggledGuide())
        .emitted(WebMcpBridgeEvents.Requested({ message: Messages.ToggledGuide() }))
    })
  )
})
