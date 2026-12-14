import { Command, Router, Subscription } from "@effect/ui"
import { HtmlPlay } from "@effect/ui/html/testing"
import { Locator, Story, TestHost } from "@effect/ui/testing"
import { assert, describe, it as test, layer } from "@effect/vitest"
import { Effect, Layer, Predicate, Schema } from "effect"

import { backtrackLog, lastStep } from "#domain/replay"
import { defaultConstraints, defaultSeed } from "#domain/sheet"
import type { SheetId } from "#domain/sheet"

import { AppMessage } from "../src/app-message.ts"
import { App, AppModelSchema, AppNoDeps, constraintsOf, draftOf } from "../src/app.ts"
import { AppRoute, studioRoute } from "../src/routes.ts"
import { generatorCode } from "../src/services/solver-engine.ts"
import { SheetWorkspaceMessage } from "../src/sheet-workspace-message.ts"
import {
  defaultViewPrefs,
  DrawSeed,
  RunSolve,
  SheetWorkspaceEvents,
  SheetWorkspaceModelSchema,
  SheetWorkspaceNoDeps,
} from "../src/sheet-workspace.ts"
import type { SheetWorkspaceModel, SheetWorkspaceProps } from "../src/sheet-workspace.ts"
import {
  eventually,
  initialReport,
  pendingSolve,
  routeAt,
  settleSolve,
  TestServices,
  workspaceProps,
} from "./fixtures.ts"
import { required } from "./required.ts"

type WorkspaceStory = Effect.Success<ReturnType<typeof Story.make<typeof SheetWorkspaceNoDeps>>>

interface AnyStory {
  readonly pending: readonly { readonly command: { readonly name: string; readonly args: unknown } }[]
}

const open = (sheet: SheetId = "dungeon", seed = defaultSeed, overrides: Partial<SheetWorkspaceProps> = {}) =>
  Effect.gen(function* runOpen() {
    const s = yield* Story.make(SheetWorkspaceNoDeps, workspaceProps(sheet, seed, overrides))
    s.loaded("initial", yield* initialReport(sheet, seed)).expectNone()

    return s
  })

const model = (s: WorkspaceStory): SheetWorkspaceModel => s.model

const pendingRoutes = (s: AnyStory, definition: Command.Definition.Any): readonly unknown[] =>
  s.pending
    .filter((pending) => pending.command.name === Command.nameOf(definition))
    .map((pending) => {
      const args: unknown = pending.command.args

      return Predicate.hasProperty(args, "route") ? args.route : args
    })

const leftDungeon = SheetWorkspaceEvents.Left({ constraints: defaultConstraints("dungeon"), view: defaultViewPrefs })

const isModel = Schema.is(AppModelSchema)

const isWorkspaceModel = Schema.is(SheetWorkspaceModelSchema)

