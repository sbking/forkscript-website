import { Command, Router } from "@effect/ui"
// @vitest-environment happy-dom
/**
 * What the player sees and does: the App's own view (HUD, plates, panel, banner, keyboard), and its children's
 * views on their own: the canvas stage's mount args and pointer input, the timeline's SVG, and the level editor.
 * Pending VM Commands are answered with their real work (`settle`).
 */
import { Dialog, DialogEvents, Tabs, TabsEvents, ToggleGroup, ToggleGroupEvents } from "@effect/ui-kit"
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, describe, it, layer } from "@effect/vitest"
import { Effect, Schema } from "effect"

import { CodeModalEvents, CodeModalNoDeps, CopyCode, ObserveCodeOverflow } from "#components/CodeModal"
import { PositionExplainPopover } from "#components/Explain"
import { DrawBoard, GameStage, GameStageEvents } from "#components/GameStage"
import { LevelEditor, LevelEditorEvents, LevelEditorNoDeps, PaintSwatch, ProveLevel } from "#components/LevelEditor"
import { SealModal, SealModalEvents } from "#components/SealModal"
import { FollowActive, TimelineTree, TimelineTreeEvents } from "#components/TimelineTree"
import { ExposeForkgameTools, WebMcpBridge, WebMcpBridgeEvents } from "#components/web-mcp-bridge"
import { previewBoard } from "#domain/Board"
import { EditorTools, type Move, type NodeId, type TimelineNode } from "#domain/GameState"
import { BuiltinLevels, Level } from "#domain/Level"
import { encodeCustomLevel } from "#domain/SealToken"
import type { StageScene } from "#domain/Stage"
import { layoutTree, type TimelineGraph } from "#domain/Timeline"

import {
  AppNoDeps,
  JumpToNode,
  LoadPreferences,
  OpenSession,
  ReadSaveLink,
  RunForesight,
  SavePreferences,
  StepMove,
  WaitBeforeDismissal,
  WakeSave,
} from "../src/App.ts"
import { AppMessage } from "../src/AppMessage.ts"
import { opening } from "./agent-view.ts"
import { routeAt, settle, snapshotOf, TestServices } from "./fixtures.ts"

const first = BuiltinLevels[0]!
const crossfire = BuiltinLevels[3]!

const cls = (name: string) => Locator.className(name)
const quiet = { sound: false, progress: { "first-step": 7 } }

const verdict = Locator.inside(cls("foresight"), cls("verdict"))

/** The page at `url`, its preferences and hash read, its session open and its opening turn searched. */
const open = (url = "/", level = first) =>
  Effect.gen(function* () {
    const snapshot = yield* snapshotOf(level)
    const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt(url) })
    const expected = `Winnable in ${snapshot.insight!.optimalMoves.length} moves`
    // Before the session opens, the server's root and its verdict are on screen.
    s.loaded("initial", snapshot)
      .expect(cls("turn-now"))
      .toHaveText("0")
      .expect(verdict)
      .toHaveText(expected)
      .resolve(LoadPreferences, AppMessage.CompletedLoadPreferences({ preferences: quiet }))
      .resolve(ReadSaveLink, AppMessage.CompletedReadSaveLink({ hash: "" }))
    yield* settle(s, OpenSession)
    // The session's own quiet search runs; the server's verdict stays on screen meanwhile, so nothing flickers.
    s.expectExact(RunForesight)
      .expect(cls("foresight"))
      .toHaveAttribute("data-state", "win")
      .expect(verdict)
      .toHaveText(expected)
    yield* settle(s, RunForesight)
    s.expect(verdict).toHaveText(expected)
    return s
  })

type AppScene = Effect.Success<ReturnType<typeof open>>

const press = (s: AppScene, key: string) =>
  Effect.gen(function* () {
    s.fireDocument("keydown", { key }).expectDefaultPrevented().expectExact(StepMove)
    yield* settle(s, StepMove)
  })

/** Level 01 solved in its fewest moves, its best recorded. */
const solved = () =>
  Effect.gen(function* () {
    const keys: Readonly<Record<Move, string>> = { N: "w", S: "s", E: "d", W: "a", WAIT: " " }
    const solution = (yield* snapshotOf(first)).insight!.optimalMoves
    const s = yield* open()
    for (const move of solution) yield* press(s, keys[move])
    yield* settle(s, SavePreferences)
    s.expect(cls("banner"))
      .toHaveAttribute("data-state", "win")
      .expect(cls("turn-now"))
      .toHaveText(String(solution.length))
    return s
  })

/** The route a pending navigation pushes. */
const pushedRoute = (s: AppScene) => {
  const push = s.pending.find((pending) => pending.command.name === Command.nameOf(Router.Push))
  assert.isDefined(push, "a navigation is pending")
  return (push!.command.args as { readonly route: unknown }).route
}

