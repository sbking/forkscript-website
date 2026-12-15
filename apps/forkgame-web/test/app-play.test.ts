import { Command, Router } from "@effect/ui"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator, Story, TestHost } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer, Predicate } from "effect"

import { activeNode } from "#domain/timeline"

import { PlaySound, WaitBeforeDismissal } from "../src/app-commands.ts"
import type { AppModel } from "../src/app-state.ts"
import { App } from "../src/app.ts"
import { AppRoutes } from "../src/routes.ts"
import { TestPlatform } from "./fixtures.ts"
import { required } from "./required.ts"

const cls = (name: string) => Locator.className(name)

const pageAt = (url: string, flush: TestHost.Flush = "queued") =>
  Layer.mergeAll(Router.memory({ routes: AppRoutes, url }), TestPlatform).pipe(
    Layer.provideMerge(TestHost.layer({ flush }))
  )

type AppPlay = Effect.Success<typeof start>

const start = HtmlPlay.make(App, Router.props(AppRoutes))

const backgroundCommands = new Set([Command.nameOf(PlaySound), Command.nameOf(WaitBeforeDismissal)])

const afterCommands = <E>(play: AppPlay, assertion: Effect.Effect<void, E>) =>
  Effect.gen(function* awaitCommands() {
    yield* TestHost.settle

    while (
      play.root.pending().some((item) => !Predicate.isTagged(item, "Command") || !backgroundCommands.has(item.name))
    ) {
      yield* Effect.yieldNow
      yield* TestHost.settle
    }

    yield* assertion
  })

const live = (play: AppPlay) =>
  Effect.gen(function* verifyLive() {
    yield* afterCommands(play, play.expect(cls("timeline")).toHaveAttribute("class", "timeline"))
    yield* afterCommands(play, play.expect(Locator.and(cls("node"), cls("root"), cls("proven"))).toHaveCount(1))
  })

const turn = (play: AppPlay, n: number) => afterCommands(play, play.expect(cls("turn-now")).toHaveText(String(n)))

const move = (play: AppPlay, key: string, n: number) =>
  Effect.gen(function* verifyMove() {
    yield* play.press(key)
    yield* turn(play, n)
  })

