// @vitest-environment happy-dom
/**
 * The studio's logic as stories: messages in, Model, Commands and events out. The App root keeps the route and what
 * outlives a seed; each sheet workspace solves, replays and navigates. Each pending `RunSolve` is answered with its
 * real work against the inline ForkScript VM (`settle`), so every plate, backtrack and proof here is real. The last
 * block records a real session on `TestHost` and replays its message logs purely (`Story.fromLog`).
 */
import { Command, Router, Subscription } from "@effect/ui"
import { HtmlPlay } from "@effect/ui/html/testing"
import { Locator, Story, TestHost } from "@effect/ui/testing"
import { assert, describe, it, layer } from "@effect/vitest"
import { Effect, Layer, Schedule, Schema } from "effect"

import { backtrackLog, lastStep } from "#domain/Replay"
import { defaultConstraints, defaultSeed, type SheetId } from "#domain/Sheet"

import { App, AppModel, AppNoDeps, constraintsOf, draftOf } from "../src/App.ts"
import { AppMessage } from "../src/AppMessage.ts"
import { AppRoute, studioRoute } from "../src/routes.ts"
import { generatorCode } from "../src/services/SolverEngine.ts"
import { SheetWorkspaceMessage } from "../src/sheet-workspace-message.ts"
import {
  defaultViewPrefs,
  DrawSeed,
  RunSolve,
  SheetWorkspaceEvents,
  SheetWorkspaceModel,
  SheetWorkspaceNoDeps,
  type SheetWorkspaceProps,
} from "../src/SheetWorkspace.ts"
import { initialReport, routeAt, settle, TestServices, workspaceProps } from "./fixtures.ts"

type WorkspaceStory = Effect.Success<ReturnType<typeof Story.make<typeof SheetWorkspaceNoDeps>>>
/** Any story's pending Commands, as far as their names and args. */
interface AnyStory {
  readonly pending: ReadonlyArray<{ readonly command: { readonly name: string; readonly args: unknown } }>
}

/** A workspace at `sheet` and `seed`, showing the plate the server solved for it. */
const open = (sheet: SheetId = "dungeon", seed = defaultSeed, overrides: Partial<SheetWorkspaceProps> = {}) =>
  Effect.gen(function* () {
    const s = yield* Story.make(SheetWorkspaceNoDeps, workspaceProps(sheet, seed, overrides))
    s.loaded("initial", yield* initialReport(sheet, seed)).expectNone()
    return s
  })

/** The Model now. A function, so an assertion about an earlier Model doesn't narrow a later read. */
const model = (s: WorkspaceStory): SheetWorkspaceModel => s.model

/** The routes the pending navigations of `definition` go to, oldest first. */
const pendingRoutes = (s: AnyStory, definition: Command.Definition.Any): ReadonlyArray<unknown> =>
  s.pending
    .filter((pending) => pending.command.name === Command.nameOf(definition))
    .map((pending) => {
      const args: unknown = pending.command.args
      return typeof args === "object" && args !== null && "route" in args ? args.route : args
    })

/** The args of the newest pending `RunSolve`. */
const pendingSolve = (s: WorkspaceStory) => {
  const runs = s.pending.filter((pending) => pending.command.name === Command.nameOf(RunSolve))
  const args: unknown = runs.at(-1)?.command.args
  assert.isDefined(args, "a RunSolve is pending")
  return args as {
    readonly request: number
    readonly solve: { readonly constraints: Record<string, boolean>; readonly code: string | null }
  }
}

/** What an unchanged dungeon workspace tells the App as it navigates away. */
const leftDungeon = SheetWorkspaceEvents.Left({ constraints: defaultConstraints("dungeon"), view: defaultViewPrefs })

const isModel = Schema.is(AppModel)
const isWorkspaceModel = Schema.is(SheetWorkspaceModel)

