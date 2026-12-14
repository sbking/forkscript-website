import { Router } from "@effect/ui"
import { Tabs, TabsEvents, ToggleGroup, ToggleGroupEvents } from "@effect/ui-kit"
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, describe, layer } from "@effect/vitest"
import { Effect } from "effect"

import {
  AttachCopy,
  AttachEditor,
  FollowLine,
  CodeEditor,
  CodeEditorMessage,
  CodeEditorEvents,
} from "#components/code-drawer"
import { PlateReadout } from "#components/plate-controls"
import { highlightLines } from "#domain/highlight"
import { backtrackLog, conflictCount, conflictGroups, lastStep } from "#domain/replay"
import { defaultConstraints, defaultSeed } from "#domain/sheet"
import type { SheetId } from "#domain/sheet"
import type { SolveReport } from "#domain/solve"

import { AppNoDeps } from "../src/app.ts"
import { PlotterAudio } from "../src/services/plotter-audio.ts"
import { SolverClient } from "../src/services/solver-client.ts"
import { generatorCode } from "../src/services/solver-engine.ts"
import { SheetWorkspaceMessage } from "../src/sheet-workspace-message.ts"
import {
  defaultViewPrefs,
  DrawSeed,
  lede,
  noConflictsMessage,
  reasonsHeading,
  ReplayKeys,
  RunSolve,
  SheetWorkspaceEvents,
  SheetWorkspaceNoDeps,
} from "../src/sheet-workspace.ts"
import type { SheetWorkspaceProps } from "../src/sheet-workspace.ts"
import {
  defaultRequest,
  initialReport,
  pendingSolve,
  routeAt,
  settleSolve,
  TestServices,
  webMcpMountAt,
  workspaceProps,
} from "./fixtures.ts"
import { required } from "./required.ts"

const byId = (id: string) => Locator.attr("id", id)

const cls = (name: string) => Locator.className(name)

const open = (
  sheet: SheetId = "dungeon",
  seed = defaultSeed,
  overrides: Partial<SheetWorkspaceProps> = {},
  given?: SolveReport
) =>
  Effect.gen(function* runOpen() {
    const report = given ?? (yield* initialReport(sheet, seed))
    const props = workspaceProps(sheet, seed, overrides)
    const s = yield* HtmlScene.make(SheetWorkspaceNoDeps, props)
    s.expectMount(ReplayKeys({}))
      .expectMount(PlotterAudio({ muted: false, status: "solving", trace: "", position: -1 }))
      .expectMount(webMcpMountAt(props))
      .loaded("initial", report)
      .expectMount(PlateReadout({}))

    return { s, report }
  })

