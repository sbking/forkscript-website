// @vitest-environment happy-dom
/**
 * The whole app on `TestHost`, as a player uses it: real clicks and keys, Router history, the real inline VM behind
 * every Command. Then the session's message log replays purely (`Story.fromLog`), and the same play reaches the same
 * state whenever the render flush runs (`TestHost.layer({ flush })`).
 */
import { Router } from "@effect/ui"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator, Story, TestHost } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Exit, Layer } from "effect"

import { activeNode } from "#domain/Timeline"

import { App, type AppModel } from "../src/App.ts"
import { AppRoute } from "../src/routes.ts"
import { TestPlatform } from "./fixtures.ts"

const cls = (name: string) => Locator.className(name)

/** The browser entry's services at `url`, on a TestHost whose render flush runs as `flush` says. */
const pageAt = (url: string, flush: TestHost.Flush = "queued") =>
  Layer.mergeAll(Router.memory({ routes: AppRoute, url }), TestPlatform).pipe(
    Layer.provideMerge(TestHost.layer({ flush }))
  )

type AppPlay = Effect.Success<typeof start>

const start = HtmlPlay.make(App, Router.props(AppRoute))

/**
 * Retries an assertion until it holds, for up to 12 seconds: the VM answers on real `setImmediate` turns, which a
 * settle doesn't wait for, so the page catches up later. Each retry waits a real macrotask timer, so a Foresight search
 * spread over many VM slices gets the time it needs.
 */
const eventually = <E>(assertion: Effect.Effect<void, E>) =>
  Effect.gen(function* () {
    for (let attempt = 0; ; attempt++) {
      const exit = yield* Effect.exit(assertion)
      if (Exit.isSuccess(exit) || attempt >= 480) return yield* exit
      yield* Effect.promise(() => new Promise<void>((resolve) => setTimeout(resolve, 25)))
    }
  })

/**
 * Waits until the page holds a live session (the timeline stops being dimmed) and its quiet opening search has
 * answered (the root is marked as on a proven winning line), so a run's moves never race that search.
 */
const live = (play: AppPlay) =>
  Effect.gen(function* () {
    yield* eventually(play.expect(cls("timeline")).toHaveAttribute("class", "timeline"))
    yield* eventually(play.expect(Locator.and(cls("node"), cls("root"), cls("proven"))).toHaveCount(1))
  })

const turn = (play: AppPlay, n: number) => eventually(play.expect(cls("turn-now")).toHaveText(String(n)))

/** Presses a move key and waits for the VM's board. */
const move = (play: AppPlay, key: string, n: number) =>
  Effect.gen(function* () {
    yield* play.press(key)
    yield* turn(play, n)
  })