layer(TestServices, { timeout: "120 seconds", excludeTestServices: true })("App story", (it) => {
  describe("the root", () => {
    it.effect("keeps each sheet's switches, drafts and runs from its workspace's events, per sheet", () =>
      Effect.gen(function* () {
        const s = yield* Story.make(AppNoDeps, { route: routeAt("/") })
        s.send(AppMessage.ToggledConstraintWorkspace({ key: "sealCorridors", checked: true })).expectNone()
        assert.isTrue(constraintsOf(s.model, "dungeon")["sealCorridors"])
        s.send(AppMessage.EditedCodeWorkspace({ source: "// draft" })).send(
          AppMessage.RanCodeWorkspace({ source: "// draft" })
        )
        assert.strictEqual(draftOf(s.model, "dungeon"), "// draft")
        assert.strictEqual(s.model.ran["dungeon"], "// draft")
        // Another sheet starts from its own defaults.
        s.send(AppMessage.ChangedRoute({ route: studioRoute({ sheet: "pcb", seed: 7, tab: "spec" }) })).expectNone()
        assert.isFalse(constraintsOf(s.model, "pcb")["zeroViaCrossover"])
        assert.strictEqual(draftOf(s.model, "pcb"), generatorCode("pcb"))
        s.send(AppMessage.ToggledConstraintWorkspace({ key: "maxOneVia", checked: false }))
        assert.isFalse(constraintsOf(s.model, "pcb")["maxOneVia"])
        assert.isTrue(constraintsOf(s.model, "dungeon")["sealCorridors"], "the dungeon's switch outlives the visit")
        // Back on the dungeon, a reset drops its draft and its run.
        s.send(AppMessage.ChangedRoute({ route: studioRoute({ sheet: "dungeon", seed: 7, tab: "spec" }) })).send(
          AppMessage.ResetCodeWorkspace()
        )
        assert.isUndefined(s.model.drafts["dungeon"])
        assert.isUndefined(s.model.ran["dungeon"])
        s.send(AppMessage.AdjustedViewWorkspace({ view: { heatmap: false, ghosts: true, speed: "2x" } }))
        assert.deepStrictEqual(s.model.view, { heatmap: false, ghosts: true, speed: "2x" })
        // A workspace leaving hands over the switches it shows: they replace the dungeon's, and only the dungeon's.
        const shown = { ...constraintsOf(s.model, "dungeon"), sealCorridors: false, minPath: false }
        s.send(AppMessage.LeftWorkspace({ constraints: shown, view: { heatmap: true, ghosts: false, speed: "1x" } }))
        assert.deepStrictEqual(constraintsOf(s.model, "dungeon"), shown)
        assert.isFalse(constraintsOf(s.model, "pcb")["maxOneVia"], "another sheet's switches stay")
        assert.deepStrictEqual(s.model.view, { heatmap: true, ghosts: false, speed: "1x" })
      })
    )

    it.effect("goes home from a 404, or back to all ten demos", () =>
      Effect.gen(function* () {
        const s = yield* Story.make(AppNoDeps, { route: routeAt("/nowhere") })
        assert.strictEqual(s.model.route._tag, "NotFound")
        s.send(AppMessage.ClickedHome()).expectExact(Router.Push)
        assert.deepStrictEqual(pendingRoutes(s, Router.Push), [
          studioRoute({ sheet: "dungeon", seed: defaultSeed, tab: "spec" }),
        ])
        s.resolve(Router.Push, "navigated")
        s.send(AppMessage.ClickedDemosLink()).expectExact(Router.Load.make({ href: "/" }))
        s.resolve(Router.Load, "navigated")
      })
    )
  })

  describe("opening a workspace", () => {
    it.effect("opens on the server's plate: no solve runs, and the query's report is what shows", () =>
      Effect.gen(function* () {
        const s = yield* open()
        assert.isNull(model(s).report)
        assert.isFalse(model(s).solving)
        assert.isNull(model(s).pendingSeed)
        assert.deepStrictEqual(
          s.queryInfo.map((query) => query.query),
          ["forkgen/InitialSolve"]
        )
      })
    )

    it.effect("starts from the view switches the App kept", () =>
      Effect.gen(function* () {
        const s = yield* open("wfc", 12, { initialView: { heatmap: false, ghosts: false, speed: "2x" } })
        assert.isFalse(model(s).heatmap)
        assert.isFalse(model(s).ghosts)
        assert.strictEqual(model(s).speed, "2x")
      })
    )
  })

  describe("the seed dial and the sheet tabs", () => {
    it.effect("steps the seed through the URL, and a second click before the route lands steps on from the first", () =>
      Effect.gen(function* () {
        const s = yield* open()
        s.send(SheetWorkspaceMessage.ClickedNextSeed()).expectExact(Router.Push).emitted(leftDungeon)
        assert.strictEqual(model(s).pendingSeed, defaultSeed + 1)
        assert.deepStrictEqual(pendingRoutes(s, Router.Push), [
          studioRoute({ sheet: "dungeon", seed: defaultSeed + 1, tab: "spec" }),
        ])
        // The push lands; the new route hasn't reached this workspace yet when the second click comes.
        s.resolve(Router.Push, "navigated")
        s.send(SheetWorkspaceMessage.ClickedNextSeed()).expectExact(Router.Push).emitted(leftDungeon)
        assert.strictEqual(model(s).pendingSeed, defaultSeed + 2)
        assert.deepStrictEqual(pendingRoutes(s, Router.Push), [
          studioRoute({ sheet: "dungeon", seed: defaultSeed + 2, tab: "spec" }),
        ])
        s.resolve(Router.Push, "navigated")
        s.send(SheetWorkspaceMessage.ClickedPreviousSeed()).expectExact(Router.Push).emitted(leftDungeon)
        assert.strictEqual(model(s).pendingSeed, defaultSeed + 1)
        s.resolve(Router.Push, "navigated")
        // Typing a seed navigates too; one off the dial, or the one already asked for, doesn't.
        s.send(SheetWorkspaceMessage.ChangedSeedInput({ value: "0" })).expectNone()
        s.send(SheetWorkspaceMessage.ChangedSeedInput({ value: String(defaultSeed + 1) })).expectNone()
        s.send(SheetWorkspaceMessage.ChangedSeedInput({ value: "777" }))
          .expectExact(Router.Push)
          .emitted(leftDungeon)
        assert.deepStrictEqual(pendingRoutes(s, Router.Push), [
          studioRoute({ sheet: "dungeon", seed: 777, tab: "spec" }),
        ])
        s.resolve(Router.Push, "navigated")
        // The field keeps what's typed through any render until Enter or blur commits it: a seed goes there, anything
        // else puts the dial's seed back.
        s.send(SheetWorkspaceMessage.TypedSeed({ value: "12" })).expectNone()
        assert.strictEqual(model(s).seedDraft, "12")
        s.send(SheetWorkspaceMessage.CommittedSeedInput()).expectExact(Router.Push).emitted(leftDungeon)
        assert.deepStrictEqual(pendingRoutes(s, Router.Push), [
          studioRoute({ sheet: "dungeon", seed: 12, tab: "spec" }),
        ])
        s.resolve(Router.Push, "navigated")
        s.send(SheetWorkspaceMessage.TypedSeed({ value: "" })).expectNone()
        s.send(SheetWorkspaceMessage.CommittedSeedInput()).expectNone()
        assert.strictEqual(model(s).seedDraft, "12")
        s.send(SheetWorkspaceMessage.ClickedNextSeed()).expectExact(Router.Push).emitted(leftDungeon)
        assert.strictEqual(model(s).seedDraft, "13")
        s.resolve(Router.Push, "navigated")
      })
    )

    it.effect("New Seed draws a random seed away from the dial's, then navigates to it", () =>
      Effect.gen(function* () {
        const s = yield* open()
        s.send(SheetWorkspaceMessage.ClickedRandomSeed()).expectExact(DrawSeed)
        assert.deepStrictEqual(
          pendingRoutes(s, DrawSeed),
          [{ current: defaultSeed }],
          "the draw knows the seed to avoid"
        )
        s.resolve(DrawSeed, SheetWorkspaceMessage.CompletedDrawSeed({ seed: 4321 }))
          .expectExact(Router.Push)
          .emitted(leftDungeon)
        assert.deepStrictEqual(pendingRoutes(s, Router.Push), [
          studioRoute({ sheet: "dungeon", seed: 4321, tab: "spec" }),
        ])
        s.resolve(Router.Push, "navigated")
      })
    )

    it.effect("All 10 Demos loads the site's root as a document, not as a route of this app", () =>
      Effect.gen(function* () {
        const s = yield* open()
        s.send(SheetWorkspaceMessage.ClickedDemosLink()).expectExact(Router.Load.make({ href: "/" }))
        s.resolve(Router.Load, "navigated")
      })
    )

    it.effect("a seed back to the workspace's own is no navigation, and the dial stops being ahead", () =>
      Effect.gen(function* () {
        const s = yield* open()
        s.send(SheetWorkspaceMessage.ClickedNextSeed()).expectExact(Router.Push).emitted(leftDungeon)
        assert.strictEqual(model(s).pendingSeed, defaultSeed + 1)
        s.resolve(Router.Push, "navigated")
        s.send(SheetWorkspaceMessage.ClickedPreviousSeed()).expectNone()
        assert.isNull(model(s).pendingSeed, "never stuck on SOLVING")
        s.send(SheetWorkspaceMessage.CompletedDrawSeed({ seed: defaultSeed })).expectNone()
        assert.isNull(model(s).pendingSeed)
      })
    )

    it.effect("switches sheets through the URL, keeping the seed; the inspector tab replaces the URL", () =>
      Effect.gen(function* () {
        const s = yield* open()
        s.send(SheetWorkspaceMessage.SelectedSheetTabs({ value: "dungeon" })).expectNone()
        s.send(SheetWorkspaceMessage.SelectedSheetTabs({ value: "nonsense" })).expectNone()
        s.send(SheetWorkspaceMessage.SelectedSheetTabs({ value: "pcb" }))
          .expectExact(Router.Push)
          .emitted(leftDungeon)
        assert.deepStrictEqual(pendingRoutes(s, Router.Push), [
          studioRoute({ sheet: "pcb", seed: defaultSeed, tab: "spec" }),
        ])
        s.resolve(Router.Push, "navigated")
        s.send(SheetWorkspaceMessage.SelectedInspectorTabs({ value: "code" })).expectExact(Router.Replace)
        assert.deepStrictEqual(pendingRoutes(s, Router.Replace), [
          studioRoute({ sheet: "dungeon", seed: defaultSeed, tab: "code" }),
        ])
        s.resolve(Router.Replace, "navigated")
      })
    )
  })

  describe("solving and the replay", () => {
    it.effect("Watch Replay plays the search from its first step at the end, tick by tick", () =>
      Effect.gen(function* () {
        const s = yield* open()
        assert.isNull(model(s).step, "the plate opens on its final step")
        s.send(SheetWorkspaceMessage.ClickedTogglePlay()).expectNone()
        assert.strictEqual(model(s).step, 0)
        assert.isTrue(model(s).playing)
        s.subscription(Subscription.keyOf("playback", 260), SheetWorkspaceMessage.TickedPlayback())
        assert.strictEqual(model(s).step, 1)
        // 2× restarts the ticks at the shorter interval, and the App hears it.
        s.send(SheetWorkspaceMessage.ToggledSpeedGroup({ value: ["2x"] })).emitted(
          SheetWorkspaceEvents.AdjustedView({ view: { heatmap: true, ghosts: false, speed: "2x" } })
        )
        assert.strictEqual(model(s).speed, "2x")
        s.subscription(Subscription.keyOf("playback", 120), SheetWorkspaceMessage.TickedPlayback())
        assert.strictEqual(model(s).step, 2)
        s.send(SheetWorkspaceMessage.ClickedTogglePlay())
        assert.isFalse(model(s).playing)
        s.send(SheetWorkspaceMessage.ClickedFinalStep())
        assert.isNull(model(s).step)
        // Play from the end starts over; Space plays and pauses too.
        s.send(SheetWorkspaceMessage.PressedReplayKey({ key: " " }))
        assert.strictEqual(model(s).step, 0)
        assert.isTrue(model(s).playing)
        s.send(SheetWorkspaceMessage.PressedReplayKey({ key: " " }))
        assert.isFalse(model(s).playing)
      })
    )

    it.effect("a superseded solve's late answer changes nothing", () =>
      Effect.gen(function* () {
        const s = yield* open()
        const stale = yield* initialReport("dungeon")
        s.send(SheetWorkspaceMessage.ToggledConstraintSwitch({ key: "vaultDetour", checked: false }))
          .expectExact(RunSolve)
          .emitted(SheetWorkspaceEvents.ToggledConstraint({ key: "vaultDetour", checked: false }))
        const first = pendingSolve(s)
        s.send(SheetWorkspaceMessage.ToggledConstraintSwitch({ key: "minPath", checked: false }))
          .expectExact(RunSolve)
          .emitted(SheetWorkspaceEvents.ToggledConstraint({ key: "minPath", checked: false }))
        const second = pendingSolve(s)
        assert.isAbove(second.request, first.request)
        assert.isFalse(second.solve.constraints["minPath"])
        // The superseded solve's answer, arriving late, changes nothing.
        s.send(SheetWorkspaceMessage.SucceededRunSolve({ request: first.request, report: stale }))
        assert.isNull(model(s).report)
        assert.isTrue(model(s).solving)
        yield* settle(s, RunSolve)
        assert.isFalse(model(s).playing)
        assert.isNull(model(s).step, "the toggle's plate shows its final step")
        assert.isFalse(model(s).report?.constraints["minPath"])
      })
    )

    it.effect("steps and scrubs the replay, by buttons and keys, and the rewind log jumps to its conflict", () =>
      Effect.gen(function* () {
        const s = yield* open()
        const report = yield* initialReport("dungeon")
        const last = lastStep(report)
        s.send(SheetWorkspaceMessage.ClickedPreviousStep())
        assert.strictEqual(model(s).step, last - 1)
        s.send(SheetWorkspaceMessage.PressedReplayKey({ key: "ArrowLeft" }))
        assert.strictEqual(model(s).step, last - 2)
        s.send(SheetWorkspaceMessage.PressedReplayKey({ key: "ArrowRight" })).send(
          SheetWorkspaceMessage.ClickedNextStep()
        )
        assert.isNull(model(s).step, "the last step is the final plate")
        s.send(SheetWorkspaceMessage.ScrubbedReplay({ index: 3 }))
        assert.strictEqual(model(s).step, 3)
        s.send(SheetWorkspaceMessage.ScrubbedReplay({ index: -9 }))
        assert.strictEqual(model(s).step, 0)
        const entry = backtrackLog(report).filter((candidate) => candidate.step !== candidate.rewind)[2]!
        s.send(SheetWorkspaceMessage.PickedBacktrack({ step: entry.step }))
        assert.strictEqual(model(s).step, entry.step)
        assert.strictEqual(report.events[entry.step]?.k, "fail")
        assert.strictEqual(report.events[entry.rewind]?.k, "rewind")
      })
    )

    it.effect("the view switches change the plate and tell the App", () =>
      Effect.gen(function* () {
        const s = yield* open()
        assert.isFalse(model(s).ghosts, "the ghosts start off: the route and the heatmap pop first")
        s.send(SheetWorkspaceMessage.ToggledHeatmapSwitch({ checked: false })).emitted(
          SheetWorkspaceEvents.AdjustedView({ view: { heatmap: false, ghosts: false, speed: "1x" } })
        )
        s.send(SheetWorkspaceMessage.ToggledGhostsSwitch({ checked: true })).emitted(
          SheetWorkspaceEvents.AdjustedView({ view: { heatmap: false, ghosts: true, speed: "1x" } })
        )
        assert.isFalse(model(s).heatmap)
        assert.isTrue(model(s).ghosts)
      })
    )

    it.effect("the impossible switch is proved impossible, and switching it off solves again", () =>
      Effect.gen(function* () {
        const s = yield* open()
        s.send(SheetWorkspaceMessage.ToggledConstraintSwitch({ key: "sealCorridors", checked: true }))
          .expectExact(RunSolve)
          .emitted(SheetWorkspaceEvents.ToggledConstraint({ key: "sealCorridors", checked: true }))
        assert.isTrue(model(s).constraints["sealCorridors"], "the workspace keeps its own switches")
        yield* settle(s, RunSolve)
        assert.strictEqual(model(s).report?.status, "unsatisfiable")
        assert.isTrue(model(s).report?.exhausted)
        assert.isTrue(model(s).report?.complete)
        s.send(SheetWorkspaceMessage.ToggledConstraintSwitch({ key: "sealCorridors", checked: false }))
          .expectExact(RunSolve)
          .emitted(SheetWorkspaceEvents.ToggledConstraint({ key: "sealCorridors", checked: false }))
        yield* settle(s, RunSolve)
        assert.strictEqual(model(s).report?.status, "solved")
      })
    )
  })

  describe("the generator code", () => {
    it.effect("runs an edit under the same handler, and resets to the sheet's own", () =>
      Effect.gen(function* () {
        const original = generatorCode("roster")
        // A harmless edit: the same generator, one comment longer.
        const edited = original.replace(
          "function generate(gen, config) {",
          "function generate(gen, config) {\n  // tuned by hand"
        )
        const s = yield* open("roster", defaultSeed, { draft: edited })
        s.send(SheetWorkspaceMessage.EditedCodeEditor({ source: `${edited}\n` }))
          .expectNone()
          .emitted(SheetWorkspaceEvents.EditedCode({ source: `${edited}\n` }))
        s.send(SheetWorkspaceMessage.RequestedRunCodeEditor())
          .expectExact(RunSolve)
          .emitted(SheetWorkspaceEvents.RanCode({ source: edited }))
        assert.strictEqual(pendingSolve(s).solve.code, edited)
        yield* settle(s, RunSolve)
        assert.isTrue(model(s).report?.custom)
        assert.strictEqual(model(s).report?.status, "solved")
        assert.isNull(model(s).failure)
        s.send(SheetWorkspaceMessage.RequestedResetCodeEditor())
          .expectExact(RunSolve)
          .emitted(SheetWorkspaceEvents.ResetCode())
        assert.isNull(pendingSolve(s).solve.code)
        yield* settle(s, RunSolve)
        assert.isFalse(model(s).report?.custom)
      })
    )

    it.effect("running the sheet's own source, typed back by hand, solves the sheet's own generator", () =>
      Effect.gen(function* () {
        const own = generatorCode("roster")
        // An edit ran earlier; the tab now holds the sheet's own source again.
        const s = yield* open("roster", defaultSeed, { draft: own, code: `${own}\n// mine` })
        s.send(SheetWorkspaceMessage.RequestedRunCodeEditor())
          .expectExact(RunSolve)
          .emitted(SheetWorkspaceEvents.ResetCode())
        assert.isNull(pendingSolve(s).solve.code, "untouched source is never an edit")
        yield* settle(s, RunSolve)
        assert.isFalse(model(s).report?.custom)
      })
    )

    it.effect("a broken edit keeps the plate and says where it broke", () =>
      Effect.gen(function* () {
        const broken = "function generate(g, config) {\n  const crew = null\n  return crew.length\n}"
        const s = yield* open("roster", defaultSeed, { draft: broken })
        s.send(SheetWorkspaceMessage.RequestedRunCodeEditor())
          .expectExact(RunSolve)
          .emitted(SheetWorkspaceEvents.RanCode({ source: broken }))
        yield* settle(s, RunSolve)
        assert.strictEqual(model(s).failure?.kind, "runtime")
        assert.strictEqual(model(s).failure?.line, 3)
        assert.isFalse(model(s).solving)
        assert.isNull(model(s).report, "the opening plate stays on screen")
      })
    )
  })
})