layer(TestServices, { timeout: "120 seconds", excludeTestServices: true })("Workspace scene", (it) => {
  describe("the drafting table", () => {
    it.effect("draws the header, the lede, the four sheet tabs, the verified plate, and one status badge", () =>
      Effect.gen(function* checkDrawsTheHeaderTheLedeThe() {
        const { report, s } = yield* open()
        const entries = backtrackLog(report)
        const groups = conflictGroups(report)
        const conflicts = conflictCount(report)

        assert.strictEqual(report.backtracks, 169)
        assert.strictEqual(conflicts, 95)
        assert.strictEqual(
          Object.values(report.heat).reduce((sum, count) => sum + count, 0),
          conflicts
        )
        s.expect(cls("wordmark"))
          .toHaveText("FORKGEN")
          .expect(byId("demos-link"))
          .toHaveAttributes({ href: "/", "aria-label": "All Demos" })
          .expect(byId("demos-link"))
          .toHaveText("←All DemosDemos")
          .expect(HtmlLocator.role("tab", { name: /01 Dungeon/u }))
          .toHaveAttribute("aria-selected", "true")
          .expect(HtmlLocator.role("tab", { name: /02 Pipes/u }))
          .toHaveAttribute("aria-selected", "false")
          .expect(HtmlLocator.role("tab", { name: /03 Circuit/u }))
          .toExist()
          .expect(HtmlLocator.role("tab", { name: /04 Shift Roster/u }))
          .toExist()
          .expect(cls("sheet-tab"))
          .toHaveCount(4)
          .expect(cls("tab-short"))
          .toHaveCount(4)
          .expect(byId("seed-input"))
          .toHaveValue(String(defaultSeed))
          .expect(byId("seed-random"))
          .toHaveText("New Seed")
          .expect(byId("solve"))
          .toBeAbsent()
          .expect(byId("status-badge"))
          .toHaveAttribute("data-status", "verified")
          .expect(byId("status-badge"))
          .toHaveText("VERIFIED")
          .expect(cls("status-badge"))
          .toHaveCount(1)
          .expect(byId("lede"))
          .toHaveText(lede)
          .expect(byId("thesis"))
          .toBeAbsent()
          .expect(byId("title-block"))
          .toBeAbsent()
          .expect(byId("plate-seed"))
          .toHaveText("LOCK-AND-KEY DUNGEON · 11 × 8")
          .expect(byId("plate-seed"))
          .toHaveAttribute("data-seed", String(defaultSeed))
          .expect(byId("solving-seed"))
          .toBeAbsent()
          .expect(byId("edited-chip"))
          .toBeAbsent()
          .expect(byId("legend-path"))
          .toHaveText("verified path")
          .expect(byId("legend-heat"))
          .toHaveText("conflicts (×95)")
          .expect(cls("plate-dungeon"))
          .toExist()
          .expect(cls("golden-route"))
          .toExist()
          .expect(cls("unsat-stamp"))
          .toBeAbsent()
          .expect(Locator.attr("data-callout", "VAULT"))
          .toExist()
          .expect(HtmlLocator.role("tab", { name: "Constraints" }))
          .toHaveAttribute("aria-selected", "true")
          .expect(HtmlLocator.role("tab", { name: "Code" }))
          .toHaveAttribute("aria-selected", "false")
          .expect(byId("constraints-title"))
          .toHaveText("HARD CONSTRAINTS")
          .expect(byId("summary-title"))
          .toHaveText("SEARCH SUMMARY")
          .expect(Locator.attr("data-stat", "forks"))
          .toHaveText(`Branches${report.forks}`)
          .expect(Locator.attr("data-stat", "rewinds"))
          .toHaveText(`Rewinds${report.backtracks}`)
          .expect(Locator.attr("data-stat", "undo"))
          .toHaveText("Undo code0 lines")
          .expect(Locator.attr("data-stat", "time"))
          .toHaveText(/^Solve time[\d.]+ ms$/u)
          .expect(byId("reasons-label"))
          .toHaveText("DEAD-END CONFLICTS")
          .expect(byId("reasons-count"))
          .toHaveText("95 of 169 rewinds")
          .expect(byId("rewind-groups"))
          .toHaveAttribute("aria-label", "Dead-end conflicts by reason")
          .expect(byId("reasons-empty"))
          .toBeAbsent()
          .expect(Locator.inside(byId("rewind-groups"), Locator.tag("button")))
          .toHaveCount(groups.length)
          .expect(Locator.attr("data-group", "0"))
          .toHaveText(`${required(groups[0]).label}×${required(groups[0]).count}`)

          .expect(byId("rewind-steps"))
          .toHaveText(/^Inspect all 169 rewind steps/u)
          .expect(Locator.inside(byId("bt-log"), Locator.tag("button")))
          .toHaveCount(169)
          .expect(Locator.attr("data-bt", "169"))
          .toHaveAttribute("data-step", String(required(entries[168]).rewind))
          .expect(cls("bt-more"))
          .toBeAbsent()
          .expect(byId("how-it-works"))
          .toHaveText(/^How automatic rewinding works/u)
          .expect(byId("evidence"))
          .toHaveText(
            `${report.undone.toLocaleString("en-US")} changed board & path entries reverted across rewinds · max depth ${report.maxDepth} · ${report.events.length.toLocaleString(
              "en-US"
            )} recorded steps`
          )
          .expect(Locator.attr("data-constraint", "sealCorridors"))
          .toHaveText(/^Seal All Corridors \(Prove Impossible\)/u)
          .expect(cls("constraint"))
          .toHaveCount(4)
        assert.isAtLeast(groups.length, 3, "seed 58 hits dead ends for several distinct reasons")
        assert.isAtMost(groups.length, 5)
        assert.strictEqual(
          groups.reduce((sum, group) => sum + group.count, 0),
          95,
          "the rows sum to the heatmap's count"
        )

        for (const entry of entries) {
          s.expect(Locator.attr("data-bt", String(entry.number))).toHaveAttribute("data-step", String(entry.rewind))
        }
      })
    )

    it.effect("never claims zero rewinds when the search rewound without recording a conflict", () =>
      Effect.gen(function* checkNeverClaimsZeroRewindsWhenThe() {
        const solver = yield* SolverClient

        const code = [
          "function generate(g, config) {",
          "  g.track(['.'], [])",
          "  const a = g.choose('a', [1, 2], 0)",
          "  if (a === 1) g.choose('b', [], 0)",
          "  return 'held'",
          "}",
        ].join("\n")

        const report = yield* Effect.orDie(solver.solve({ ...defaultRequest("wfc"), code }))
        assert.strictEqual(report.backtracks, 1)
        assert.strictEqual(conflictCount(report), 0)
        assert.lengthOf(conflictGroups(report), 0)
        const { s } = yield* open("wfc", defaultSeed, { code, draft: code }, report)
        s.expect(byId("reasons-label"))
          .toHaveText("NO CONFLICTS RECORDED")
          .expect(byId("reasons-count"))
          .toHaveText("0 of 1 rewind")
          .expect(byId("reasons-empty"))
          .toHaveText("No explicit conflicts recorded — 1 empty-choice rewind.")
          .expect(byId("rewind-groups"))
          .toBeAbsent()
          .expect(Locator.attr("data-stat", "rewinds"))
          .toHaveText("Rewinds1")
      })
    )

    it.effect("words the dead-end heading by what the search recorded", () =>
      Effect.sync(() => {
        assert.deepStrictEqual(reasonsHeading(95, 169), { title: "DEAD-END CONFLICTS", count: "95 of 169 rewinds" })
        assert.deepStrictEqual(reasonsHeading(0, 0), { title: "NO CONFLICTS RECORDED", count: "0 rewinds" })
        assert.deepStrictEqual(reasonsHeading(0, 4), { title: "NO CONFLICTS RECORDED", count: "0 of 4 rewinds" })

        assert.deepStrictEqual(reasonsHeading(1, 0), { title: "DEAD-END CONFLICTS", count: "1 conflict · 0 rewinds" })
        assert.deepStrictEqual(reasonsHeading(3, 1), { title: "DEAD-END CONFLICTS", count: "3 conflicts · 1 rewind" })
        assert.deepStrictEqual(reasonsHeading(2, 2), { title: "DEAD-END CONFLICTS", count: "2 of 2 rewinds" })
        assert.strictEqual(noConflictsMessage(0, "solved"), "Every first choice worked without rewinding.")
        assert.strictEqual(
          noConflictsMessage(0, "unsatisfiable"),
          "No conflicts recorded — search ended with no valid options."
        )
        assert.strictEqual(
          noConflictsMessage(0, "budget_exhausted"),
          "No conflicts recorded before the search budget was reached."
        )
        assert.strictEqual(noConflictsMessage(1, "solved"), "No explicit conflicts recorded — 1 empty-choice rewind.")
        assert.strictEqual(
          noConflictsMessage(3, "unsatisfiable"),
          "No explicit conflicts recorded — 3 empty-choice rewinds."
        )
      })
    )

    it.effect("counts a conflict before the first choice beside zero rewinds, never as 1 of 0", () =>
      Effect.gen(function* checkCountsAConflictBeforeTheFirst() {
        const solver = yield* SolverClient

        const code = [
          "function generate(g, config) {",
          "  g.track(['.'], [])",
          "  g.fail('no room at all', 0)",
          "}",
        ].join("\n")

        const report = yield* Effect.orDie(solver.solve({ ...defaultRequest("wfc"), code }))
        assert.strictEqual(report.backtracks, 0)
        assert.strictEqual(conflictCount(report), 1)
        const { s } = yield* open("wfc", defaultSeed, { code, draft: code }, report)
        s.expect(byId("reasons-label"))
          .toHaveText("DEAD-END CONFLICTS")
          .expect(byId("reasons-count"))
          .toHaveText("1 conflict · 0 rewinds")
          .expect(byId("rewind-groups"))
          .toExist()
          .expect(byId("reasons-empty"))
          .toBeAbsent()
      })
    )

    it.effect("never says every first choice worked when the search found no options and rewound nothing", () =>
      Effect.gen(function* checkNeverSaysEveryFirstChoiceWorked() {
        const solver = yield* SolverClient

        const code = [
          "function generate(g, config) {",
          "  g.track(['.'], [])",
          "  g.choose('a', [], 0)",
          "  return 'held'",
          "}",
        ].join("\n")

        const report = yield* Effect.orDie(solver.solve({ ...defaultRequest("wfc"), code }))
        assert.strictEqual(report.backtracks, 0)
        assert.strictEqual(conflictCount(report), 0)
        assert.notStrictEqual(report.status, "solved")
        const { s } = yield* open("wfc", defaultSeed, { code, draft: code }, report)
        s.expect(byId("reasons-label"))
          .toHaveText("NO CONFLICTS RECORDED")
          .expect(byId("reasons-count"))
          .toHaveText("0 rewinds")
          .expect(byId("reasons-empty"))
          .toHaveText("No conflicts recorded — search ended with no valid options.")
          .expect(byId("rewind-groups"))
          .toBeAbsent()
      })
    )

    it.effect("says the budget ran out, not that options did, when a search spent it without a conflict", () =>
      Effect.gen(function* checkSaysTheBudgetRanOutNot() {
        const solver = yield* SolverClient

        const code = [
          "function generate(g, config) {",
          "  g.track(['.'], [])",
          "  for (;;) g.choose('a', ['x'], 0)",
          "}",
        ].join("\n")

        const report = yield* Effect.orDie(solver.solve({ ...defaultRequest("wfc"), code }))
        assert.strictEqual(report.status, "budget_exhausted")
        assert.strictEqual(report.backtracks, 0)
        assert.strictEqual(conflictCount(report), 0)
        const { s } = yield* open("wfc", defaultSeed, { code, draft: code }, report)
        s.expect(byId("reasons-label"))
          .toHaveText("NO CONFLICTS RECORDED")
          .expect(byId("reasons-count"))
          .toHaveText("0 rewinds")
          .expect(byId("reasons-empty"))
          .toHaveText("No conflicts recorded before the search budget was reached.")
          .expect(byId("rewind-groups"))
          .toBeAbsent()
      })
    )

    it.effect("draws each sheet's own plate, with its own legend", () =>
      Effect.gen(function* checkDrawsEachSheetSOwnPlate() {
        for (const [sheet, legend, title] of [
          ["wfc", "pressurized flow", "PIPE NETWORK BLUEPRINT · 9 × 7"],
          ["pcb", "routed nets", "CIRCUIT TRACE ROUTER · 10 × 8"],
          ["roster", "verified schedule", "HOSPITAL SHIFT ROSTER · 14 × 6"],
        ] as const) {
          const { s } = yield* open(sheet)
          s.expect(cls(`plate-${sheet}`))
            .toExist()
            .expect(byId("status-badge"))
            .toHaveAttribute("data-status", "verified")
            .expect(byId("plate-seed"))
            .toHaveText(title)
            .expect(byId("legend"))
            .toHaveText(new RegExp(legend, "u"))

          if (sheet === "roster") {
            s.expect(cls("roster-key")).toHaveText(/◆ LEAD\s+·\s+✚ ICU\s+·\s+● CREW/u)
          }
        }
      })
    )

    it.effect("the sheet tabs and the seed dial navigate; the plate keeps its own seed until the new one lands", () =>
      Effect.gen(function* checkTheSheetTabsAndTheSeed() {
        const { s } = yield* open()
        const left = SheetWorkspaceEvents.Left({ constraints: defaultConstraints("dungeon"), view: defaultViewPrefs })
        s.childEmit(Tabs, "sheets", TabsEvents.Selected({ value: "pcb", activationDirection: "right" }))
          .expectExact(Router.Push)
          .emitted(left)
          .resolve(Router.Push, "navigated")

          .click(byId("seed-next"))
          .expectExact(Router.Push)
          .emitted(left)
          .resolve(Router.Push, "navigated")
          .click(byId("seed-next"))
          .expectExact(Router.Push)
          .emitted(left)
          .resolve(Router.Push, "navigated")

          .expect(byId("seed-input"))
          .toHaveValue(String(defaultSeed + 2))
          .expect(byId("status-badge"))
          .toHaveText("SOLVING…")
          .expect(byId("solving-seed"))
          .toHaveText(`SOLVING SEED ${defaultSeed + 2}…`)
          .expect(byId("plate-seed"))
          .toHaveAttribute("data-seed", String(defaultSeed))
          .change(byId("seed-input"), "1200")
          .expectExact(Router.Push)
          .emitted(left)
          .resolve(Router.Push, "navigated")

          .click(byId("seed-random"))
          .expectExact(DrawSeed)
          .resolve(DrawSeed, SheetWorkspaceMessage.CompletedDrawSeed({ seed: 4321 }))
          .expectExact(Router.Push)
          .emitted(left)
          .resolve(Router.Push, "navigated")
          .expect(byId("seed-input"))
          .toHaveValue("4321")

          .click(byId("demos-link"))
          .expectExact(Router.Load.make({ href: "/" }))
          .resolve(Router.Load, "navigated")
      })
    )
  })

  describe("the replay bar", () => {
    it.effect("shows the final step, steps back by button and key, and jumps to a rewind's conflict", () =>
      Effect.gen(function* checkShowsTheFinalStepStepsBack() {
        const { report, s } = yield* open()
        const total = report.events.length
        const last = lastStep(report)

        s.expect(byId("step-pos"))
          .toHaveText(`Step ${total} / ${total}`)
          .expect(byId("step-rewinds"))
          .toBeAbsent()
          .expect(cls("replay-meta"))
          .toHaveText(`Step ${total} / ${total}conflictrewind`)
          .expect(cls("tick-mark"))
          .toHaveCount(2)
          .expect(byId("step-caption"))
          .toHaveText(/^✓ Solved: 25 moves · key\s[A-K]\d · gate\s[A-K]\d$/u)
          .expect(byId("step-final"))
          .toBeDisabled()
          .expect(byId("scrubber"))
          .toHaveAttributes({ min: "0", max: String(last), step: "1" })
          .expect(cls("playhead"))
          .toExist()
          .click(byId("step-prev"))
          .expect(byId("step-pos"))
          .toHaveText(`Step ${total - 1} / ${total}`)
          .mounted(ReplayKeys, "ArrowLeft")
          .expect(byId("step-pos"))
          .toHaveText(`Step ${total - 2} / ${total}`)
          .type(byId("scrubber"), "0")
          .expect(byId("step-pos"))
          .toHaveText(`Step 1 / ${total}`)
          .expect(byId("step-rewinds"))
          .toHaveText(`0 / ${report.backtracks} rewinds`)
          .expect(byId("step-prev"))
          .toBeDisabled()
          .expect(byId("step-caption"))
          .toHaveText(/^⑂ FORK/u)

          .expect(byId("legend-path"))
          .toHaveText("candidate path")
          .expect(byId("legend-heat"))
          .toHaveText("conflicts")
        const entry = required(backtrackLog(report)[0])
        assert.strictEqual(entry.step, entry.rewind - 1, "the first rewind follows its conflict")

        s.click(Locator.attr("data-bt", "1"))
          .expect(byId("step-pos"))
          .toHaveText(`Step ${entry.rewind + 1} / ${total}`)
          .expect(byId("step-caption"))
          .toHaveText(
            /^↩ REWIND #1: .* hit a dead end · map rewound \(\d+ changed board & path entr(?:y|ies) reverted\)$/u
          )
          .expect(Locator.attr("data-bt", "1"))
          .toHaveAttribute("class", "bt-row is-current")
          .expect(byId("step-rewinds"))
          .toHaveText(`1 / ${report.backtracks} rewinds`)
          .click(byId("step-prev"))
          .expect(byId("step-caption"))
          .toHaveText(/^✕ CONFLICT/u)
          .expect(cls("conflict-mark"))
          .toExist()
          .expect(byId("legend-heat"))
          .toHaveText("conflicts (×1)")

          .expect(Locator.attr("data-bt", "1"))
          .toHaveAttribute("class", "bt-row is-current")

        const enclosing = required(backtrackLog(report).find((candidate) => candidate.step === candidate.rewind))
        assert.isDefined(enclosing)
        assert.strictEqual(enclosing.reason, "all sub-options failed")
        s.click(Locator.attr("data-bt", String(enclosing.number)))
          .expect(byId("step-pos"))
          .toHaveText(`Step ${enclosing.rewind + 1} / ${total}`)
          .expect(byId("step-caption"))
          .toHaveText(new RegExp(`^↩ REWIND #${enclosing.number}:`, "u"))
          .click(byId("step-final"))
          .expect(byId("step-pos"))
          .toHaveText(`Step ${total} / ${total}`)

        const group = required(conflictGroups(report)[1])
        s.click(Locator.attr("data-group", "1"))
          .expect(byId("step-pos"))
          .toHaveText(`Step ${group.step + 1} / ${total}`)
          .expect(byId("step-caption"))
          .toHaveText(/^✕ CONFLICT/u)
          .expect(Locator.attr("data-group", "1"))
          .toHaveAttribute("class", "reason is-current")
      })
    )

    it.effect(
      "Watch Replay plays from step 0 at the end, changes speed, and the view switches change a finished plate",
      () =>
        Effect.gen(function* checkWatchReplayPlaysFromStep0() {
          const { report, s } = yield* open()
          const total = report.events.length

          s.expect(cls("heatmap"))
            .toExist()
            .expect(cls("heat-pill"))
            .toExist()
            .expect(byId("ghosts"))
            .toHaveAttribute("aria-checked", "true")
            .expect(cls("final-ghost"))
            .toExist()
            .expect(cls("rejected-route"))
            .toHaveAttribute("data-segments", "31")
            .click(byId("ghosts"))
            .emitted(SheetWorkspaceEvents.AdjustedView({ view: { heatmap: true, ghosts: false, speed: "1x" } }))
            .expect(cls("final-ghost"))
            .toBeAbsent()
            .expect(cls("rejected-route"))
            .toBeAbsent()
            .expect(Locator.inside(cls("replay-toggles"), cls("switch")))
            .toHaveCount(2)
            .expect(byId("play"))
            .toHaveText("▶ Watch Replay")
            .expect(byId("play"))
            .toHaveAttribute("class", "btn watch")
            .click(byId("play"))
            .expect(byId("play"))
            .toHaveAttribute("aria-pressed", "true")
            .expect(byId("play"))
            .toHaveText("❚❚ Pause")
            .expect(byId("step-pos"))
            .toHaveText(`Step 1 / ${total}`)
            .childEmit(ToggleGroup, "speed", ToggleGroupEvents.Toggled({ value: ["2x"] }))
            .emitted(SheetWorkspaceEvents.AdjustedView({ view: { heatmap: true, ghosts: false, speed: "2x" } }))
            .expect(Locator.attr("data-speed", "2x"))
            .toHaveAttribute("aria-pressed", "true")
            .click(byId("play"))
            .expect(byId("play"))
            .toHaveAttribute("aria-pressed", "false")
            .expect(byId("play"))
            .toHaveText("▶ Watch Replay")
            .click(byId("step-final"))
            .click(byId("heatmap"))
            .emitted(SheetWorkspaceEvents.AdjustedView({ view: { heatmap: false, ghosts: false, speed: "2x" } }))
            .expect(byId("heatmap"))
            .toHaveAttribute("aria-checked", "false")
            .expect(cls("heatmap"))
            .toBeAbsent()
            .expect(cls("heat-pill"))
            .toBeAbsent()

            .click(byId("ghosts"))
            .emitted(SheetWorkspaceEvents.AdjustedView({ view: { heatmap: false, ghosts: true, speed: "2x" } }))
            .expect(byId("ghosts"))
            .toHaveAttribute("aria-checked", "true")
            .expect(cls("final-ghost"))
            .toExist()
        })
    )
  })

  describe("pinned walls", () => {
    it.effect("pins an interior wall in the next solve and clears it from the plate and request", () =>
      Effect.gen(function* checkWallControls() {
        const { s } = yield* open()
        const cell = Locator.attr("data-wall", "36")

        s.expect(cell).toHaveAttribute("aria-label", "Place wall at D4").click(cell).expectExact(RunSolve)
        assert.deepStrictEqual(pendingSolve(s).solve.pinnedWalls, [36])
        yield* settleSolve(s)
        s.expect(cell)
          .toHaveAttribute("aria-pressed", "true")
          .expect(cls("wall-pin"))
          .toHaveCount(1)
          .expect(byId("plate-hint"))
          .toHaveText(/^1 custom wall pinned/u)
          .click(byId("clear-walls"))
          .expectExact(RunSolve)
        assert.deepStrictEqual(pendingSolve(s).solve.pinnedWalls, [])
        yield* settleSolve(s)
        s.expect(cell)
          .toHaveAttribute("aria-pressed", "false")
          .expect(cls("wall-pin"))
          .toBeAbsent()
          .expect(byId("clear-walls"))
          .toBeAbsent()
      })
    )
  })

  describe("the constraints", () => {
    it.effect("the impossible switch stamps the plate PROVED IMPOSSIBLE", () =>
      Effect.gen(function* checkTheImpossibleSwitchStampsThePlate() {
        const { s } = yield* open()
        s.click(byId("c-sealCorridors"))
          .expectExact(RunSolve)
          .emitted(SheetWorkspaceEvents.ToggledConstraint({ key: "sealCorridors", checked: true }))
          .expect(byId("status-badge"))
          .toHaveAttribute("data-status", "solving")
        yield* settleSolve(s)
        s.expect(byId("status-badge"))
          .toHaveText("PROVED IMPOSSIBLE")
          .expect(byId("status-badge"))
          .toHaveAttribute("data-status", "unsat")
          .expect(cls("unsat-stamp"))
          .toExist()
          .expect(cls("unsat-stamp"))
          .toHaveText(/PROVED IMPOSSIBLE/u)
          .expect(cls("unsat-stamp"))
          .toHaveText(/TESTED ALL \d+ BRANCHES · 0 VALID SOLUTIONS/u)
          .expect(byId("step-caption"))
          .toHaveText(/^∎ Impossible under these constraints — \d+ automatic rewinds\.$/u)

          .expect(byId("legend-path"))
          .toBeAbsent()
          .expect(byId("legend-heat"))
          .toHaveText(/^conflicts \(×\d+\)$/u)
      })
    )

    it.effect("a proof that sampled a choice says CONTRADICTION PROVED, never TESTED ALL", () =>
      Effect.gen(function* checkAProofThatSampledAChoice() {
        const { s } = yield* open("pcb")
        s.click(byId("c-zeroViaCrossover"))
          .expectExact(RunSolve)
          .emitted(SheetWorkspaceEvents.ToggledConstraint({ key: "zeroViaCrossover", checked: true }))
        yield* settleSolve(s)
        s.expect(byId("status-badge"))
          .toHaveText("PROVED IMPOSSIBLE")
          .expect(cls("unsat-stamp"))
          .toHaveText(/PROVED IMPOSSIBLE/u)
          .expect(cls("unsat-stamp"))
          .toHaveText(/CONTRADICTION PROVED · 0 VALID SOLUTIONS/u)
          .expect(cls("unsat-stamp"))
          .toHaveText(/^(?![\s\S]*TESTED ALL)/u)
      })
    )

    it.effect("a search that exhausted a sample says SAMPLE EXHAUSTED, never PROVED", () =>
      Effect.gen(function* checkASearchThatExhaustedASample() {
        const solver = yield* SolverClient
        let sampled: SolveReport | undefined

        for (let seed = 1; seed <= 120 && sampled === undefined; seed += 1) {
          const report = yield* Effect.orDie(solver.solve(defaultRequest("pcb", seed)))

          if (report.status === "unsatisfiable") {
            sampled = report
          }
        }

        assert.isDefined(sampled)
        assert.isFalse(required(sampled).complete)
        const { s } = yield* open("pcb", required(sampled).seed, {}, sampled)
        s.expect(byId("status-badge"))
          .toHaveAttribute("data-status", "sample")
          .expect(byId("status-badge"))
          .toHaveText("SAMPLE EXHAUSTED")
          .expect(cls("unsat-stamp"))
          .toHaveText(/SAMPLE EXHAUSTED/u)
          .expect(cls("unsat-stamp"))
          .toHaveText(/TRIED \d+ BRANCHES · NO SOLUTION IN SAMPLE/u)
          .expect(byId("step-caption"))
          .toHaveText(
            /^∅ NO SOLUTION IN SAMPLE: tried \d+ branches · no solution in sample — a wider search may solve it$/u
          )
      })
    )
  })

  describe("a failed opening solve", () => {
    it.effect("says ERROR on the badge and the plate, never READY or SOLVING", () =>
      Effect.gen(function* checkSaysERROROnTheBadgeAnd() {
        const broken = "function generate(g, config) {\n  const crew = null\n  return crew.length\n}"
        const solver = yield* SolverClient
        const error = yield* Effect.flip(solver.solve({ ...defaultRequest("roster", defaultSeed + 1), code: broken }))
        const props = workspaceProps("roster", defaultSeed + 1, { draft: broken, code: broken, tab: "code" })
        const s = yield* HtmlScene.make(SheetWorkspaceNoDeps, props)
        s.expectMount(ReplayKeys({}))
          .expectMount(PlotterAudio({ muted: false, status: "solving", trace: "", position: -1 }))
          .expectMount(webMcpMountAt(props))
          .loadFailed("initial", error)
          .expect(byId("status-badge"))
          .toHaveAttribute("data-status", "error")
          .expect(byId("status-badge"))
          .toHaveText("CODE ERROR")
          .expect(Locator.and(cls("plate-svg"), cls("is-error")))
          .toExist()
          .expect(cls("error-card"))
          .toHaveText(/SEED 59 · RUNTIME ERROR · LINE 3/u)
          .expect(cls("blank-label"))
          .toBeAbsent()

          .childEmit(CodeEditor, "editor", CodeEditorEvents.RequestedRun())
          .expectExact(RunSolve)
          .emitted(SheetWorkspaceEvents.RanCode({ source: broken }))
          .resolve(
            RunSolve,
            SheetWorkspaceMessage.FailedRunSolve({
              request: 1,
              failure: { kind: "compile", message: "Define a top-level function generate(g, config)", line: 1 },
            })
          )
          .expect(byId("status-badge"))
          .toHaveText("CODE ERROR")
          .expect(cls("error-card"))
          .toHaveText(/SEED 59 · COMPILE ERROR · LINE 1/u)

          .childEmit(CodeEditor, "editor", CodeEditorEvents.RequestedReset())
          .expectExact(RunSolve)
          .emitted(SheetWorkspaceEvents.ResetCode())
          .expect(byId("status-badge"))
          .toHaveAttribute("data-status", "solving")
        yield* settleSolve(s)
        s.expectMount(PlateReadout({}))
          .expect(byId("status-badge"))
          .toHaveAttribute("data-status", "verified")
          .expect(cls("error-card"))
          .toBeAbsent()
      })
    )
  })

  describe("the inspector", () => {
    it.effect("switches to the code tab through the URL", () =>
      Effect.gen(function* checkSwitchesToTheCodeTabThrough() {
        const { s } = yield* open()
        s.expect(HtmlLocator.role("tab", { name: "Constraints" }))
          .toHaveAttribute("aria-selected", "true")
          .childEmit(Tabs, "inspector", TabsEvents.Selected({ value: "code", activationDirection: "right" }))
          .expectExact(Router.Replace)
          .resolve(Router.Replace, "navigated")
      })
    )
  })
})