describe("App play", () => {
  it.live(
    "plays with keys and clicks, picks a timeline node, and comes back to the same level on Back/Forward",
    () =>
      Effect.gen(function* () {
        const play = yield* start
        yield* live(play)
        yield* move(play, "s", 1)
        yield* move(play, "ArrowRight", 2)
        // A click on a key button.
        yield* play.click(HtmlLocator.role("button", { name: /Undo/ }))
        yield* turn(play, 1)
        // Keyboard on the timeline: the root node is a tab stop, and Enter jumps there.
        yield* play.keydown(Locator.attr("data-id", "0"), "Enter")
        yield* turn(play, 0)

        // A level plate is a real navigation.
        yield* play.click(HtmlLocator.role("button", { name: /Crossfire/ }))
        yield* eventually(play.expect(cls("lvl-name")).toHaveText("Crossfire"))
        yield* live(play)
        yield* move(play, "s", 1)

        // Back restores the first level's page: the session is reopened, not the old node ids.
        const router = yield* Router.Router
        assert.strictEqual(yield* router.back, "navigated")
        yield* eventually(play.expect(cls("lvl-name")).toHaveText("First Step"))
        yield* live(play)
        yield* turn(play, 0)
        yield* play.expect(cls("timeline-stats")).toHaveText(/^1 turn/)
        yield* move(play, "s", 1)
        assert.strictEqual(yield* router.forward, "navigated")
        yield* eventually(play.expect(cls("lvl-name")).toHaveText("Crossfire"))
        yield* live(play)
        yield* turn(play, 0)
      }).pipe(Effect.scoped, Effect.provide(pageAt("/"))),
    120_000
  )

  it.live(
    "the 404 dims its timeline and ignores the play keys, and Back to level 01 opens the level on turn 0",
    () =>
      Effect.gen(function* () {
        const play = yield* start
        yield* eventually(play.expect(Locator.and(cls("node"), cls("root"), cls("proven"))).toHaveCount(1))
        yield* play.expect(cls("app")).toHaveAttribute("data-route", "NotFound")
        // The 404 shows no turn to pick: its timeline is dimmed and takes no picks.
        yield* play.expect(cls("timeline")).toHaveAttribute("class", "timeline dimmed")
        yield* play.expect(Locator.attr("data-id", "0")).toHaveAttribute("aria-disabled", "true")
        yield* play.expect(Locator.attr("data-id", "0")).toHaveAttribute("tabindex", "-1")
        for (const key of ["ArrowDown", " ", "f", "g", "h"]) {
          yield* play.press(key)
          yield* play.expectIgnored()
        }
        yield* play.press("S", { shift: true })
        yield* play.expectIgnored()
        yield* play.click(HtmlLocator.role("button", { name: /Back to level 01/ }))
        yield* eventually(play.expect(cls("lvl-name")).toHaveText("First Step"))
        yield* play.expect(cls("app")).toHaveAttribute("data-route", "Play")
        yield* turn(play, 0)
        yield* play.expect(cls("timeline-stats")).toHaveText(/^1 turn/)
        yield* eventually(
          play.expect(Locator.inside(cls("foresight"), cls("verdict"))).toHaveText("Winnable in 5 moves")
        )
      }).pipe(Effect.scoped, Effect.provide(pageAt("/nowhere"))),
    120_000
  )

  it.live(
    "saves in the dialog with clicks, and resumes the link it copied",
    () =>
      Effect.gen(function* () {
        const play = yield* start
        yield* live(play)
        yield* move(play, "s", 1)
        yield* play.click(HtmlLocator.role("button", { name: /^L\s*Links$/ }))
        yield* play.expect(HtmlLocator.role("dialog")).toExist()
        yield* play.click(HtmlLocator.role("button", { name: /Freeze this turn/ }))
        yield* eventually(play.expect(cls("seal-link")).toExist())
        // The board keys are off while the dialog is open.
        yield* play.press("s")
        yield* play.expectIgnored()
        // Garbage doesn't wake, and stays in the box to fix.
        yield* play.type(HtmlLocator.label("RESUME FROM A LINK"), "#save=nope")
        yield* play.click(HtmlLocator.role("button", { name: /^↵\s*Resume$/ }))
        yield* eventually(play.expect(HtmlLocator.role("status")).toHaveText(/^Save did not resume/))
        yield* play.expect(HtmlLocator.label("RESUME FROM A LINK")).toHaveValue("#save=nope")
        // Close the dialog, play on, then wake the sealed turn: back to turn 1 in a fresh session.
        yield* play.click(HtmlLocator.role("button", { name: /Esc\s*Close/ }))
        yield* move(play, "ArrowRight", 2)
        yield* play.click(HtmlLocator.role("button", { name: /^L\s*Links$/ }))
        // The link the dialog shows, as the Model holds it.
        const link = Story.fromLog(App, play.root.log()).model.seal?.href ?? ""
        assert.match(link, /#save=[A-Za-z0-9_-]+&level=first-step$/)
        yield* play.type(HtmlLocator.label("RESUME FROM A LINK"), link)
        yield* play.keydown(HtmlLocator.label("RESUME FROM A LINK"), "Enter")
        yield* turn(play, 1)
        yield* play.expect(HtmlLocator.role("dialog")).toBeAbsent()
      }).pipe(Effect.scoped, Effect.provide(pageAt("/"))),
    120_000
  )

  it.live(
    "resumes a save from the editor: the page goes back to play, on the resumed turn, with its toast",
    () =>
      Effect.gen(function* () {
        const play = yield* start
        yield* live(play)
        yield* move(play, "s", 1)
        yield* play.click(HtmlLocator.role("button", { name: /^L\s*Links$/ }))
        yield* play.click(HtmlLocator.role("button", { name: /Freeze this turn/ }))
        yield* eventually(play.expect(cls("seal-link")).toExist())
        const link = Story.fromLog(App, play.root.log()).model.seal?.href ?? ""
        assert.match(link, /#save=[A-Za-z0-9_-]+&level=first-step$/)
        yield* play.click(HtmlLocator.role("button", { name: /Esc\s*Close/ }))
        yield* move(play, "ArrowRight", 2)
        yield* play.press("e")
        yield* eventually(play.expect(cls("app")).toHaveAttribute("data-route", "Editor"))
        // The editor holds no live turn: its seal dialog wakes, but doesn't seal.
        yield* play.click(HtmlLocator.role("button", { name: /^L\s*Links$/ }))
        yield* play.expect(HtmlLocator.role("button", { name: /Freeze this turn/ })).toHaveAttribute("disabled", "")
        yield* play.type(HtmlLocator.label("RESUME FROM A LINK"), link)
        yield* play.click(HtmlLocator.role("button", { name: /^↵\s*Resume$/ }))
        yield* eventually(play.expect(cls("app")).toHaveAttribute("data-route", "Play"))
        yield* turn(play, 1)
        yield* play.expect(HtmlLocator.role("status")).toHaveText(/^Resumed turn 1 from a [\d.]+ KB saved snapshot$/)
        yield* play.expect(HtmlLocator.role("dialog")).toBeAbsent()
      }).pipe(Effect.scoped, Effect.provide(pageAt("/"))),
    120_000
  )

  it.live(
    "edits a level in the editor with real clicks and plays it",
    () =>
      Effect.gen(function* () {
        const play = yield* start
        yield* live(play)
        yield* play.press("e")
        yield* eventually(play.expect(cls("app")).toHaveAttribute("data-route", "Editor"))
        // The palette is a real ToggleGroup in a Toolbar: a click presses one tool.
        yield* play.click(HtmlLocator.role("button", { name: "Floor" }))
        yield* play.expect(HtmlLocator.role("button", { name: "Floor" })).toHaveAttribute("aria-pressed", "true")
        yield* play.expect(HtmlLocator.role("button", { name: "Wall" })).toHaveAttribute("aria-pressed", "false")
        // Pressing it again keeps it in hand.
        yield* play.click(HtmlLocator.role("button", { name: "Floor" }))
        yield* play.expect(HtmlLocator.role("button", { name: "Floor" })).toHaveAttribute("aria-pressed", "true")
        yield* play.click(HtmlLocator.role("button", { name: "More turns" }))
        yield* play.expect(cls("steppers")).toHaveText(/Turns\s*−\s*13\s*\+/)
        // Leaving the editor and coming back keeps the draft.
        yield* play.press("Escape")
        yield* eventually(play.expect(cls("app")).toHaveAttribute("data-route", "Play"))
        yield* play.press("e")
        yield* eventually(play.expect(cls("steppers")).toHaveText(/Turns\s*−\s*13\s*\+/))
        yield* play.click(HtmlLocator.role("button", { name: /Play it/ }))
        yield* eventually(play.expect(cls("lvl-name")).toHaveText("Custom"))
        yield* live(play)
        yield* play.expect(cls("turn-max")).toHaveText("/ 13")
      }).pipe(Effect.scoped, Effect.provide(pageAt("/"))),
    120_000
  )

  it.live(
    "toggles ? Explain across all five panes, opens/closes inline popovers, and resets solved state cleanly on level switch",
    () =>
      Effect.gen(function* () {
        const play = yield* start
        yield* live(play)

        // Global `? Explain` starts OFF, turns ON illuminating all five regions (including timeline), and exits on Esc.
        yield* play.expect(Locator.attr("id", "explain-toggle")).toHaveAttribute("aria-pressed", "false")
        yield* play.expect(cls("xray-card")).toHaveCount(0)
        yield* play.click(Locator.attr("id", "explain-toggle"))
        yield* play.expect(Locator.attr("id", "explain-toggle")).toHaveAttribute("aria-pressed", "true")
        yield* play.expect(Locator.attr("id", "explain-guide")).toExist()
        yield* play.expect(cls("xray-card")).toHaveCount(5)
        yield* play.click(Locator.attr("data-explain-trigger", "timeline"))
        yield* play.expect(Locator.attr("id", "explain-popover")).toHaveAttribute("data-explain-topic", "timeline")
        yield* play.click(Locator.attr("id", "explain-backdrop"))
        yield* play.expect(Locator.attr("id", "explain-popover")).toBeAbsent()
        yield* play.press("Escape")
        yield* play.expect(Locator.attr("id", "explain-guide")).toBeAbsent()

        // Turn on Ghost Swarm & Show Path, solve Level 01 (First Step) using Step Hint (H), then switch to Bridge Burn.
        yield* play.press("g")
        yield* play.press("f")
        yield* play.expect(HtmlLocator.role("button", { name: /Hide Swarm/ })).toHaveAttribute("aria-pressed", "true")
        yield* play.expect(HtmlLocator.role("button", { name: /Hide Path/ })).toHaveAttribute("aria-pressed", "true")
        for (let step = 1; step <= 5; step++) {
          yield* play.press("h")
          yield* turn(play, step)
        }
        yield* play.expect(cls("banner")).toHaveAttribute("data-state", "win")

        // Switch to Level 02 (Bridge Burn): every solved/overlay state must reset cleanly to Turn 0.
        yield* play.click(HtmlLocator.role("button", { name: /Bridge Burn/ }))
        yield* eventually(play.expect(cls("lvl-name")).toHaveText("Bridge Burn"))
        yield* live(play)
        yield* turn(play, 0)
        yield* play.expect(cls("banner")).toHaveAttribute("hidden", "")
        yield* play.expect(cls("timeline-stats")).toHaveText(/^1 turn/)
        yield* play.expect(HtmlLocator.role("button", { name: /Ghost Swarm/ })).toHaveAttribute("aria-pressed", "false")
        yield* play.expect(HtmlLocator.role("button", { name: /Show Path/ })).toHaveAttribute("aria-pressed", "false")
        yield* play.expect(Locator.inside(cls("tape"), Locator.tag("i"))).toHaveCount(0)
        yield* eventually(
          play.expect(Locator.inside(cls("foresight"), cls("verdict"))).toHaveText("Winnable in 9 moves")
        )
      }).pipe(Effect.scoped, Effect.provide(pageAt("/"))),
    120_000
  )
})

/** One scripted play: three moves, an undo, and a timeline pick. Returns the replayed state and the page's text. */
const scriptedPlay = Effect.gen(function* () {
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

/** What two runs of the same play must agree on: everything but the VM's session id. */
const comparable = (model: AppModel) => ({
  level: model.level.id,
  turn: model.timeline === null ? null : activeNode(model.timeline).turn,
  nodes: model.timeline?.nodes.map((node) => [node.id, node.parentId, node.move, node.turn, node.board]),
  redo: model.redo,
  queued: model.queued,
  busy: model.busy,
})

describe("App replay and schedules", () => {
  it.live(
    "the logged session replays purely, without a divergence",
    () =>
      Effect.gen(function* () {
        const { replay } = yield* scriptedPlay
        assert.isUndefined(replay.divergence, JSON.stringify(replay.divergence?.message))
        assert.isAbove(replay.replayed, 5)
        assert.strictEqual(activeNode(replay.model.timeline!).turn, 1)
      }).pipe(Effect.scoped, Effect.provide(pageAt("/"))),
    120_000
  )

  it.live(
    "reaches the same state whenever the render flush runs",
    () =>
      Effect.gen(function* () {
        const runs = yield* Effect.forEach(
          ["queued", "first", "last", { seed: 7 }, { seed: 1_234 }] as const,
          (flush) => scriptedPlay.pipe(Effect.scoped, Effect.provide(pageAt("/", flush)))
        )
        const [baseline, ...others] = runs.map(({ replay, text }) => ({ state: comparable(replay.model), text }))
        for (const other of others) {
          assert.deepStrictEqual(other.state, baseline!.state)
          assert.strictEqual(other.text, baseline!.text)
        }
      }),
    240_000
  )
})