layer(TestServices, { timeout: "120 seconds", excludeTestServices: true })("App story", (it) => {
  describe("the root", () => {
    it.effect("keeps each sheet's switches, drafts and runs from its workspace's events, per sheet", () =>
      Effect.gen(function* checkKeepsEachSheetSSwitchesDrafts() {
        const s = yield* Story.make(AppNoDeps, { route: routeAt("/") })
        s.send(AppMessage.ToggledConstraintWorkspace({ key: "sealCorridors", checked: true })).expectNone()
        assert.isTrue(constraintsOf(s.model, "dungeon").sealCorridors)
        s.send(AppMessage.EditedCodeWorkspace({ source: "// draft" })).send(
          AppMessage.RanCodeWorkspace({ source: "// draft" })
        )
        assert.strictEqual(draftOf(s.model, "dungeon"), "// draft")
        assert.strictEqual(s.model.ran.dungeon, "// draft")

        s.send(AppMessage.ChangedRoute({ route: studioRoute({ sheet: "pcb", seed: 7, tab: "spec" }) })).expectNone()
        assert.isFalse(constraintsOf(s.model, "pcb").zeroViaCrossover)
        assert.strictEqual(draftOf(s.model, "pcb"), generatorCode("pcb"))
        s.send(AppMessage.ToggledConstraintWorkspace({ key: "maxOneVia", checked: false }))
        assert.isFalse(constraintsOf(s.model, "pcb").maxOneVia)
        assert.isTrue(constraintsOf(s.model, "dungeon").sealCorridors, "the dungeon's switch outlives the visit")

        s.send(AppMessage.ChangedRoute({ route: studioRoute({ sheet: "dungeon", seed: 7, tab: "spec" }) })).send(
          AppMessage.ResetCodeWorkspace()
        )
        assert.isUndefined(s.model.drafts.dungeon)
        assert.isUndefined(s.model.ran.dungeon)
        s.send(AppMessage.AdjustedViewWorkspace({ view: { heatmap: false, ghosts: true, speed: "2x" } }))
        assert.deepStrictEqual(s.model.view, { heatmap: false, ghosts: true, speed: "2x" })

        const shown = { ...constraintsOf(s.model, "dungeon"), sealCorridors: false, minPath: false }
        s.send(AppMessage.LeftWorkspace({ constraints: shown, view: { heatmap: true, ghosts: false, speed: "1x" } }))
        assert.deepStrictEqual(constraintsOf(s.model, "dungeon"), shown)
        assert.isFalse(constraintsOf(s.model, "pcb").maxOneVia, "another sheet's switches stay")
        assert.deepStrictEqual(s.model.view, { heatmap: true, ghosts: false, speed: "1x" })
      })
    )

    it.effect("goes home from a 404, or back to all ten demos", () =>
      Effect.gen(function* checkGoesHomeFromA404Or() {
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
      Effect.gen(function* checkOpensOnTheServerSPlate() {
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
      Effect.gen(function* checkStartsFromTheViewSwitchesThe() {
        const s = yield* open("wfc", 12, { initialView: { heatmap: false, ghosts: false, speed: "2x" } })
        assert.isFalse(model(s).heatmap)
        assert.isFalse(model(s).ghosts)
        assert.strictEqual(model(s).speed, "2x")
      })
    )
  })

  describe("the seed dial and the sheet tabs", () => {
    it.effect("steps the seed through the URL, and a second click before the route lands steps on from the first", () =>
      Effect.gen(function* checkStepsTheSeedThroughTheURL() {
        const s = yield* open()
        s.send(SheetWorkspaceMessage.ClickedNextSeed()).expectExact(Router.Push).emitted(leftDungeon)
        assert.strictEqual(model(s).pendingSeed, defaultSeed + 1)
        assert.deepStrictEqual(pendingRoutes(s, Router.Push), [
          studioRoute({ sheet: "dungeon", seed: defaultSeed + 1, tab: "spec" }),
        ])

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

        s.send(SheetWorkspaceMessage.ChangedSeedInput({ value: "0" })).expectNone()
        s.send(SheetWorkspaceMessage.ChangedSeedInput({ value: String(defaultSeed + 1) })).expectNone()
        s.send(SheetWorkspaceMessage.ChangedSeedInput({ value: "777" }))
          .expectExact(Router.Push)
          .emitted(leftDungeon)
        assert.deepStrictEqual(pendingRoutes(s, Router.Push), [
          studioRoute({ sheet: "dungeon", seed: 777, tab: "spec" }),
        ])
        s.resolve(Router.Push, "navigated")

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
      Effect.gen(function* checkNewSeedDrawsARandomSeed() {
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

    it.effect("All Demos loads the site's root as a document, not as a route of this app", () =>
      Effect.gen(function* checkAll10DemosLoadsTheSite() {
        const s = yield* open()
        s.send(SheetWorkspaceMessage.ClickedDemosLink()).expectExact(Router.Load.make({ href: "/" }))
        s.resolve(Router.Load, "navigated")
      })
    )

    it.effect("a seed back to the workspace's own is no navigation, and the dial stops being ahead", () =>
      Effect.gen(function* checkASeedBackToTheWorkspace() {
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
      Effect.gen(function* checkSwitchesSheetsThroughTheURLKeeping() {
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
      Effect.gen(function* checkWatchReplayPlaysTheSearchFrom() {
        const s = yield* open()
        assert.isNull(model(s).step, "the plate opens on its final step")
        s.send(SheetWorkspaceMessage.ClickedTogglePlay()).expectNone()
        assert.strictEqual(model(s).step, 0)
        assert.isTrue(model(s).playing)
        s.subscription(Subscription.keyOf("playback", 260), SheetWorkspaceMessage.TickedPlayback())
        assert.strictEqual(model(s).step, 1)

        s.send(SheetWorkspaceMessage.ToggledSpeedGroup({ value: ["2x"] })).emitted(
          SheetWorkspaceEvents.AdjustedView({ view: { heatmap: true, ghosts: true, speed: "2x" } })
        )
        assert.strictEqual(model(s).speed, "2x")
        s.subscription(Subscription.keyOf("playback", 120), SheetWorkspaceMessage.TickedPlayback())
        assert.strictEqual(model(s).step, 2)
        s.send(SheetWorkspaceMessage.ClickedTogglePlay())
        assert.isFalse(model(s).playing)
        s.send(SheetWorkspaceMessage.ClickedFinalStep())
        assert.isNull(model(s).step)

        s.send(SheetWorkspaceMessage.PressedReplayKey({ key: " " }))
        assert.strictEqual(model(s).step, 0)
        assert.isTrue(model(s).playing)
        s.send(SheetWorkspaceMessage.PressedReplayKey({ key: " " }))
        assert.isFalse(model(s).playing)
      })
    )

    it.effect("a superseded solve's late answer changes nothing", () =>
      Effect.gen(function* checkASupersededSolveSLateAnswer() {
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
        assert.isFalse(second.solve.constraints.minPath)

        s.send(SheetWorkspaceMessage.SucceededRunSolve({ request: first.request, report: stale }))
        assert.isNull(model(s).report)
        assert.isTrue(model(s).solving)
        yield* settleSolve(s)
        assert.isFalse(model(s).playing)
        assert.isNull(model(s).step, "the toggle's plate shows its final step")
        assert.isFalse(model(s).report?.constraints.minPath)
      })
    )

    it.effect("steps and scrubs the replay, by buttons and keys, and the rewind log jumps to its conflict", () =>
      Effect.gen(function* checkStepsAndScrubsTheReplayBy() {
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
        const entry = required(backtrackLog(report).filter((candidate) => candidate.step !== candidate.rewind)[2])
        s.send(SheetWorkspaceMessage.PickedBacktrack({ step: entry.step }))
        assert.strictEqual(model(s).step, entry.step)
        assert.strictEqual(report.events[entry.step]?.k, "fail")
        assert.strictEqual(report.events[entry.rewind]?.k, "rewind")
      })
    )

    it.effect("the view switches change the plate and tell the App", () =>
      Effect.gen(function* checkTheViewSwitchesChangeThePlate() {
        const s = yield* open()
        assert.isTrue(model(s).ghosts, "the initial plate shows abandoned branches")
        s.send(SheetWorkspaceMessage.ToggledHeatmapSwitch({ checked: false })).emitted(
          SheetWorkspaceEvents.AdjustedView({ view: { heatmap: false, ghosts: true, speed: "1x" } })
        )
        s.send(SheetWorkspaceMessage.ToggledGhostsSwitch({ checked: false })).emitted(
          SheetWorkspaceEvents.AdjustedView({ view: { heatmap: false, ghosts: false, speed: "1x" } })
        )
        assert.isFalse(model(s).heatmap)
        assert.isFalse(model(s).ghosts)
      })
    )

    it.effect("the impossible switch is proved impossible, and switching it off solves again", () =>
      Effect.gen(function* checkTheImpossibleSwitchIsProvedImpossible() {
        const s = yield* open()
        s.send(SheetWorkspaceMessage.ToggledConstraintSwitch({ key: "sealCorridors", checked: true }))
          .expectExact(RunSolve)
          .emitted(SheetWorkspaceEvents.ToggledConstraint({ key: "sealCorridors", checked: true }))
        assert.isTrue(model(s).constraints.sealCorridors, "the workspace keeps its own switches")
        yield* settleSolve(s)
        assert.strictEqual(model(s).report?.status, "unsatisfiable")
        assert.isTrue(model(s).report?.exhausted)
        assert.isTrue(model(s).report?.complete)
        s.send(SheetWorkspaceMessage.ToggledConstraintSwitch({ key: "sealCorridors", checked: false }))
          .expectExact(RunSolve)
          .emitted(SheetWorkspaceEvents.ToggledConstraint({ key: "sealCorridors", checked: false }))
        yield* settleSolve(s)
        assert.strictEqual(model(s).report?.status, "solved")
      })
    )
  })

  describe("the generator code", () => {
    it.effect("runs an edit under the same handler, and resets to the sheet's own", () =>
      Effect.gen(function* checkRunsAnEditUnderTheSame() {
        const original = generatorCode("roster")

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
        yield* settleSolve(s)
        assert.isTrue(model(s).report?.custom)
        assert.strictEqual(model(s).report?.status, "solved")
        assert.isNull(model(s).failure)
        s.send(SheetWorkspaceMessage.RequestedResetCodeEditor())
          .expectExact(RunSolve)
          .emitted(SheetWorkspaceEvents.ResetCode())
        assert.isNull(pendingSolve(s).solve.code)
        yield* settleSolve(s)
        assert.isFalse(model(s).report?.custom)
      })
    )

    it.effect("running the sheet's own source, typed back by hand, solves the sheet's own generator", () =>
      Effect.gen(function* checkRunningTheSheetSOwnSource() {
        const own = generatorCode("roster")

        const s = yield* open("roster", defaultSeed, { draft: own, code: `${own}\n// mine` })
        s.send(SheetWorkspaceMessage.RequestedRunCodeEditor())
          .expectExact(RunSolve)
          .emitted(SheetWorkspaceEvents.ResetCode())
        assert.isNull(pendingSolve(s).solve.code, "untouched source is never an edit")
        yield* settleSolve(s)
        assert.isFalse(model(s).report?.custom)
      })
    )

    it.effect("a broken edit keeps the plate and says where it broke", () =>
      Effect.gen(function* checkABrokenEditKeepsThePlate() {
        const broken = "function generate(g, config) {\n  const crew = null\n  return crew.length\n}"
        const s = yield* open("roster", defaultSeed, { draft: broken })
        s.send(SheetWorkspaceMessage.RequestedRunCodeEditor())
          .expectExact(RunSolve)
          .emitted(SheetWorkspaceEvents.RanCode({ source: broken }))
        yield* settleSolve(s)
        assert.strictEqual(model(s).failure?.kind, "runtime")
        assert.strictEqual(model(s).failure?.line, 3)
        assert.isFalse(model(s).solving)
        assert.isNull(model(s).report, "the opening plate stays on screen")
      })
    )
  })
})

const pageAt = (url: string) =>
  Layer.mergeAll(Router.memory({ routes: AppRoute, url }), TestServices).pipe(Layer.provideMerge(TestHost.layer()))

const byId = (id: string) => Locator.attr("id", id)

describe("App story from a session log", () => {
  test.live("a real session's message logs replay purely, without a divergence, to the same Models", () =>
    Effect.gen(function* checkARealSessionSMessageLogs() {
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

      if (!isModel(app)) {
        assert.fail("the replay did not reach an App Model")
      }

      assert.isTrue(constraintsOf(app, "dungeon").sealCorridors)
      assert.isFalse(app.view.heatmap)

      const path = log
        .map((entry) => ("path" in entry ? entry.path : ""))
        .find((candidate) => candidate.endsWith(`SheetWorkspace[dungeon:${defaultSeed + 1}]`))

      assert.isDefined(path, "the new seed's workspace logged under its key")
      const workspace = Story.fromLog(SheetWorkspaceNoDeps, log, { path })
      assert.isUndefined(workspace.divergence, JSON.stringify(workspace.divergence?.message))
      assert.isAbove(workspace.replayed, 3)
      const reached = workspace.model

      if (!isWorkspaceModel(reached)) {
        assert.fail("the replay did not reach a workspace Model")
      }

      assert.isFalse(reached.heatmap)
      assert.strictEqual(reached.report?.status, "unsatisfiable")
      assert.strictEqual(reached.report?.seed, defaultSeed + 1)
    }).pipe(Effect.scoped, Effect.provide(pageAt("/")))
  )
})