layer(TestServices, { timeout: "60 seconds", excludeTestServices: true })("App scene", (it) => {
  it.effect("shows a 404 sheet for an unknown path, with no plate and no solve", () =>
    Effect.gen(function* checkShowsA404SheetForAn() {
      const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt("/nowhere") })
      s.expect(Locator.text("This drawing sheet is not in the cabinet."))
        .toExist()
        .expect(cls("plate-svg"))
        .toBeAbsent()
        .click(byId("home"))
        .expectExact(Router.Push)
        .resolve(Router.Push, "navigated")

        .click(byId("demos-link"))
        .expectExact(Router.Load.make({ href: "/" }))
        .resolve(Router.Load, "navigated")
    })
  )
})

describe("CodeEditor scene", () => {
  const props = {
    sheet: "roster" as const,
    source: generatorCode("roster"),
    edited: false,
    unsaved: false,
    custom: false,
    failure: null,
    running: false,
  }

  layer(TestServices, { timeout: "60 seconds" })("on its own", (it) => {
    it.effect("highlights the generator, numbers its lines, says how to leave, and emits edits and runs", () =>
      Effect.gen(function* checkHighlightsTheGeneratorNumbersItsLines() {
        const s = yield* HtmlScene.make(CodeEditor, props)
        const lines = props.source.split("\n").length
        s.expectMount(FollowLine({ file: "generator", line: null }))
          .expectMount(AttachCopy({}))
          .expectMount(AttachEditor({ source: props.source }))
          .expect(cls("code-num"))
          .toHaveCount(lines)
          .expect(cls("code-line"))
          .toHaveCount(lines)
          .expect(cls("t-fork"))
          .toExist()
          .expect(cls("t-fail"))
          .toExist()
          .expect(byId("code-hint"))
          .toHaveText("⌘/Ctrl+Enter to run")
          .expect(byId("code-keys"))
          .toHaveText("Tab indents. Escape leaves the editor.")
          .expect(byId("code-input"))
          .toHaveAttribute("wrap", "off")
          .expect(byId("code-input"))
          .toHaveAttribute("aria-describedby", "code-hint code-keys")
          .expect(byId("code-input"))
          .toHaveValue(props.source)
          .expect(byId("code-diagnostic"))
          .toHaveText(
            "LIVE GENERATOREdit the loop directly. Any gen.fail() call rewinds your array mutations automatically."
          )
          .expect(Locator.inside(cls("code-foot"), byId("code-hint")))
          .toExist()
          .expect(cls("t-fn"))
          .toExist()
          .expect(byId("code-reset"))
          .toBeDisabled()
          .type(byId("code-input"), `${props.source}\n// more`)
          .emitted(CodeEditorEvents.Edited({ source: `${props.source}\n// more` }))
          .click(byId("code-run"))
          .emitted(CodeEditorEvents.RequestedRun())
      })
    )

    it.effect(
      "says UNSAVED EDIT whenever the tab differs from what the plate solves with, and Searching while it runs",
      () =>
        Effect.gen(function* checkSaysUNSAVEDEDITWheneverTheTab() {
          const source = `${props.source}\n// mine`

          const s = yield* HtmlScene.make(CodeEditor, { ...props, source, edited: true, unsaved: true, custom: true })
          s.expectMount(FollowLine({ file: "generator", line: null }))
            .expectMount(AttachCopy({}))
            .expectMount(AttachEditor({ source }))
            .expect(byId("code-diagnostic"))
            .toHaveText("UNSAVED EDITPress Run Code (⌘/Ctrl+Enter) to solve with your latest edit.")

          const ran = yield* HtmlScene.make(CodeEditor, {
            ...props,
            source,
            edited: true,
            unsaved: false,
            custom: true,
          })

          ran
            .expectMount(FollowLine({ file: "generator", line: null }))
            .expectMount(AttachCopy({}))
            .expectMount(AttachEditor({ source }))
            .expect(byId("code-diagnostic"))
            .toHaveText("CUSTOM GENERATORSolving with your edited loop. Automatic rewinding remains active.")
          const running = yield* HtmlScene.make(CodeEditor, { ...props, running: true })
          running
            .expectMount(FollowLine({ file: "generator", line: null }))
            .expectMount(AttachCopy({}))
            .expectMount(AttachEditor({ source: props.source }))
            .expect(byId("code-diagnostic"))
            .toHaveText("RUNNINGExploring branches in the ForkScript VM…")
            .expect(byId("code-run"))
            .toHaveText("Running…")
        })
    )

    it.effect("an edit made while an earlier run is in flight says UNSAVED EDIT, while Run still says Running…", () =>
      Effect.gen(function* checkAnEditMadeWhileAnEarlier() {
        const source = `${props.source}\n// typed mid-run`
        const s = yield* HtmlScene.make(CodeEditor, { ...props, source, edited: true, unsaved: true, running: true })
        s.expectMount(FollowLine({ file: "generator", line: null }))
          .expectMount(AttachCopy({}))
          .expectMount(AttachEditor({ source }))
          .expect(byId("code-diagnostic"))
          .toHaveText("UNSAVED EDITPress Run Code (⌘/Ctrl+Enter) to solve with your latest edit.")
          .expect(byId("code-diagnostic"))
          .toHaveAttribute("role", "status")
          .expect(byId("code-run"))
          .toHaveText("Running…")
      })
    )

    it.effect("marks a failure's line and says what broke", () =>
      Effect.gen(function* checkMarksAFailureSLineAnd() {
        const s = yield* HtmlScene.make(CodeEditor, {
          ...props,
          source: "function generate(g, config) {\n  const crew = null\n  return crew.length\n}",
          edited: true,
          failure: { kind: "runtime", message: "TypeError: cannot read length of null", line: 3 },
        })

        s.expectMount(FollowLine({ file: "generator", line: 3 }))
          .expectMount(AttachCopy({}))
          .expectMount(
            AttachEditor({ source: "function generate(g, config) {\n  const crew = null\n  return crew.length\n}" })
          )
          .expect(byId("code-diagnostic"))
          .toHaveText(/^RUNTIME · LINE 3/u)
          .expect(byId("code-diagnostic"))
          .toHaveAttribute("role", "alert")
          .expect(Locator.and(cls("code-num"), cls("is-error")))
          .toHaveText("3")
          .click(byId("code-reset"))
          .emitted(CodeEditorEvents.RequestedReset())
      })
    )

    it.effect("an edit after a failed run says UNSAVED EDIT, and marks no line from the stale error", () =>
      Effect.gen(function* checkAnEditAfterAFailedRun() {
        const source = "function generate(g, config) { return 'ok' }"

        const s = yield* HtmlScene.make(CodeEditor, {
          ...props,
          source,
          edited: true,
          unsaved: true,
          failure: { kind: "runtime", message: "TypeError: cannot read length of null", line: 3 },
        })

        s.expectMount(FollowLine({ file: "generator", line: null }))
          .expectMount(AttachCopy({}))
          .expectMount(AttachEditor({ source }))
          .expect(byId("code-diagnostic"))
          .toHaveText("UNSAVED EDITPress Run Code (⌘/Ctrl+Enter) to solve with your latest edit.")
          .expect(byId("code-diagnostic"))
          .toHaveAttribute("role", "status")
          .expect(Locator.and(cls("code-num"), cls("is-error")))
          .toBeAbsent()
          .expect(Locator.and(cls("code-line"), cls("is-error")))
          .toBeAbsent()
      })
    )

    it.effect("a missing generate is a compile error on line 1", () =>
      Effect.gen(function* checkAMissingGenerateIsACompile() {
        const s = yield* HtmlScene.make(CodeEditor, {
          ...props,
          source: "",
          edited: true,
          failure: { kind: "compile", message: "Define a top-level function generate(g, config)", line: 1 },
        })

        s.expectMount(FollowLine({ file: "generator", line: 1 }))
          .expectMount(AttachCopy({}))
          .expectMount(AttachEditor({ source: "" }))
          .expect(byId("code-diagnostic"))
          .toHaveText(/^COMPILE · LINE 1/u)
      })
    )

    it.effect("switches to the live ForkScript solver handler view and back without losing the generator", () =>
      Effect.gen(function* checkSwitchesToTheLiveForkScriptSolver() {
        const s = yield* HtmlScene.make(CodeEditor, props)
        s.expectMount(FollowLine({ file: "generator", line: null }))
          .expectMount(AttachCopy({}))
          .expectMount(AttachEditor({ source: props.source }))
          .expect(byId("code-tab-generator"))
          .toHaveAttribute("aria-pressed", "true")
          .expect(byId("code-tab-solver"))
          .toHaveAttribute("aria-pressed", "false")
          .click(byId("code-tab-solver"))
          .expectMount(AttachCopy({}))
          .expect(byId("code-tab-solver"))
          .toHaveAttribute("aria-pressed", "true")
          .expect(byId("code-solver-view"))
          .toExist()
          .expect(byId("code-input"))
          .toBeAbsent()
          .expect(cls("t-effect"))
          .toExist()
          .expect(cls("t-fork"))
          .toExist()
          .expect(cls("t-fail"))
          .toExist()
          .expect(byId("code-diagnostic"))
          .toHaveText(/^FORKSCRIPT HANDLER/u)
          .expect(byId("code-copy"))
          .toHaveText("Copy")
          .mounted(AttachCopy, CodeEditorMessage.SettledCopy({ status: "failed" }))
          .expect(byId("code-copy"))
          .toHaveText("Copy failed")
          .mounted(AttachCopy, CodeEditorMessage.SettledCopy({ status: "copied" }))
          .expect(byId("code-copy"))
          .toHaveText("Copied")
          .click(byId("code-tab-generator"))
          .expectMount(FollowLine({ file: "generator", line: null }))
          .expectMount(AttachCopy({}))
          .expectMount(AttachEditor({ source: props.source }))
          .expect(byId("code-tab-generator"))
          .toHaveAttribute("aria-pressed", "true")
          .expect(byId("code-input"))
          .toHaveValue(props.source)

          .mounted(AttachEditor, CodeEditorMessage.MovedCaret({ line: 1, column: 13 }))
          .expect(cls("code-caret"))
          .toHaveText(/Ln 1\/\d+, Col 13/u)
          .click(byId("code-tab-generator"))
          .expect(cls("code-caret"))
          .toHaveText(/Ln 1\/\d+, Col 13/u)
      })
    )

    it.effect("keeps Reset enabled when a run failed even if stock text was pasted back", () =>
      Effect.gen(function* checkKeepsResetEnabledWhenARun() {
        const s = yield* HtmlScene.make(CodeEditor, {
          ...props,
          edited: false,
          unsaved: true,
          custom: false,
          failure: { kind: "runtime", message: "TypeError: boom", line: 3 },
        })

        s.expectMount(FollowLine({ file: "generator", line: null }))
          .expectMount(AttachCopy({}))
          .expectMount(AttachEditor({ source: props.source }))
          .click(byId("code-reset"))
          .emitted(CodeEditorEvents.RequestedReset())
      })
    )

    it.effect("highlighter preserves exact source text on multiline templates and block comments", () =>
      Effect.sync(() => {
        const cases = [
          `const label = \`seed \${\n  g.seed\n}\``,
          `const msg = \`a \${x} b \${y\``,
          "/* multi\n * line\n */ const n = 1",
          `g.fail(\`KEY \${spot} lies past the GATE\`, key)`,
        ]

        for (const src of cases) {
          const rendered = highlightLines(src)
            .map((tokens) => tokens.map((t) => t.text).join(""))
            .join("\n")

          assert.strictEqual(rendered, src)
        }
      })
    )
  })
})