layer(TestServices, { timeout: "120 seconds", excludeTestServices: true })("App scene", (it) => {
  it.effect("shows the level, its turn counter, pips, best and par, and the six plates", () =>
    Effect.gen(function* () {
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
        .toHaveText(/First Step\s*par 5/)
        .expect(Locator.and(cls("plate"), cls("solved")))
        .toHaveText(/✓ 7/)
        // Turn 0 already knows its verdict, and keeps the winning path to itself until asked.
        .expect(verdict)
        .toHaveText("Winnable in 5 moves")
        .expect(Locator.inside(cls("foresight"), cls("badge")))
        .toHaveText("LIVE")
        .expect(Locator.inside(cls("foresight"), cls("telemetry")))
        .toHaveText(
          /^\d+ unique boards? · \d+ dead ends? · [\d.]+ msPress G to preview branching futures, or F to reveal the winning path\.Tap Ghost Swarm to preview futures, or Show Path for the route\.$/
        )
        .expect(Locator.inside(cls("tape"), Locator.tag("i")))
        .toHaveCount(0)
        .expect(cls("power"))
        .toHaveCount(4)
        .expect(HtmlLocator.role("button", { name: /Ghost Swarm/ }))
        .toHaveAttribute("aria-pressed", "false")
        .expect(Locator.and(cls("power"), cls("on")))
        .toHaveCount(0)
        .expect(HtmlLocator.role("button", { name: /Show Path/ }))
        .toHaveAttribute("aria-keyshortcuts", "F")
        .expect(HtmlLocator.role("button", { name: /Show Path/ }))
        .toHaveAttribute("aria-pressed", "false")
        .expect(HtmlLocator.role("button", { name: /Step Hint/ }))
        .toExist()
        .expect(HtmlLocator.role("button", { name: /Share URL/ }))
        .toHaveAttribute("aria-keyshortcuts", "Shift+S")
        .expect(Locator.inside(cls("util-strip"), cls("key")))
        .toHaveCount(4)
        // Turn 0 has nothing to undo, redo or restart: those keys are off rather than advertised.
        .expect(HtmlLocator.role("button", { name: /Undo/ }))
        .toHaveAttribute("disabled", "")
        .expect(HtmlLocator.role("button", { name: /Redo/ }))
        .toHaveAttribute("disabled", "")
        .expect(HtmlLocator.role("button", { name: /Restart/ }))
        .toHaveAttribute("disabled", "")
        .expect(Locator.and(cls("key"), Locator.attr("disabled", "")))
        .toHaveCount(3)
        .expect(Locator.and(cls("power"), Locator.attr("disabled", "")))
        .toHaveCount(0)
        .expect(HtmlLocator.role("button", { name: /^L\s*Links$/ }))
        .toHaveAttribute("aria-keyshortcuts", "L")
        .expect(HtmlLocator.role("button", { name: /Code/ }))
        .toHaveAttribute("aria-keyshortcuts", "I")
        .expect(Locator.attr("id", "demos-link"))
        .toHaveAttribute("href", "/")
        .expect(Locator.attr("id", "demos-link"))
        .toHaveText("←All 10 DemosDemos")
        .expect(cls("stage-caption"))
        .toHaveText(
          "Standard turn-based puzzle logic. ForkScript forks any paused turn in memory to explore future moves, without writing undoMove()."
        )
        .expect(cls("banner"))
        .toHaveAttribute("hidden", "")
        .expect(cls("app"))
        .toHaveAttribute("data-route", "Play")
    }).pipe(Effect.scoped)
  )

  it.effect("moves on WASD and arrows, and leaves keys typed into a field alone", () =>
    Effect.gen(function* () {
      const s = yield* open()
      yield* press(s, "s")
      s.expect(cls("turn-now"))
        .toHaveText("1")
        .expect(Locator.inside(cls("pips"), cls("used")))
        .toHaveCount(1)
        .expect(cls("meta"))
        .toHaveText(/LEFT 11/)
      s.fireDocument("keydown", { key: "s", editable: true }).expectIgnored()
      s.fireDocument("keydown", { key: "s", ctrl: true }).expectIgnored()
      yield* press(s, "ArrowRight")
      s.expect(cls("turn-now")).toHaveText("2")
    }).pipe(Effect.scoped)
  )

  it.effect("F shows the known winning line and its tape at once, and F again hides it", () =>
    Effect.gen(function* () {
      const s = yield* open()
      s.fireDocument("keydown", { key: "f" })
        .expectDefaultPrevented()
        .expectNone()
        .expect(cls("foresight"))
        .toHaveAttribute("data-state", "win")
        .expect(verdict)
        .toHaveText("Winnable in 5 moves")
        .expect(Locator.inside(cls("tape"), Locator.tag("i")))
        .toHaveCount(5)
        .expect(HtmlLocator.role("button", { name: /Hide Path/ }))
        .toExist()
        .fireDocument("keydown", { key: "f" })
        .expectDefaultPrevented()
        .expectNone()
        .expect(Locator.inside(cls("tape"), Locator.tag("i")))
        .toHaveCount(0)
        .expect(HtmlLocator.role("button", { name: /Show Path/ }))
        .toExist()
    }).pipe(Effect.scoped)
  )

  it.effect("G previews sampled futures without the path; F shows the path; each toggles on its own", () =>
    Effect.gen(function* () {
      const s = yield* open()
      const tape = Locator.inside(cls("tape"), Locator.tag("i"))
      const telemetry = Locator.inside(cls("foresight"), cls("telemetry"))
      s.fireDocument("keydown", { key: "g" })
        .expectDefaultPrevented()
        .expectNone()
        .expect(HtmlLocator.role("button", { name: /Hide Swarm/ }))
        .toHaveAttribute("aria-pressed", "true")
        .expect(HtmlLocator.role("button", { name: /Hide Swarm/ }))
        .toHaveText(/swarm active/)
        // The swarm spoils nothing: the path's button is still off and the tape still empty.
        .expect(HtmlLocator.role("button", { name: /Show Path/ }))
        .toHaveAttribute("aria-pressed", "false")
        .expect(tape)
        .toHaveCount(0)
        .expect(telemetry)
        .toHaveText(
          /Showing sampled futures — press F to reveal the winning path\.Showing sampled futures — tap Show Path for the route\.$/
        )
        .fireDocument("keydown", { key: "f" })
        .expectDefaultPrevented()
        .expectNone()
        .expect(HtmlLocator.role("button", { name: /Hide Path/ }))
        .toHaveAttribute("aria-pressed", "true")
        .expect(HtmlLocator.role("button", { name: /Hide Swarm/ }))
        .toHaveAttribute("aria-pressed", "true")
        .expect(tape)
        .toHaveCount(5)
        // G off leaves the path on screen; F off leaves both off.
        .fireDocument("keydown", { key: "g" })
        .expectNone()
        .expect(HtmlLocator.role("button", { name: /Ghost Swarm/ }))
        .toHaveAttribute("aria-pressed", "false")
        .expect(tape)
        .toHaveCount(5)
        .fireDocument("keydown", { key: "f" })
        .expectNone()
        .expect(HtmlLocator.role("button", { name: /Show Path/ }))
        .toHaveAttribute("aria-pressed", "false")
        .expect(tape)
        .toHaveCount(0)
        .expect(Locator.and(cls("power"), cls("on")))
        .toHaveCount(0)
    }).pipe(Effect.scoped)
  )

  it.effect("a won board turns off every control that needs an active turn; Undo and Restart stay", () =>
    Effect.gen(function* () {
      const keys: Readonly<Record<Move, string>> = { N: "w", S: "s", E: "d", W: "a", WAIT: " " }
      const solution = (yield* snapshotOf(first)).insight!.optimalMoves
      const s = yield* open()
      for (const move of solution) yield* press(s, keys[move])
      // A best solve is recorded.
      yield* settle(s, SavePreferences)
      s.expect(cls("banner")).toHaveAttribute("data-state", "win")
      for (const name of [/Wait/, /Ghost Swarm/, /Foresight|Show Path/, /Step Hint/, /Share URL/]) {
        s.expect(HtmlLocator.role("button", { name })).toHaveAttribute("disabled", "")
      }
      s.expect(Locator.and(cls("power"), Locator.attr("disabled", "")))
        .toHaveCount(4)
        .expect(Locator.and(cls("key"), cls("util"), Locator.attr("disabled", "")))
        .toHaveCount(2)
    }).pipe(Effect.scoped)
  )

  it.effect("Enter on a focused Undo or Restart is that button's, never the next level", () =>
    Effect.gen(function* () {
      const s = yield* solved()
      // Enter on the focused Undo takes the key, so the document's Enter arrives taken and opens no next level.
      s.keydown(HtmlLocator.role("button", { name: /Undo/ }), "Enter")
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
      // Restart's Enter goes back to turn 0, again with no next level.
      s.keydown(HtmlLocator.role("button", { name: /Restart/ }), "Enter")
        .expectDefaultPrevented()
        .expectExact(JumpToNode)
      yield* settle(s, JumpToNode)
      s.fireDocument("keydown", { key: "Enter", defaultPrevented: true })
        .expectIgnored()
        .expect(cls("turn-now"))
        .toHaveText("0")
      // A modified Enter is not the button's, and a disabled button takes no key.
      s.keydown(HtmlLocator.role("button", { name: /Redo/ }), "Enter", { shift: true }).expectIgnored()
      s.keydown(HtmlLocator.role("button", { name: /Restart/ }), "Enter").expectIgnored()
    }).pipe(Effect.scoped)
  )

  it.effect("on a won board, Enter with no control focused takes the next level, as the banner's Enter does", () =>
    Effect.gen(function* () {
      const s = yield* solved()
      s.fireDocument("keydown", { key: "Enter" }).expectDefaultPrevented().expectExact(Router.Push)
      assert.deepStrictEqual(pushedRoute(s), routeAt("/?level=bridge-burn"))
      s.resolve(Router.Push, "navigated")
    }).pipe(Effect.scoped)
  )

  it.effect("the focused win banner takes Enter as its click: the next level", () =>
    Effect.gen(function* () {
      const s = yield* solved()
      s.keydown(cls("banner"), "Enter").expectDefaultPrevented().expectExact(Router.Push)
      assert.deepStrictEqual(pushedRoute(s), routeAt("/?level=bridge-burn"))
      s.resolve(Router.Push, "navigated")
    }).pipe(Effect.scoped)
  )

  it.effect("Space on a focused button is that button's, never Wait", () =>
    Effect.gen(function* () {
      const s = yield* open()
      yield* press(s, "s")
      s.expect(cls("turn-now")).toHaveText("1")
      // Space on the focused Undo rewinds; the document's Space then arrives taken and waits for nothing.
      s.keydown(HtmlLocator.role("button", { name: /Undo/ }), " ")
        .expectDefaultPrevented()
        .expectExact(JumpToNode)
      yield* settle(s, JumpToNode)
      s.fireDocument("keydown", { key: " ", defaultPrevented: true })
        .expectIgnored()
        .expect(cls("turn-now"))
        .toHaveText("0")
      // Space on a focused power is its own too: Ghost Swarm toggles, and no turn passes.
      s.keydown(HtmlLocator.role("button", { name: /Ghost Swarm/ }), " ")
        .expectDefaultPrevented()
        .expectNone()
        .expect(HtmlLocator.role("button", { name: /Hide Swarm/ }))
        .toHaveAttribute("aria-pressed", "true")
        .expect(cls("turn-now"))
        .toHaveText("0")
    }).pipe(Effect.scoped)
  )

  it.effect("while the session opens, the powers are off and Wait stays on; they turn on once it opens", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt("/") })
      s.loaded("initial", yield* snapshotOf(first))
        .resolve(LoadPreferences, AppMessage.CompletedLoadPreferences({ preferences: quiet }))
        .resolve(ReadSaveLink, AppMessage.CompletedReadSaveLink({ hash: "" }))
        .expectExact(OpenSession)
      for (const name of [/Ghost Swarm/, /Show Path/, /Step Hint/, /Share URL/]) {
        s.expect(HtmlLocator.role("button", { name })).toHaveAttribute("disabled", "")
      }
      s.expect(Locator.and(cls("power"), Locator.attr("disabled", "")))
        .toHaveCount(4)
        // Undo, Redo and Restart have nowhere to go yet; Wait stays on (a move pressed now waits for the session).
        .expect(Locator.and(cls("util"), Locator.attr("disabled", "")))
        .toHaveCount(3)
        .expect(HtmlLocator.role("button", { name: /Wait/ }))
        .toHaveAttribute("aria-keyshortcuts", "Space")
        // Nothing else started: the open is the only work running.
        .expectExact(OpenSession)
      yield* settle(s, OpenSession)
      s.expect(Locator.and(cls("power"), Locator.attr("disabled", ""))).toHaveCount(0)
      yield* settle(s, RunForesight)
    }).pipe(Effect.scoped)
  )

  it.effect(
    "while a step runs, every control but Wait is off; Wait queues behind it, and all come back as it lands",
    () =>
      Effect.gen(function* () {
        const s = yield* open()
        yield* press(s, "s")
        yield* press(s, "d")
        s.fireDocument("keydown", { key: "z" }).expectExact(JumpToNode)
        yield* settle(s, JumpToNode)
        // Turn 1 has an earlier turn, a remembered branch and a start to go back to: every control is on.
        s.expect(cls("turn-now"))
          .toHaveText("1")
          .expect(Locator.and(cls("power"), Locator.attr("disabled", "")))
          .toHaveCount(0)
          .expect(Locator.and(cls("util"), Locator.attr("disabled", "")))
          .toHaveCount(0)
          .click(HtmlLocator.role("button", { name: /Wait/ }))
          .expectExact(StepMove)
        for (const name of [
          /Ghost Swarm/,
          /Foresight|Show Path/,
          /Step Hint/,
          /Share URL/,
          /Undo/,
          /Redo/,
          /Restart/,
        ]) {
          s.expect(HtmlLocator.role("button", { name })).toHaveAttribute("disabled", "")
        }
        s.expect(Locator.and(cls("power"), Locator.attr("disabled", "")))
          .toHaveCount(4)
          .expect(Locator.and(cls("util"), Locator.attr("disabled", "")))
          .toHaveCount(3)
          // Wait stays on: a second press queues behind the step running and starts nothing yet.
          .click(HtmlLocator.role("button", { name: /Wait/ }))
          .expectExact(StepMove)
        yield* settle(s, StepMove)
        // The queued wait runs next, and the controls stay off for it.
        s.expectExact(StepMove)
          .expect(Locator.and(cls("power"), Locator.attr("disabled", "")))
          .toHaveCount(4)
        yield* settle(s, StepMove)
        s.expect(cls("turn-now"))
          .toHaveText("3")
          .expect(Locator.and(cls("power"), Locator.attr("disabled", "")))
          .toHaveCount(0)
          // Only Redo stays off: the waits branched, and the new turn has nothing to redo.
          .expect(Locator.and(cls("util"), Locator.attr("disabled", "")))
          .toHaveCount(1)
          .expect(HtmlLocator.role("button", { name: /Redo/ }))
          .toHaveAttribute("disabled", "")
      }).pipe(Effect.scoped)
  )

  it.effect("a proven soft-lock has no path to show: the path's key says so and is off", () =>
    Effect.gen(function* () {
      const s = yield* open()
      for (const key of ["a", "s", "d", "d"]) yield* press(s, key)
      s.fireDocument("keydown", { key: "f" }).expectExact(RunForesight)
      yield* settle(s, RunForesight)
      s.expect(cls("foresight"))
        .toHaveAttribute("data-state", "lock")
        .expect(HtmlLocator.role("button", { name: /No Path/ }))
        .toHaveAttribute("disabled", "")
        .expect(HtmlLocator.role("button", { name: /No Path/ }))
        .toHaveText(/already proven/)
        .expect(HtmlLocator.role("button", { name: /Step Hint/ }))
        .toHaveAttribute("disabled", "")
        // The swarm still samples how this board dies, and the turn can still be shared.
        .expect(Locator.and(cls("power"), Locator.attr("disabled", "")))
        .toHaveCount(2)
    }).pipe(Effect.scoped)
  )

  it.effect("on a turn that inherits a soft-lock's proof, F and H start nothing, as their buttons are off", () =>
    Effect.gen(function* () {
      const s = yield* open()
      for (const key of ["a", "s", "d", "d"]) yield* press(s, key)
      s.fireDocument("keydown", { key: "f" }).expectExact(RunForesight)
      yield* settle(s, RunForesight)
      yield* press(s, " ")
      s.expect(cls("turn-now"))
        .toHaveText("5")
        .expect(cls("foresight"))
        .toHaveAttribute("data-state", "lock")
        .expect(HtmlLocator.role("button", { name: /No Path/ }))
        .toHaveAttribute("disabled", "")
        .expect(HtmlLocator.role("button", { name: /Step Hint/ }))
        .toHaveAttribute("disabled", "")
        .fireDocument("keydown", { key: "f" })
        .expectNone()
        .fireDocument("keydown", { key: "h" })
        .expectNone()
        .expect(cls("foresight"))
        .toHaveAttribute("data-state", "lock")
        .expect(HtmlLocator.role("button", { name: /No Path/ }))
        .toHaveAttribute("disabled", "")
    }).pipe(Effect.scoped)
  )

  it.effect("Foresight searches a board it knows nothing about, saying so while it runs", () =>
    Effect.gen(function* () {
      const s = yield* open()
      // Off the winning line (a wait), the new board has no verdict of its own.
      yield* press(s, " ")
      s.expect(verdict)
        .toHaveText("Not searched yet")
        .expect(Locator.inside(cls("foresight"), cls("telemetry")))
        .toHaveText(
          "Press F to explore possible futures of this board.Tap Foresight to explore possible futures of this board."
        )
        .expect(HtmlLocator.role("button", { name: /Foresight/ }))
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
      s.expect(verdict).toHaveText(/^(Winnable in \d+ moves?|Unwinnable from here|Unknown)$/)
    }).pipe(Effect.scoped)
  )

  it.effect("a tap on the board and a pick on the timeline reach the VM", () =>
    Effect.gen(function* () {
      const s = yield* open()
      s.childEmit(GameStage, "play", GameStageEvents.RequestedMove({ move: "S" })).expectExact(StepMove)
      yield* settle(s, StepMove)
      s.expect(cls("turn-now")).toHaveText("1")
      s.childEmit(TimelineTree, "timeline", TimelineTreeEvents.Picked({ id: 0 as NodeId })).expectExact(JumpToNode)
      yield* settle(s, JumpToNode)
      s.expect(cls("turn-now")).toHaveText("0")
    }).pipe(Effect.scoped)
  )

  it.effect("a death shows its banner, and the undo key is the way back", () =>
    Effect.gen(function* () {
      const s = yield* open("/?level=crossfire", crossfire)
      for (const key of ["s", "s", "d", "s", "d", "d"]) yield* press(s, key)
      s.expect(cls("banner"))
        .toHaveAttribute("data-state", "dead")
        .expect(cls("banner"))
        .toHaveText(/LASERED\s*turn 6\s*Z undo · R restart/)
        .expect(Locator.inside(cls("foresight"), cls("verdict")))
        .toHaveText("Dead timeline")
      s.click(cls("banner")).expectExact(JumpToNode)
      yield* settle(s, JumpToNode)
      s.expect(cls("turn-now")).toHaveText("5").expect(cls("banner")).toHaveAttribute("hidden", "")
    }).pipe(Effect.scoped)
  )

  it.effect("a wake pasted into the seal dialog opens the sealed turn", () =>
    Effect.gen(function* () {
      const s = yield* open()
      s.click(HtmlLocator.role("button", { name: /^L\s*Links$/ }))
      s.childEmit(SealModal, "seal-modal-0", SealModalEvents.RequestedWake({ text: "#save=nope" })).expectExact(
        WakeSave
      )
      yield* settle(s, WakeSave)
      s.expect(HtmlLocator.role("status"))
        .toHaveText(/^Save did not resume/)
        .resolve(WaitBeforeDismissal, AppMessage.CompletedWaitBeforeDismissal({ seq: 1 }))
        .expect(HtmlLocator.role("status"))
        .toBeAbsent()
    }).pipe(Effect.scoped)
  )

  it.effect(
    "one step along the winning line: the path button reads Foresight, its touch hint says so, and it shows the rest",
    () =>
      Effect.gen(function* () {
        const s = yield* open()
        const telemetry = Locator.inside(cls("foresight"), cls("telemetry"))
        const foresight = HtmlLocator.role("button", { name: /Foresight/ })
        yield* press(s, "s")
        s.expect(cls("turn-now"))
          .toHaveText("1")
          .expect(verdict)
          .toHaveText("Winnable in 4 moves")
          .expect(HtmlLocator.role("button", { name: /Show Path/ }))
          .toBeAbsent()
          .expect(foresight)
          .toHaveAttribute("aria-keyshortcuts", "F")
          .expect(Locator.inside(telemetry, cls("for-keys")))
          .toHaveText("Press G to preview branching futures, or F to reveal the winning path.")
          .expect(Locator.inside(telemetry, cls("for-touch")))
          .toHaveText("Tap Ghost Swarm to preview futures, or Foresight for the route.")
          .click(foresight)
          .expectExact(RunForesight)
        yield* settle(s, RunForesight)
        s.expect(HtmlLocator.role("button", { name: /Hide Path/ }))
          .toHaveAttribute("aria-pressed", "true")
          .expect(Locator.inside(cls("tape"), Locator.tag("i")))
          .toHaveCount(4)
      }).pipe(Effect.scoped)
  )

  it.effect("a ghost swarm searched on turn 1 gives it its own verdict: button and touch hint both say Show Path", () =>
    Effect.gen(function* () {
      const s = yield* open()
      yield* press(s, "s")
      s.fireDocument("keydown", { key: "g" }).expectDefaultPrevented().expectExact(RunForesight)
      yield* settle(s, RunForesight)
      s.expect(HtmlLocator.role("button", { name: /Hide Swarm/ }))
        .toHaveAttribute("aria-pressed", "true")
        .expect(HtmlLocator.role("button", { name: /Show Path/ }))
        .toHaveAttribute("aria-pressed", "false")
        .expect(Locator.inside(Locator.inside(cls("foresight"), cls("telemetry")), cls("for-touch")))
        .toHaveText("Showing sampled futures — tap Show Path for the route.")
    }).pipe(Effect.scoped)
  )

  it.effect("the 404 takes no play keys or timeline picks, and Back to level 01 goes to level 01", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt("/nowhere") })
      s.loaded("initial", yield* snapshotOf(first))
        .resolve(LoadPreferences, AppMessage.CompletedLoadPreferences({ preferences: quiet }))
        .resolve(ReadSaveLink, AppMessage.CompletedReadSaveLink({ hash: "" }))
      yield* settle(s, OpenSession)
      yield* settle(s, RunForesight)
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
      ])
        s.fireDocument("keydown", key).expectIgnored()
      s.childEmit(TimelineTree, "timeline", TimelineTreeEvents.Picked({ id: 0 as NodeId }))
        .expectNone()
        .click(HtmlLocator.role("button", { name: /Back to level 01/ }))
        .expectExact(Router.Push)
      assert.deepStrictEqual(pushedRoute(s), routeAt("/?level=first-step"))
      s.resolve(Router.Push, "navigated")
    }).pipe(Effect.scoped)
  )

  it.effect("toasts show over the editor and the 404 too, not only over the board", () =>
    Effect.gen(function* () {
      const root = yield* snapshotOf(first)
      const editor = yield* HtmlScene.make(AppNoDeps, { route: routeAt("/editor?level=first-step") })
      editor
        .loaded("initial", root)
        .resolve(LoadPreferences, AppMessage.CompletedLoadPreferences({ preferences: quiet }))
        .resolve(ReadSaveLink, AppMessage.CompletedReadSaveLink({ hash: "" }))
      yield* settle(editor, OpenSession)
      yield* settle(editor, RunForesight)
      // The editor hands back a level without a player: the refusal is a toast over the editor.
      const playerless = { ...first, grid: first.grid.map((row) => row.replace("@", ".")) }
      editor
        .expect(cls("app"))
        .toHaveAttribute("data-route", "Editor")
        .childEmit(LevelEditor, "editor-first-step", LevelEditorEvents.RequestedPlay({ level: playerless }))
        .expect(HtmlLocator.role("status"))
        .toHaveText("Expected one player and one goal")
        .resolve(WaitBeforeDismissal, AppMessage.CompletedWaitBeforeDismissal({ seq: 1 }))
        .expect(HtmlLocator.role("status"))
        .toBeAbsent()

      const missing = yield* HtmlScene.make(AppNoDeps, { route: routeAt("/nowhere") })
      missing
        .loaded("initial", root)
        .resolve(LoadPreferences, AppMessage.CompletedLoadPreferences({ preferences: quiet }))
        .resolve(ReadSaveLink, AppMessage.CompletedReadSaveLink({ hash: "" }))
      yield* settle(missing, OpenSession)
      yield* settle(missing, RunForesight)
      missing
        .expect(cls("app"))
        .toHaveAttribute("data-route", "NotFound")
        .click(HtmlLocator.role("button", { name: /^L\s*Links$/ }))
        .childEmit(SealModal, "seal-modal-0", SealModalEvents.RequestedWake({ text: "#save=nope" }))
        .expectExact(WakeSave)
      yield* settle(missing, WakeSave)
      missing
        .expect(HtmlLocator.role("status"))
        .toHaveText(/^Save did not resume/)
        .resolve(WaitBeforeDismissal, AppMessage.CompletedWaitBeforeDismissal({ seq: 1 }))
        .expect(HtmlLocator.role("status"))
        .toBeAbsent()
    }).pipe(Effect.scoped)
  )

  it.effect(
    "in the editor the custom plate plays its level, by click or by Enter, and Enter on it proves nothing",
    () =>
      Effect.gen(function* () {
        const custom = Schema.decodeUnknownSync(Level)({ ...first, id: "custom", name: "Custom", par: null })
        const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt(`/editor?custom=${encodeCustomLevel(custom)}`) })
        s.loaded("initial", yield* snapshotOf(custom))
          .resolve(LoadPreferences, AppMessage.CompletedLoadPreferences({ preferences: quiet }))
          .resolve(ReadSaveLink, AppMessage.CompletedReadSaveLink({ hash: "" }))
        yield* settle(s, OpenSession)
        yield* settle(s, RunForesight)
        const plate = Locator.and(cls("plate"), Locator.attr("title", "Custom"))
        s.expect(cls("app"))
          .toHaveAttribute("data-route", "Editor")
          .expect(plate)
          .toHaveAttribute("aria-pressed", "true")
          .expect(Locator.and(cls("plate"), Locator.attr("aria-pressed", "true")))
          .toHaveCount(1)
          // A click plays the custom level, as a built-in plate plays its own.
          .click(plate)
          .expectExact(Router.Push)
          .resolve(Router.Push, "navigated")
          // Enter on the focused plate is the plate's too: it takes the key, so the editor's Enter finds it taken.
          .keydown(plate, "Enter")
          .expectDefaultPrevented()
          .expectExact(Router.Push)
          .resolve(Router.Push, "navigated")
          .fireDocument("keydown", { key: "Enter", defaultPrevented: true })
          .expectIgnored()
      }).pipe(Effect.scoped)
  )

  it.effect(
    "global ? Explain toggle illuminates all five regions, opens popovers from Details/inline ? buttons, and dismisses with Esc or backdrop",
    () =>
      Effect.gen(function* () {
        const s = yield* open()
        // Starts OFF by default, with all five inline `?` triggers present and an unclipped level objective.
        s.expect(Locator.attr("id", "explain-toggle"))
          .toHaveAttribute("aria-pressed", "false")
          .expect(Locator.attr("id", "explain-guide"))
          .toBeAbsent()
          .expect(cls("xray-card"))
          .toHaveCount(0)
          .expect(Locator.attr("id", "explain-popover"))
          .toBeAbsent()
          .expect(cls("lvl-desc"))
          .toHaveText("Push the crate south to block the laser beam, then step onto the emerald goal pad.")
          .expect(cls("explain-btn"))
          .toHaveCount(4)

        // Toggle global `? Explain` ON via the top-bar button.
        s.click(Locator.attr("id", "explain-toggle"))
          .expect(Locator.attr("id", "explain-toggle"))
          .toHaveAttribute("aria-pressed", "true")
          .expect(Locator.attr("id", "explain-guide"))
          .toExist()
          .expect(Locator.attr("data-xray", "board"))
          .toExist()
          .expect(Locator.attr("data-xray", "readout"))
          .toExist()
          .expect(Locator.attr("data-xray", "foresight"))
          .toExist()
          .expect(Locator.attr("data-xray", "powers"))
          .toExist()

        // Clicking `Details →` on Foresight opens its anchored popover with all three sections.
        s.click(Locator.attr("data-xray-detail", "foresight"))
          .expectMount(PositionExplainPopover({ topic: "foresight" }))
          .expect(Locator.attr("id", "explain-popover"))
          .toHaveAttribute("data-explain-topic", "foresight")
          .expect(Locator.attr("id", "explain-popover"))
          .toHaveText(
            /WHAT YOU'RE LOOKING AT[\s\S]*WHAT FORKSCRIPT IS DOING HERE[\s\S]*k\.resume[\s\S]*undoMove\(\)[\s\S]*TRY THIS/
          )

        // First Escape closes the popover while keeping the global guide active; second Escape exits guide mode.
        s.fireDocument("keydown", { key: "Escape" })
          .expectDefaultPrevented()
          .expect(Locator.attr("id", "explain-popover"))
          .toBeAbsent()
          .expect(Locator.attr("id", "explain-guide"))
          .toExist()
          .fireDocument("keydown", { key: "Escape" })
          .expectDefaultPrevented()
          .expect(Locator.attr("id", "explain-guide"))
          .toBeAbsent()
          .expect(Locator.attr("id", "explain-toggle"))
          .toHaveAttribute("aria-pressed", "false")

        // Inline `?` triggers open their anchored popover and dismiss on backdrop click or re-click.
        for (const topic of ["board", "readout", "powers"] as const) {
          s.click(Locator.attr("data-explain-trigger", topic))
            .expectMount(PositionExplainPopover({ topic }))
            .expect(Locator.attr("id", "explain-popover"))
            .toHaveAttribute("data-explain-topic", topic)
        }
        s.click(Locator.attr("id", "explain-backdrop")).expect(Locator.attr("id", "explain-popover")).toBeAbsent()

        // Timeline's `?` trigger event opens the timeline popover, and its × button closes it.
        s.childEmit(TimelineTree, "timeline", TimelineTreeEvents.RequestedExplain())
          .expectMount(PositionExplainPopover({ topic: "timeline" }))
          .expect(Locator.attr("id", "explain-popover"))
          .toHaveAttribute("data-explain-topic", "timeline")
          .click(Locator.attr("id", "close-explain-popover"))
          .expect(Locator.attr("id", "explain-popover"))
          .toBeAbsent()
      }).pipe(Effect.scoped)
  )

  it.effect("clicking another level plate from a solved board navigates to that level cleanly", () =>
    Effect.gen(function* () {
      const s = yield* solved()
      s.click(Locator.attr("data-explain-trigger", "board"))
        .expectMount(PositionExplainPopover({ topic: "board" }))
        .fireDocument("keydown", { key: "s" })
        .expect(cls("banner"))
        .toHaveAttribute("data-state", "win")
        .click(HtmlLocator.role("button", { name: /Bridge Burn/ }))
        .expectExact(Router.Push)
      assert.deepStrictEqual(pushedRoute(s), routeAt("/?level=bridge-burn"))
      s.resolve(Router.Push, "navigated")
    }).pipe(Effect.scoped)
  )
})