describe("App play", () => {
  it.live("plays with keys and clicks, picks a timeline node, and comes back to the same level on Back/Forward", () =>
    Effect.gen(function* verifyPlaysWithKeysAndClicksPicksATimelineNodeAndC() {
      const play = yield* start
      yield* live(play)
      yield* move(play, "s", 1)
      yield* move(play, "ArrowRight", 2)

      yield* play.click(HtmlLocator.role("button", { name: /Undo/u }))
      yield* turn(play, 1)

      yield* play.keydown(Locator.attr("data-id", "0"), "Enter")
      yield* turn(play, 0)

      yield* play.click(HtmlLocator.role("button", { name: /Crossfire/u }))
      yield* afterCommands(play, play.expect(cls("lvl-name")).toHaveText("Crossfire"))
      yield* live(play)
      yield* move(play, "s", 1)

      const router = yield* Router.Router
      assert.strictEqual(yield* router.back, "navigated")
      yield* afterCommands(play, play.expect(cls("lvl-name")).toHaveText("First Step"))
      yield* live(play)
      yield* turn(play, 0)
      yield* play.expect(cls("timeline-stats")).toHaveText(/^1 turn/u)
      yield* move(play, "s", 1)
      assert.strictEqual(yield* router.forward, "navigated")
      yield* afterCommands(play, play.expect(cls("lvl-name")).toHaveText("Crossfire"))
      yield* live(play)
      yield* turn(play, 0)
    }).pipe(Effect.scoped, Effect.provide(pageAt("/")))
  )

  it.live("the 404 dims its timeline and ignores the play keys, and Back to level 01 opens the level on turn 0", () =>
    Effect.gen(function* verifyThe404DimsItsTimelineAndIgnoresThePlayKeysAn() {
      const play = yield* start
      yield* afterCommands(play, play.expect(Locator.and(cls("node"), cls("root"), cls("proven"))).toHaveCount(1))
      yield* play.expect(cls("app")).toHaveAttribute("data-route", "NotFound")

      yield* play.expect(cls("timeline")).toHaveAttribute("class", "timeline dimmed")
      yield* play.expect(Locator.attr("data-id", "0")).toHaveAttribute("aria-disabled", "true")
      yield* play.expect(Locator.attr("data-id", "0")).toHaveAttribute("tabindex", "-1")

      for (const key of ["ArrowDown", " ", "f", "g", "h"]) {
        yield* play.press(key)
        yield* play.expectIgnored()
      }

      yield* play.press("S", { shift: true })
      yield* play.expectIgnored()
      yield* play.click(HtmlLocator.role("button", { name: /Back to level 01/u }))
      yield* afterCommands(play, play.expect(cls("lvl-name")).toHaveText("First Step"))
      yield* play.expect(cls("app")).toHaveAttribute("data-route", "Play")
      yield* turn(play, 0)
      yield* play.expect(cls("timeline-stats")).toHaveText(/^1 turn/u)
      yield* afterCommands(
        play,
        play.expect(Locator.inside(cls("foresight"), cls("verdict"))).toHaveText("Solvable in 5 moves")
      )
    }).pipe(Effect.scoped, Effect.provide(pageAt("/nowhere")))
  )

  it.live("saves in the dialog with clicks, and resumes the link it copied", () =>
    Effect.gen(function* verifySavesInTheDialogWithClicksAndResumesTheLinkI() {
      const play = yield* start
      yield* live(play)
      yield* move(play, "s", 1)
      yield* play.click(HtmlLocator.role("button", { name: /^L\s*Seal$/u }))
      yield* play.expect(HtmlLocator.role("dialog")).toExist()
      yield* play.click(HtmlLocator.role("button", { name: /Seal this turn/u }))
      yield* afterCommands(play, play.expect(cls("seal-link")).toExist())

      yield* play.press("s")
      yield* play.expectIgnored()

      yield* play.type(HtmlLocator.label("WAKE TURN"), "#save=nope")
      yield* play.click(HtmlLocator.role("button", { name: /^↵\s*Wake turn$/u }))
      yield* afterCommands(play, play.expect(HtmlLocator.role("status")).toHaveText(/^Save did not resume/u))
      yield* play.expect(HtmlLocator.label("WAKE TURN")).toHaveValue("#save=nope")

      yield* play.click(HtmlLocator.role("button", { name: /Esc\s*Close/u }))
      yield* move(play, "ArrowRight", 2)
      yield* play.click(HtmlLocator.role("button", { name: /^L\s*Seal$/u }))

      const link = Story.fromLog(App, play.root.log()).model.seal?.href ?? ""
      assert.match(link, /#save=[A-Za-z0-9_-]+&level=first-step$/u)
      yield* play.type(HtmlLocator.label("WAKE TURN"), link)
      yield* play.keydown(HtmlLocator.label("WAKE TURN"), "Enter")
      yield* turn(play, 1)
      yield* play.expect(HtmlLocator.role("dialog")).toBeAbsent()
    }).pipe(Effect.scoped, Effect.provide(pageAt("/")))
  )

  it.live("resumes a save from the editor: the page goes back to play, on the resumed turn, with its toast", () =>
    Effect.gen(function* verifyResumesASaveFromTheEditorThePageGoesBackToPl() {
      const play = yield* start
      yield* live(play)
      yield* move(play, "s", 1)
      yield* play.click(HtmlLocator.role("button", { name: /^L\s*Seal$/u }))
      yield* play.click(HtmlLocator.role("button", { name: /Seal this turn/u }))
      yield* afterCommands(play, play.expect(cls("seal-link")).toExist())
      const link = Story.fromLog(App, play.root.log()).model.seal?.href ?? ""
      assert.match(link, /#save=[A-Za-z0-9_-]+&level=first-step$/u)
      yield* play.click(HtmlLocator.role("button", { name: /Esc\s*Close/u }))
      yield* move(play, "ArrowRight", 2)
      yield* play.press("e")
      yield* afterCommands(play, play.expect(cls("app")).toHaveAttribute("data-route", "Editor"))

      yield* play.click(HtmlLocator.role("button", { name: /^L\s*Seal$/u }))
      yield* play.expect(HtmlLocator.role("button", { name: /Seal this turn/u })).toHaveAttribute("disabled", "")
      yield* play.type(HtmlLocator.label("WAKE TURN"), link)
      yield* play.click(HtmlLocator.role("button", { name: /^↵\s*Wake turn$/u }))
      yield* afterCommands(play, play.expect(cls("app")).toHaveAttribute("data-route", "Play"))
      yield* turn(play, 1)
      yield* play.expect(HtmlLocator.role("status")).toHaveText(/^Resumed turn 1 from a [\d.]+ KB saved snapshot$/u)
      yield* play.expect(HtmlLocator.role("dialog")).toBeAbsent()
    }).pipe(Effect.scoped, Effect.provide(pageAt("/")))
  )

  it.live("edits a level in the editor with real clicks and plays it", () =>
    Effect.gen(function* verifyEditsALevelInTheEditorWithRealClicksAndPlays() {
      const play = yield* start
      yield* live(play)
      yield* play.press("e")
      yield* afterCommands(play, play.expect(cls("app")).toHaveAttribute("data-route", "Editor"))

      yield* play.click(HtmlLocator.role("button", { name: "Floor" }))
      yield* play.expect(HtmlLocator.role("button", { name: "Floor" })).toHaveAttribute("aria-pressed", "true")
      yield* play.expect(HtmlLocator.role("button", { name: "Wall" })).toHaveAttribute("aria-pressed", "false")

      yield* play.click(HtmlLocator.role("button", { name: "Floor" }))
      yield* play.expect(HtmlLocator.role("button", { name: "Floor" })).toHaveAttribute("aria-pressed", "true")
      yield* play.click(HtmlLocator.role("button", { name: "More turns" }))
      yield* play.expect(cls("steppers")).toHaveText(/Turns\s*−\s*13\s*\+/u)

      yield* play.press("Escape")
      yield* afterCommands(play, play.expect(cls("app")).toHaveAttribute("data-route", "Play"))
      yield* play.press("e")
      yield* afterCommands(play, play.expect(cls("steppers")).toHaveText(/Turns\s*−\s*13\s*\+/u))
      yield* play.click(HtmlLocator.role("button", { name: /Play it/u }))
      yield* afterCommands(play, play.expect(cls("lvl-name")).toHaveText("Custom"))
      yield* live(play)
      yield* play.expect(cls("turn-max")).toHaveText("/ 13")
    }).pipe(Effect.scoped, Effect.provide(pageAt("/")))
  )

  it.live("opens the single Guide, switches to code and resets the solved state on level change", () =>
    Effect.gen(function* navigateGuide() {
      const play = yield* start
      yield* live(play)
      yield* play.expect(cls("guide-tool")).toHaveCount(1)
      yield* play.click(cls("guide-tool"))
      yield* play.expect(cls("guide-popup")).toExist()
      yield* play.click(HtmlLocator.role("button", { name: "Inspect Code (I)" }))
      yield* play.expect(cls("guide-popup")).toBeAbsent()
      yield* play.expect(cls("code-popup")).toExist()
      yield* play.click(HtmlLocator.role("button", { name: "Close" }))
      yield* play.expect(cls("code-popup")).toBeAbsent()

      yield* play.press("g")
      yield* play.press("f")
      yield* play.expect(HtmlLocator.role("button", { name: /Hide Ghosts/u })).toHaveAttribute("aria-pressed", "true")
      yield* play.expect(HtmlLocator.role("button", { name: /Hide Path/u })).toHaveAttribute("aria-pressed", "true")

      for (let step = 1; step <= 5; step += 1) {
        yield* play.press("h")
        yield* turn(play, step)
      }

      yield* play.expect(cls("banner")).toHaveAttribute("data-state", "win")

      yield* play.click(HtmlLocator.role("button", { name: /Bridge Burn/u }))
      yield* afterCommands(play, play.expect(cls("lvl-name")).toHaveText("Bridge Burn"))
      yield* live(play)
      yield* turn(play, 0)
      yield* play.expect(cls("banner")).toHaveAttribute("hidden", "")
      yield* play.expect(cls("timeline-stats")).toHaveText(/^1 turn/u)
      yield* play.expect(HtmlLocator.role("button", { name: /Ghost Trails/u })).toHaveAttribute("aria-pressed", "false")
      yield* play.expect(HtmlLocator.role("button", { name: /Show Path/u })).toHaveAttribute("aria-pressed", "false")
      yield* play.expect(Locator.inside(cls("tape"), Locator.tag("i"))).toHaveCount(0)
      yield* afterCommands(
        play,
        play.expect(Locator.inside(cls("foresight"), cls("verdict"))).toHaveText("Solvable in 9 moves")
      )
    }).pipe(Effect.scoped, Effect.provide(pageAt("/")))
  )
})

const scriptedPlay = Effect.gen(function* verifyScriptedPlay() {
  const play = yield* start
  yield* live(play)
  yield* move(play, "s", 1)
  yield* move(play, "d", 2)
  yield* move(play, "d", 3)
  yield* play.press("z")
  yield* turn(play, 2)
  yield* play.keydown(Locator.attr("data-id", "1"), " ")
  yield* turn(play, 1)
  const replay = Story.fromLog(App, play.root.log())

  return { replay, text: play.root.text() }
})

const comparable = (model: AppModel) => ({
  level: model.level.id,
  turn: model.timeline === null ? null : activeNode(model.timeline).turn,
  nodes: model.timeline?.nodes.map((node) => [node.id, node.parentId, node.move, node.turn, node.board]),
  redo: model.redo,
  queued: model.queued,
  busy: model.busy,
})

describe("App replay and schedules", () => {
  it.live("the logged session replays purely, without a divergence", () =>
    Effect.gen(function* verifyTheLoggedSessionReplaysPurelyWithoutADiverge() {
      const { replay } = yield* scriptedPlay
      assert.isUndefined(replay.divergence, JSON.stringify(replay.divergence?.message))
      assert.isAbove(replay.replayed, 5)
      assert.strictEqual(activeNode(required(replay.model.timeline)).turn, 1)
    }).pipe(Effect.scoped, Effect.provide(pageAt("/")))
  )

  it.live("reaches the same state whenever the render flush runs", () =>
    Effect.gen(function* verifyReachesTheSameStateWheneverTheRenderFlushRun() {
      const runs = yield* Effect.forEach(
        ["queued", "first", "last", { seed: 7 }, { seed: 1234 }] as const,
        (flush) => scriptedPlay.pipe(Effect.scoped, Effect.provide(pageAt("/", flush))),
        { concurrency: 1 }
      )

      const [baseline, ...others] = runs.map(({ replay, text }) => ({ state: comparable(replay.model), text }))

      for (const other of others) {
        assert.deepStrictEqual(other.state, required(baseline).state)
        assert.strictEqual(other.text, required(baseline).text)
      }
    })
  )
})