/** The browser entry's services at `url`, on a TestHost. */
const pageAt = (url: string) =>
  Layer.mergeAll(Router.memory({ routes: AppRoute, url }), TestServices).pipe(Layer.provideMerge(TestHost.layer()))

/** Retries an assertion until it holds: the VM answers on real `setImmediate` turns, which a settle doesn't wait for. */
const eventually = <E>(assertion: Effect.Effect<void, E>) =>
  assertion.pipe(
    // A failed expectation is a defect: retry on any cause, and report the last one.
    Effect.sandbox,
    Effect.retry({ schedule: Schedule.spaced("20 millis"), times: 500 }),
    Effect.catch((cause) => Effect.failCause(cause))
  )

const byId = (id: string) => Locator.attr("id", id)

describe("App story from a session log", () => {
  it.live(
    "a real session's message logs replay purely, without a divergence, to the same Models",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(App, Router.props(AppRoute))
        yield* eventually(play.expect(byId("status-badge")).toHaveAttribute("data-status", "verified"))
        yield* play.click(byId("seed-next"))
        yield* eventually(play.expect(byId("seed-input")).toHaveValue(String(defaultSeed + 1)))
        yield* eventually(play.expect(byId("status-badge")).toHaveAttribute("data-status", "verified"))
        yield* play.click(byId("step-prev"))
        yield* play.click(byId("heatmap"))
        yield* play.click(byId("c-sealCorridors"))
        yield* eventually(play.expect(byId("status-badge")).toHaveAttribute("data-status", "unsat"))
        const log = play.root.log()
        const root = Story.fromLog(App, log)
        assert.isUndefined(root.divergence, JSON.stringify(root.divergence?.message))
        const app = root.model
        if (!isModel(app)) return assert.fail("the replay reached an App Model")
        assert.isTrue(constraintsOf(app, "dungeon")["sealCorridors"])
        assert.isFalse(app.view.heatmap)
        // The seed's workspace replays from its own entries.
        const path = log
          .map((entry) => ("path" in entry ? entry.path : ""))
          .find((path) => path.endsWith(`SheetWorkspace[dungeon:${defaultSeed + 1}]`))
        assert.isDefined(path, "the new seed's workspace logged under its key")
        const workspace = Story.fromLog(SheetWorkspaceNoDeps, log, { path })
        assert.isUndefined(workspace.divergence, JSON.stringify(workspace.divergence?.message))
        assert.isAbove(workspace.replayed, 3)
        const reached = workspace.model
        if (!isWorkspaceModel(reached)) return assert.fail("the replay reached a workspace Model")
        assert.isFalse(reached.heatmap)
        assert.strictEqual(reached.report?.status, "unsatisfiable")
        assert.strictEqual(reached.report?.seed, defaultSeed + 1)
      }).pipe(Effect.scoped, Effect.provide(pageAt("/"))),
    120_000
  )
})