// ---------------------------------------------------------------------------------------------------------------
// The stage: a canvas the renderer draws from mount args, and pointer input turned into moves.
// ---------------------------------------------------------------------------------------------------------------

/** Acknowledges every event a scene's component emitted that no step acknowledged yet. */
const acknowledgeAll = <E>(s: {
  readonly current: { readonly emitted: ReadonlyArray<E> }
  emitted(...events: readonly [E, ...Array<E>]): unknown
}) => {
  const [head, ...rest] = s.current.emitted
  if (head !== undefined) s.emitted(head, ...rest)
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
  it.effect("hands the renderer the scene, its own clock (capped per frame) and the hovered tile", () =>
    Effect.gen(function* () {
      const scene = sceneOf(false)
      const s = yield* HtmlScene.make(GameStage, { scene, interactive: true, paused: false })
      s.expectMount(DrawBoard({ scene, clock: 0, hover: -1 }))
        .expect(Locator.tag("canvas"))
        .toHaveAttribute("aria-label", "Game board")
        .frame(16)
        .expectMount(DrawBoard({ scene, clock: 16, hover: -1 }))
        .frame(400)
        .expectMount(DrawBoard({ scene, clock: 66, hover: -1 }))
        // The mouse over a tile in the player's row lights it; one off the row doesn't.
        .mounted(DrawBoard, pointer("move", 10, 300, 100))
        .expectMount(DrawBoard({ scene, clock: 66, hover: 10 }))
        .mounted(DrawBoard, pointer("move", 17, 340, 160))
        .expectMount(DrawBoard({ scene, clock: 66, hover: -1 }))
    })
  )

  it.effect("a tap beside the pawn moves toward it, and a swipe moves its way", () =>
    Effect.gen(function* () {
      const scene = sceneOf(false)
      const s = yield* HtmlScene.make(GameStage, { scene, interactive: true, paused: false })
      s.expectMount(DrawBoard({ scene, clock: 0, hover: -1 }))
        .mounted(DrawBoard, pointer("down", 16, 200, 200))
        .mounted(DrawBoard, pointer("up", 16, 202, 201))
        .emitted(GameStageEvents.RequestedMove({ move: "S" }))
        .mounted(DrawBoard, pointer("down", 9, 200, 200))
        .mounted(DrawBoard, pointer("up", 9, 200, 200))
        .emitted(GameStageEvents.RequestedMove({ move: "WAIT" }))
        .mounted(DrawBoard, pointer("down", 9, 200, 200))
        .mounted(DrawBoard, pointer("up", 30, 120, 210))
        .emitted(GameStageEvents.RequestedMove({ move: "W" }))
    })
  )

  it.effect("in the editor a press and a drag paint", () =>
    Effect.gen(function* () {
      const scene = sceneOf(true)
      const s = yield* HtmlScene.make(GameStage, { scene, interactive: true, paused: false })
      s.expectMount(DrawBoard({ scene, clock: 0, hover: -1 }))
        .mounted(DrawBoard, pointer("down", 8, 100, 100))
        .emitted(GameStageEvents.RequestedPaint({ tile: 8 }))
        .mounted(DrawBoard, pointer("move", 15, 100, 140))
        .emitted(GameStageEvents.RequestedPaint({ tile: 15 }))
        .expectMount(DrawBoard({ scene, clock: 0, hover: 15 }))
        .mounted(DrawBoard, pointer("up", 15, 100, 140))
        .mounted(DrawBoard, pointer("move", 22, 100, 180))
        .expectMount(DrawBoard({ scene, clock: 0, hover: 22 }))
    })
  )
})

// ---------------------------------------------------------------------------------------------------------------
// The timeline: an SVG of lanes over turns.
// ---------------------------------------------------------------------------------------------------------------

const firstBoard = previewBoard(first)

const node = (id: number, parentId: number | null, move: Move | null, turn: number, status: TimelineNode["status"]) =>
  ({
    board: firstBoard,
    moves: null,
    id: id as NodeId,
    parentId: parentId as NodeId | null,
    move,
    turn,
    status,
    reason: status === "dead" ? "laser" : null,
    live: status === "playing",
  }) satisfies TimelineNode

const branching: TimelineGraph = {
  levelKey: "first-step",
  rootId: 0 as NodeId,
  activeId: 2 as NodeId,
  nodes: [
    node(0, null, null, 0, "playing"),
    node(1, 0, "W", 1, "playing"),
    node(2, 1, "S", 2, "playing"),
    node(3, 0, "S", 1, "dead"),
  ],
}

describe("TimelineTree scene", () => {
  it.effect("draws every node in its lane, marks the path to the active one, and jumps on a click", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(TimelineTree, {
        timeline: branching,
        maxTurns: 12,
        marks: { "1": "locked", "0": "proven" },
        rewindTo: 0 as NodeId,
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
        // The root's glyph is its turn number, like the axis above it.
        .expect(Locator.inside(Locator.and(cls("node"), cls("root")), cls("glyph")))
        .toHaveText("0")
        .expect(cls("timeline-legend"))
        .toHaveText("currentlive turnwindeadunwinnableSelect any turn to jump back")
        .expect(cls("timeline-touch-hint"))
        .toHaveText("Tap any turn to rewind")
        // Only a lone root gets the hint beside it.
        .expect(cls("tree-hint"))
        .toHaveCount(0)
        .expect(Locator.and(Locator.tag("line"), cls("limit")))
        .toHaveCount(1)
        .click(Locator.attr("data-id", "3"))
        .emitted(TimelineTreeEvents.Picked({ id: 3 as NodeId }))
        // The active node is where the player already is.
        .click(Locator.attr("data-id", "2"))
    })
  )

  it.effect("ignores picks while a step runs, without dimming the tree", () =>
    Effect.gen(function* () {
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

  it.effect("ignores picks while dimmed", () =>
    Effect.gen(function* () {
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

// ---------------------------------------------------------------------------------------------------------------
// The level editor: palette, steppers, ForkScript proof, and play.
// ---------------------------------------------------------------------------------------------------------------

layer(TestServices, { timeout: "120 seconds", excludeTestServices: true })("LevelEditor scene", (it) => {
  it.effect("paints with the palette, proves the level in the VM, and hands it back to play", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(LevelEditorNoDeps, { initialLevel: first, sound: false, shortcuts: true })
      for (const [symbol] of EditorTools) s.expectMount(PaintSwatch({ symbol }))
      s.expect(Locator.inside(cls("palette"), Locator.tag("button")))
        .toHaveCount(EditorTools.length + 1)
        .expect(HtmlLocator.role("button", { name: "Wall" }))
        .toHaveAttribute("aria-pressed", "true")
        // The palette is a ui-kit ToggleGroup: a scene stands in for what it emits (`App.play.test.ts` clicks it for real).
        .childEmit(ToggleGroup, ToggleGroupEvents.Toggled({ value: ["."] }))
        .expect(HtmlLocator.role("button", { name: "Floor" }))
        .toHaveAttribute("aria-pressed", "true")
        // Turns: 12 → 13.
        .click(HtmlLocator.role("button", { name: "More turns" }))
        .expect(cls("steppers"))
        .toHaveText(/Turns\s*−\s*13\s*\+/)
      // The edit reported its draft, so the parent never loses it.
      const [edited] = s.current.emitted
      assert.strictEqual(edited?._tag, "Edited")
      acknowledgeAll(s)
      s.click(HtmlLocator.role("button", { name: /Prove Solvable/ }))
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
        // Any edit clears the proof: here a wall painted into floor.
        .childEmit(GameStage, "editor", GameStageEvents.RequestedPaint({ tile: 10 }))
        .expect(cls("editor"))
        .toHaveAttribute("data-state", "idle")
      // The paint reported its draft too.
      assert.deepStrictEqual(
        s.current.emitted.map((event) => event._tag),
        ["Edited"]
      )
      acknowledgeAll(s)
      s.click(HtmlLocator.role("button", { name: /Play it/ }))
      const played = s.current.emitted.at(-1)
      assert.isDefined(played)
      assert.strictEqual(played?._tag, "RequestedPlay")
      if (played?._tag === "RequestedPlay") {
        assert.strictEqual(played.level.maxTurns, 13)
        assert.strictEqual(played.level.par, null)
        acknowledgeAll(s)
      }
    }).pipe(Effect.scoped)
  )

  it.effect("Prove Solvable is off while its proof runs, and back on once the proof answers", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(LevelEditorNoDeps, { initialLevel: first, sound: false, shortcuts: true })
      for (const [symbol] of EditorTools) s.expectMount(PaintSwatch({ symbol }))
      const proveButton = HtmlLocator.role("button", { name: /Prove Solvable/ })
      s.expect(proveButton)
        .toBeDisabled(false)
        .click(proveButton)
        .expectExact(ProveLevel)
        .expect(Locator.inside(cls("editor"), cls("verdict")))
        .toHaveText("Proving…")
        .expect(proveButton)
        .toHaveAttribute("disabled", "")
        // Enter starts no second proof while the first runs.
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
    Effect.gen(function* () {
      const low = yield* HtmlScene.make(LevelEditorNoDeps, {
        initialLevel: { ...first, maxTurns: 1 },
        sound: false,
        shortcuts: true,
      })
      for (const [symbol] of EditorTools) low.expectMount(PaintSwatch({ symbol }))
      low.click(HtmlLocator.role("button", { name: /Prove Solvable/ })).expectExact(ProveLevel)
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
      for (const [symbol] of EditorTools) high.expectMount(PaintSwatch({ symbol }))
      high
        .expect(HtmlLocator.role("button", { name: "More turns" }))
        .toBeDisabled()
        .expect(HtmlLocator.role("button", { name: "Fewer turns" }))
        .toBeDisabled(false)
    }).pipe(Effect.scoped)
  )

  it.effect("Enter on a focused button is that button's, never Prove Solvable; Enter with none focused proves", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(LevelEditorNoDeps, { initialLevel: first, sound: false, shortcuts: true })
      for (const [symbol] of EditorTools) s.expectMount(PaintSwatch({ symbol }))
      // A focused button takes Enter as its click, so the document's Enter arrives taken and proves nothing.
      const taken = { key: "Enter", defaultPrevented: true }
      s.keydown(HtmlLocator.role("button", { name: /Play it/ }), "Enter").expectDefaultPrevented()
      assert.deepStrictEqual(
        s.current.emitted.map((event) => event._tag),
        ["RequestedPlay"]
      )
      acknowledgeAll(s)
      s.fireDocument("keydown", taken)
        .expectIgnored()
        // A stepper steps: turns 12 → 13.
        .keydown(HtmlLocator.role("button", { name: "More turns" }), "Enter")
        .expectDefaultPrevented()
        .expect(cls("steppers"))
        .toHaveText(/Turns\s*−\s*13\s*\+/)
      // The step reported its draft.
      assert.deepStrictEqual(
        s.current.emitted.map((event) => event._tag),
        ["Edited"]
      )
      acknowledgeAll(s)
      s.fireDocument("keydown", taken)
        .expectIgnored()
        // A palette tile is picked.
        .keydown(HtmlLocator.role("button", { name: "Floor" }), "Enter")
        .expectDefaultPrevented()
        .expect(HtmlLocator.role("button", { name: "Floor" }))
        .toHaveAttribute("aria-pressed", "true")
      acknowledgeAll(s)
      s.fireDocument("keydown", taken)
        .expectIgnored()
        // A modified Enter is not the button's.
        .keydown(HtmlLocator.role("button", { name: "New patrol" }), "Enter", { shift: true })
        .expectIgnored()
        .expectNone()
      acknowledgeAll(s)
      // With no control focused, the key reaches the document untaken: Enter proves.
      s.fireDocument("keydown", { key: "Enter" }).expectDefaultPrevented().expectExact(ProveLevel)
      yield* settle(s, ProveLevel)
      s.expect(Locator.inside(cls("editor"), cls("verdict"))).toHaveText("Solvable · par 5")
    }).pipe(Effect.scoped)
  )

  it.effect("reports a broken level instead of proving it", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(LevelEditorNoDeps, { initialLevel: first, sound: false, shortcuts: true })
      for (const [symbol] of EditorTools) s.expectMount(PaintSwatch({ symbol }))
      // A wall painted over the goal leaves the level without one.
      // Pressing the pressed tool again keeps it in hand.
      s.childEmit(ToggleGroup, ToggleGroupEvents.Toggled({ value: [] }))
        .expect(HtmlLocator.role("button", { name: "Wall" }))
        .toHaveAttribute("aria-pressed", "true")
        .childEmit(GameStage, "editor", GameStageEvents.RequestedPaint({ tile: 32 }))
      acknowledgeAll(s)
      s.click(HtmlLocator.role("button", { name: /Prove Solvable/ }))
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
  it.effect("holds still while paused, in the editor, and under reduced motion, where every cue cuts", () =>
    Effect.gen(function* () {
      const scene = sceneOf(false)
      const paused = yield* HtmlScene.make(GameStage, { scene, interactive: true, paused: true })
      paused.expectMount(DrawBoard({ scene, clock: 0, hover: -1 }))
      assert.throws(() => paused.frame(16), /animation frames/)

      const editing = yield* HtmlScene.make(GameStage, { scene: sceneOf(true), interactive: true, paused: false })
      editing.expectMount(DrawBoard({ scene: sceneOf(true), clock: 0, hover: -1 }))
      assert.throws(() => editing.frame(16), /animation frames/)

      const stepping: StageScene = { ...scene, cue: { seq: 1, kind: "step", move: "S", from: scene.board } }
      const reduced = yield* HtmlScene.make(GameStage, { scene: stepping, interactive: true, paused: false })
      reduced
        .expectMount(DrawBoard({ scene: stepping, clock: 0, hover: -1 }))
        .mediaQuery("(prefers-reduced-motion: reduce)", true)
        .expectMount(
          DrawBoard({ scene: { ...stepping, cue: { ...stepping.cue, kind: "snap", from: null } }, clock: 0, hover: -1 })
        )
      assert.throws(() => reduced.frame(16), /animation frames/)
    })
  )
})

describe("TimelineTree scene: keyboard", () => {
  it.effect("each node is a tab stop that Enter or Space picks; a dimmed tree takes none", () =>
    Effect.gen(function* () {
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
        .emitted(TimelineTreeEvents.Picked({ id: 3 as NodeId }))
        .keydown(Locator.attr("data-id", "1"), " ")
        .emitted(TimelineTreeEvents.Picked({ id: 1 as NodeId }))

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
  it.effect("⇧S seals, C copies, and Enter in the paste box wakes, as its badges say", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(SealModal, { open: true, notice, canSeal: true, busy: false })
      s.expect(HtmlLocator.role("dialog"))
        .toExist()
        .expect(HtmlLocator.role("heading", { name: "Freeze & resume a turn" }))
        .toExist()
        .expect(HtmlLocator.role("button", { name: /Copy link/ }))
        .toHaveAttribute("aria-keyshortcuts", "C")
        .expect(HtmlLocator.role("button", { name: /Freeze this turn/ }))
        .toHaveAttribute("aria-keyshortcuts", "Shift+S")
        .fireDocument("keydown", { key: "S", shift: true, modal: true })
        .emitted(SealModalEvents.RequestedSeal())
        .fireDocument("keydown", { key: "c", modal: true })
        .emitted(SealModalEvents.RequestedCopy())
        .type(HtmlLocator.label("RESUME FROM A LINK"), "  #save=pasted  ")
        .keydown(HtmlLocator.label("RESUME FROM A LINK"), "Enter")
        .emitted(SealModalEvents.RequestedWake({ text: "#save=pasted" }))
        // Shift+Enter breaks a line instead.
        .keydown(HtmlLocator.label("RESUME FROM A LINK"), "Enter", { shift: true })
        .expectIgnored()
        // A wake that fails leaves the pasted text to fix.
        .expect(HtmlLocator.label("RESUME FROM A LINK"))
        .toHaveValue("  #save=pasted  ")
    })
  )

  it.effect("refuses to seal an ended turn or while busy, and has nothing to copy before a seal", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(SealModal, { open: true, notice: null, canSeal: false, busy: false })
      s.expect(HtmlLocator.role("button", { name: /Freeze this turn/ }))
        .toBeDisabled()
        .expect(HtmlLocator.role("button", { name: /Copy link/ }))
        .toBeDisabled()
        .fireDocument("keydown", { key: "S", shift: true, modal: true })
        .fireDocument("keydown", { key: "c", modal: true })
      assert.deepStrictEqual(s.current.emitted, [])
      const busy = yield* HtmlScene.make(SealModal, { open: true, notice, canSeal: true, busy: true })
      busy.fireDocument("keydown", { key: "S", shift: true, modal: true })
      assert.deepStrictEqual(busy.current.emitted, [])
    })
  )

  it.effect("listens for no shortcut while closed", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(SealModal, { open: false, notice, canSeal: true, busy: false })
      assert.isFalse(
        s.subscriptions.some((key) => key.includes("keydown")),
        String(s.subscriptions)
      )
    })
  )
})

describe("LevelEditor scene: notes and keys", () => {
  it.effect("a patrol step that skips a tile is refused with a note, and the next good edit clears it", () =>
    Effect.gen(function* () {
      const sentinel = BuiltinLevels[4]!
      const s = yield* HtmlScene.make(LevelEditorNoDeps, { initialLevel: sentinel, sound: false, shortcuts: true })
      for (const [symbol] of EditorTools) s.expectMount(PaintSwatch({ symbol }))
      // Row 3, column 2 is a wall: a patrol can't start there.
      s.click(HtmlLocator.role("button", { name: "New patrol" }))
        .childEmit(GameStage, "editor", GameStageEvents.RequestedPaint({ tile: 15 }))
        .expect(cls("editor-hint"))
        .toHaveText("Patrols only walk on floor, switches, crumbling tiles, or the goal")
        .expect(cls("patrols-summary"))
        .toHaveText(/^1 patrol · track 1: 3 tiles$/)
      assert.deepStrictEqual(s.current.emitted, [], "a refused patrol tile reports no draft")
      s.childEmit(GameStage, "editor", GameStageEvents.RequestedPaint({ tile: 16 }))
      acknowledgeAll(s)
      s.childEmit(GameStage, "editor", GameStageEvents.RequestedPaint({ tile: 18 }))
        .expect(cls("editor-hint"))
        .toHaveText(/A patrol steps one tile at a time: pick a tile beside row 3, column 3/)
      assert.deepStrictEqual(s.current.emitted, [], "a refused step reports no draft")
      s.childEmit(GameStage, "editor", GameStageEvents.RequestedPaint({ tile: 17 }))
      acknowledgeAll(s)
      s.expect(cls("editor-hint"))
        .toHaveAttribute("hidden", "")
        .expect(cls("patrols-summary"))
        .toHaveText(/track 2: 2 tiles/)
        .expect(HtmlLocator.role("button", { name: "More width" }))
        .toBeDisabled(false)
        .click(HtmlLocator.role("button", { name: "More width" }))
      acknowledgeAll(s)
      // At 8 wide a wider step would change nothing, so the button turns off (a step forced past it is refused).
      s.expect(HtmlLocator.role("button", { name: "More width" }))
        .toBeDisabled()
        .expect(HtmlLocator.role("button", { name: "Fewer width" }))
        .toBeDisabled(false)
    })
  )

  it.effect(
    "a 1-tile patrol reads as unfinished, turns Phase off, and holds back Prove and Play until its second tile",
    () =>
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(LevelEditorNoDeps, { initialLevel: first, sound: false, shortcuts: true })
        for (const [symbol] of EditorTools) s.expectMount(PaintSwatch({ symbol }))
        s.expect(HtmlLocator.role("button", { name: "Fewer phase" }))
          .toBeDisabled()
          .click(HtmlLocator.role("button", { name: "New patrol" }))
          .childEmit(GameStage, "editor", GameStageEvents.RequestedPaint({ tile: 17 }))
        acknowledgeAll(s)
        s.expect(cls("patrols-summary"))
          .toHaveText("1 patrol · track 1: 1 tile — pick an adjacent floor tile to finish")
          .expect(cls("steppers"))
          .toHaveText(/Phase\s*−\s*—\s*\+/)
          .expect(HtmlLocator.role("button", { name: "Fewer phase" }))
          .toBeDisabled()
          .expect(HtmlLocator.role("button", { name: "More phase" }))
          .toBeDisabled()
          .click(HtmlLocator.role("button", { name: /Prove Solvable/ }))
          .expect(Locator.inside(cls("editor"), cls("verdict")))
          .toHaveText("Invalid level")
          .expect(Locator.inside(cls("editor"), cls("telemetry")))
          .toHaveText("Finish or clear the 1-tile patrol (a patrol needs at least 2 tiles)")
          .click(HtmlLocator.role("button", { name: /Play it/ }))
        assert.deepStrictEqual(s.current.emitted, [], "no level is played without its patrol")
        s.click(HtmlLocator.role("button", { name: "New patrol" }))
          .expect(cls("editor-hint"))
          .toHaveText("Finish or clear the current 1-tile patrol first")
          .childEmit(GameStage, "editor", GameStageEvents.RequestedPaint({ tile: 18 }))
        acknowledgeAll(s)
        s.expect(cls("patrols-summary"))
          .toHaveText("1 patrol · track 1: 2 tiles")
          .expect(cls("steppers"))
          .toHaveText(/Phase\s*−\s*0\s*\+/)
          .expect(HtmlLocator.role("button", { name: "More phase" }))
          .toBeDisabled(false)
          .click(HtmlLocator.role("button", { name: /Play it/ }))
        const played = s.current.emitted.at(-1)
        assert.isTrue(
          played?._tag === "RequestedPlay" && played.level.tracks?.length === 1,
          "the level played has its patrol"
        )
        acknowledgeAll(s)
      })
  )

  it.effect(
    "a 1-tile patrol survives leaving and reopening the editor, still unfinished, and the next tile finishes it",
    () =>
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(LevelEditorNoDeps, { initialLevel: first, sound: false, shortcuts: true })
        for (const [symbol] of EditorTools) s.expectMount(PaintSwatch({ symbol }))
        s.click(HtmlLocator.role("button", { name: "New patrol" })).childEmit(
          GameStage,
          "editor",
          GameStageEvents.RequestedPaint({ tile: 17 })
        )
        // The draft reported to the parent keeps the patrol half laid, so the parent hands it back on reopening.
        const edited = s.current.emitted.at(-1)
        assert.isTrue(edited?._tag === "Edited", "the paint reported its draft")
        const draft = edited?._tag === "Edited" ? edited.level : first
        assert.deepStrictEqual(draft.tracks, [{ path: [[2, 3]], phase: 0 }])
        acknowledgeAll(s)
        // Escape leaves; the parent opens a fresh editor on the draft it kept.
        s.fireDocument("keydown", { key: "Escape" }).emitted(LevelEditorEvents.RequestedClose())
        const reopened = yield* HtmlScene.make(LevelEditorNoDeps, {
          initialLevel: draft,
          sound: false,
          shortcuts: true,
        })
        for (const [symbol] of EditorTools) reopened.expectMount(PaintSwatch({ symbol }))
        reopened
          .expect(cls("patrols-summary"))
          .toHaveText("1 patrol · track 1: 1 tile — pick an adjacent floor tile to finish")
          .expect(HtmlLocator.role("button", { name: "Patrol track" }))
          .toHaveAttribute("aria-pressed", "true")
          .click(HtmlLocator.role("button", { name: /Prove Solvable/ }))
          .expect(Locator.inside(cls("editor"), cls("verdict")))
          .toHaveText("Invalid level")
          .expect(Locator.inside(cls("editor"), cls("telemetry")))
          .toHaveText("Finish or clear the 1-tile patrol (a patrol needs at least 2 tiles)")
          .fireDocument("keydown", { key: "Enter" })
          .expect(Locator.inside(cls("editor"), cls("verdict")))
          .toHaveText("Invalid level")
          .click(HtmlLocator.role("button", { name: /Play it/ }))
          .fireDocument("keydown", { key: "p" })
        assert.deepStrictEqual(reopened.current.emitted, [], "no level is proved or played without its patrol")
        // The patrol is still in hand: the tile beside it finishes it.
        reopened.childEmit(GameStage, "editor", GameStageEvents.RequestedPaint({ tile: 18 }))
        const finished = reopened.current.emitted.at(-1)
        assert.isTrue(
          finished?._tag === "Edited" && finished.level.tracks?.[0]?.path.length === 2,
          "the draft's patrol has its second tile"
        )
        acknowledgeAll(reopened)
        reopened
          .expect(cls("patrols-summary"))
          .toHaveText("1 patrol · track 1: 2 tiles")
          .click(HtmlLocator.role("button", { name: /Play it/ }))
        const played = reopened.current.emitted.at(-1)
        assert.isTrue(
          played?._tag === "RequestedPlay" && played.level.tracks?.length === 1,
          "the level played has its patrol"
        )
        acknowledgeAll(reopened)
      })
  )

  it.effect(
    "a wall painted over a patrol's tile drops that patrol, as the draft played does, and Clear turns off",
    () =>
      Effect.gen(function* () {
        const sentinel = BuiltinLevels[4]!
        const s = yield* HtmlScene.make(LevelEditorNoDeps, { initialLevel: sentinel, sound: false, shortcuts: true })
        for (const [symbol] of EditorTools) s.expectMount(PaintSwatch({ symbol }))
        s.expect(cls("patrols-summary"))
          .toHaveText(/^1 patrol · track 1: 3 tiles$/)
          .expect(Locator.and(HtmlLocator.role("button", { name: "Clear" }), Locator.attr("disabled", "")))
          .toHaveCount(0)
          // The wall in hand, over the patrol's leftmost tile on the bottom row (row 8, column 4).
          .childEmit(GameStage, "editor", GameStageEvents.RequestedPaint({ tile: 7 * 7 + 3 }))
          .expect(cls("patrols-summary"))
          .toHaveText("No patrols. Pick ⟲ and click a path of floor tiles.")
          .expect(cls("steppers"))
          .toHaveText(/Phase\s*−\s*—\s*\+/)
          .expect(HtmlLocator.role("button", { name: "Clear" }))
          .toHaveAttribute("disabled", "")
        const [edited] = s.current.emitted
        assert.isTrue(edited?._tag === "Edited" && edited.level.tracks === undefined, "the draft has no patrols")
        acknowledgeAll(s)
        s.click(HtmlLocator.role("button", { name: /Play it/ }))
        const played = s.current.emitted.at(-1)
        assert.isTrue(
          played?._tag === "RequestedPlay" && played.level.tracks === undefined,
          "nor does the level played"
        )
        acknowledgeAll(s)
      })
  )

  it.effect("its keys run only while its parent says they're live", () =>
    Effect.gen(function* () {
      const live = yield* HtmlScene.make(LevelEditorNoDeps, { initialLevel: first, sound: false, shortcuts: true })
      for (const [symbol] of EditorTools) live.expectMount(PaintSwatch({ symbol }))
      live.fireDocument("keydown", { key: "Escape" }).emitted(LevelEditorEvents.RequestedClose())
      const covered = yield* HtmlScene.make(LevelEditorNoDeps, { initialLevel: first, sound: false, shortcuts: false })
      assert.isFalse(
        covered.subscriptions.some((key) => key.includes("keydown")),
        String(covered.subscriptions)
      )
      for (const [symbol] of EditorTools) covered.expectMount(PaintSwatch({ symbol }))
    })
  )
})

describe("TimelineTree scene: turn 0", () => {
  const lone: TimelineGraph = {
    levelKey: "first-step",
    rootId: 0 as NodeId,
    activeId: 0 as NodeId,
    nodes: [node(0, null, null, 0, "playing")],
  }

  it.effect("a lone root on a wide timeline says what the tree is for; a narrow one stays quiet", () =>
    Effect.gen(function* () {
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
        .toHaveText("Every turn stays live in memory as you move, rewind, or branch")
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
        // Every turn's tick, 0 through 12, is labelled on a phone too.
        .expect(Locator.inside(cls("axis"), Locator.tag("text")))
        .toHaveCount(13)
    })
  )
})

describe("layoutTree", () => {
  it("fits every turn of a 12-turn level inside a 390px phone timeline", () => {
    const layout = layoutTree(branching, 12, 390)
    assert.isAtMost(layout.width, 390)
    assert.isAtMost(layout.turnX(12) + layout.radius + 5, 390)
    assert.isAtLeast(layout.stepX, 22)
  })

  it("keeps the desktop spacing on a wide timeline", () => {
    const layout = layoutTree(branching, 12, 1400)
    assert.strictEqual(layout.turnX(0), 30)
    assert.isAtLeast(layout.stepX, 34)
  })
})

layer(TestServices, { timeout: "60 seconds", excludeTestServices: true })("CodeModal scene", (it) => {
  it.effect("shows the real puzzle loop and the search that forks it, highlighted, and copies the tab on screen", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CodeModalNoDeps, { open: true })
      s.expectMount(ObserveCodeOverflow({ tab: "loop" }))
        .expect(HtmlLocator.role("dialog"))
        .toExist()
        .expect(HtmlLocator.role("heading", { name: "How ForkScript runs this board" }))
        .toExist()
        .expect(HtmlLocator.role("tab", { name: "Puzzle Loop" }))
        .toHaveAttribute("aria-selected", "true")
        .expect(HtmlLocator.role("tab", { name: "Future Search" }))
        .toHaveAttribute("aria-selected", "false")
        .expect(cls("tk-fork"))
        .toHaveText("nextMove")
        .expect(cls("is-focal"))
        .toHaveText(/Game\.nextMove\(board\)/)
        // Line 1 defines the Game effect and its loop: no imports, no ceremony, and none of the runtime's internals.
        .expect(cls("code"))
        .toHaveText(/^1const Game = Fx\.define\("Game"\)2 3const Tile = \{/)
        .expect(cls("code"))
        .toHaveText(/Game\.nextMove\(board\)/)
        .expect(cls("code"))
        .toHaveText(/^(?![\s\S]*(abort|effscript|import|Fx\.perform|Fx\.handle\())/)
        .expect(cls("code-frame"))
        .toHaveAttribute("data-more-below", "true")
        .expect(cls("code-count"))
        .toHaveText("102 lines · scroll ↓")
        .expect(cls("code-note-full"))
        .toHaveText("Simplified, runnable example (rules + opening-board search)")
        .expect(cls("code-note-short"))
        .toHaveText("Simplified, runnable example")
        // Single clean dismiss button in the header.
        .expect(HtmlLocator.role("button", { name: "Close" }))
        .toHaveText("×")
        // The tabs are ui-kit's: a scene stands in for what they emit.
        .childEmit(Tabs, TabsEvents.Selected({ value: "search", activationDirection: "right" }))
        .expectMount(ObserveCodeOverflow({ tab: "search" }))
        .expect(HtmlLocator.role("tab", { name: "Future Search" }))
        .toHaveAttribute("aria-selected", "true")
        .expect(cls("code"))
        .toHaveText(/Fx\.handler\(Game,/)
        .expect(cls("code"))
        .toHaveText(/Fx\.use\(capture\)\.run\(playLevel, level\)/)
        .expect(cls("code"))
        .toHaveText(/turn\.game\.resume\(move\)/)
        // On a 1440×900 desktop screen, 30 lines fits whole (`data-more-below="false"` hides `· scroll ↓`).
        .expect(cls("code-frame"))
        .toHaveAttribute("data-more-below", "false")
        .expect(cls("code-count"))
        .toHaveText(/^30 lines/)
        .expect(cls("code"))
        .toHaveText(/^(?![\s\S]*(abort|Fx\.handle\())/)
        .click(HtmlLocator.role("button", { name: "Copy" }))
        .expectExact(CopyCode)
      yield* settle(s, CopyCode)
      s.expect(cls("code-copy"))
        .toHaveText("Copied ✓")
        // Inline `?` button explains the active code tab without leaving the dialog.
        .expect(cls("code-explain"))
        .toBeAbsent()
        .click(Locator.attr("data-explain-trigger", "code"))
        .expect(cls("code-explain"))
        .toHaveText(/FUTURE SEARCH[\s\S]*WHAT YOU'RE LOOKING AT[\s\S]*WHAT FORKSCRIPT IS DOING HERE[\s\S]*TRY THIS/)
        .click(HtmlLocator.role("button", { name: "Close code explanation" }))
        .expect(cls("code-explain"))
        .toBeAbsent()
        // Esc (or Close) reaches the parent as a request to close.
        .childEmit(Dialog, DialogEvents.RequestedClose({ reason: "escape-key" }))
        .emitted(CodeModalEvents.RequestedClose())
    }).pipe(Effect.scoped)
  )
})

describe("WebMcpBridge scene", () => {
  it.effect("relays what a browser agent asks for to the app as the bridge's event", () =>
    Effect.gen(function* bridgeRelaysRequests() {
      const s = yield* HtmlScene.make(WebMcpBridge, { view: opening })

      s.expectMount(ExposeForkgameTools({ view: opening }))
        .mounted(ExposeForkgameTools, AppMessage.RequestedUndo())
        .emitted(WebMcpBridgeEvents.Requested({ message: AppMessage.RequestedUndo() }))
        .mounted(ExposeForkgameTools, AppMessage.ToggledExplainTopic({ topic: "timeline" }))
        .emitted(WebMcpBridgeEvents.Requested({ message: AppMessage.ToggledExplainTopic({ topic: "timeline" }) }))
    })
  )
})
