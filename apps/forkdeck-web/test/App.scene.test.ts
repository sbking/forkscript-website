/**
 * ForkDeck's table as Scenes: the rendered view after each step, with every Command answered by its real work against
 * the inline ForkScript VM.
 */
import { Router } from "@effect/ui"
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, describe, layer } from "@effect/vitest"
import { Effect } from "effect"

import { solveModeOf } from "#domain/Table"
import type { SolveLine } from "#domain/Turn"

import { AppNoDeps, isPlainClick, OpenSession, SolveNode, StepCard } from "../src/App.ts"
import { searchOfRoute } from "../src/routes.ts"
import { initialOf, routeAt, settle, tableSoundMount, TestServices, webMcpMount } from "./fixtures.ts"

const byClass = Locator.className
const card = (id: string) => Locator.and(byClass("tarot-hand"), Locator.attr("data-card", id))
const button = (name: string) => HtmlLocator.role("button", { name })

/** The table at `url`, with its query loaded and its session dealt by the real VM. */
const openAt = (url: string) =>
  Effect.gen(function* () {
    const route = routeAt(url)
    const search = searchOfRoute(route)
    const s = yield* HtmlScene.make(AppNoDeps, { route })
    const initial = yield* initialOf(
      search.puzzle,
      solveModeOf(search.mode),
      search.mode === "hand" ? "exact-lethal" : search.objective
    )
    s.loaded("initial", initial)
    yield* settle(s, OpenSession)
    s.expectMount(yield* webMcpMount(route, initial)).expectMount(yield* tableSoundMount(route, initial))
    return s
  })

layer(TestServices, { timeout: "180 seconds", excludeTestServices: true })("App scene", (it) => {
  describe("the table", () => {
    it.effect("shows the boss, the hand, the relics, and the VM's proof with the order to play it", () =>
      Effect.gen(function* () {
        const s = yield* openAt("/")
        s.expect(byClass("boss-name"))
          .toHaveText("The Brass Warden")
          .expect(byClass("hp-text"))
          .toHaveText("36 / 36 HP")
          // The ribbon says "Exact lethal"; the bar shows the loss as a hatch, without repeating it in words.
          .expect(byClass("hp-loss"))
          .toExist()
          .expect(byClass("projection"))
          .toBeAbsent()
          .expect(byClass("intent"))
          .toHaveAccessibleName("Intent: Strike 18")
          // Intent already says 18 is coming: with no Block and no poison, the plinth doesn't repeat it.
          .expect(byClass("incoming"))
          .toBeAbsent()
          .expect(byClass("tarot-hand"))
          .toHaveCount(5)
          .expect(byClass("tarot-badge"))
          .toHaveCount(4)
          .expect(byClass("verdict"))
          .toHaveText("Exact lethal in 4 plays")
          .expect(byClass("telemetry"))
          .toHaveText(/^\d+ timelines explored · \d+ cached · \d+\.\d ms$/)
          .expect(byClass("medallion"))
          .toHaveCount(1)
          // The relic says its rule beside its name, so 24 + 9 + 3 Poison = 36 can be checked from the table.
          .expect(byClass("relic-name"))
          .toHaveText("Venom Chalice")
          .expect(byClass("relic-short"))
          .toHaveText("0-cost → 3 Poison")
          // Three pile tiles on every puzzle, muted while empty.
          .expect(byClass("pile"))
          .toHaveCount(3)
          .expect(Locator.and(byClass("pile"), byClass("empty")))
          .toHaveCount(3)
          .expect(byClass("energy-orb"))
          .toHaveAttribute("aria-label", "Energy 3 of 3")
          .expect(Locator.attr("data-tab", "lines"))
          .toHaveAttribute("aria-selected", "true")
          .expect(Locator.attr("data-tab", "rules"))
          .toHaveText("Rules & Code")
          .expect(button("Inspect Rules"))
          .toBeAbsent()
          .expect(byClass("puzzle-tab"))
          .toHaveCount(5)
          .expect(Locator.and(byClass("puzzle-tab"), byClass("on")))
          .toHaveAttribute("aria-pressed", "true")
          .expect(button("Step Next"))
          .toBeDisabled(false)
          .expect(byClass("line-card"))
          .toHaveCount(3)
          // The proof under the lines: the engine's own lines that play a card, highlighted.
          .expect(Locator.inside(byClass("proof-card"), byClass("folio-h")))
          .toHaveText("Inside playTurn()")
          .expect(byClass("proof-badge"))
          .toBeAbsent()
          .expect(Locator.inside(byClass("proof-code"), byClass("code-line")))
          .toHaveCount(4)
          .expect(Locator.inside(byClass("proof-code"), Locator.and(byClass("code-line"), byClass("gap"))))
          .toHaveCount(2)
          .expect(Locator.inside(byClass("proof-code"), Locator.and(byClass("code-line"), byClass("perform"))))
          .toHaveCount(1)
        assert.notInclude(Locator.textOf(s.get(byClass("lines"))), "Survives")
        // The badges follow the proved line: Strength and Vulnerable before any hit.
        const first = s.get(Locator.inside(card("hex"), byClass("tarot-badge")))
        const second = s.get(Locator.inside(card("cogwork-fury"), byClass("tarot-badge")))
        assert.sameMembers([Locator.textOf(first), Locator.textOf(second)], ["#1", "#2"])
        s.expect(Locator.inside(card("strike"), byClass("tarot-badge"))).toBeAbsent()
      })
    )

    it.effect("Play by Hand: a card steps the VM, the beads jump back, and a proof answers on request", () =>
      Effect.gen(function* () {
        const s = yield* openAt("/?mode=hand")
        s.expect(byClass("verdict"))
          .toHaveText("Your turn · play a card")
          .expect(byClass("tarot-badge"))
          .toHaveCount(0)
          .expect(byClass("bead"))
          .toHaveCount(1)
          .expect(byClass("hand-log"))
          .toExist()
          .click(card("hex"))
          .expectHas(StepCard)
        yield* settle(s, StepCard)
        s.expect(byClass("bead"))
          .toHaveCount(2)
          .expect(byClass("verdict"))
          .toHaveText("Your turn · click any step to rewind")
          .expect(button("Undo"))
          .toBeDisabled(false)
          .expect(byClass("hand-log-list"))
          .toExist()
          .expect(byClass("pill-vulnerable"))
          .toHaveAccessibleName("Vulnerable 2")
          // Toggling a status pill runs the headless kit Tooltip, so `App.play.test.ts` and `App.story.test.ts` check it.
          .expect(byClass("tarot-hand"))
          .toHaveCount(4)
          .expect(byClass("energy-orb"))
          .toHaveAttribute("aria-label", "Energy 2 of 3")
          .click(card("arc-coil"))
        yield* settle(s, StepCard)
        // Arc Coil on a Vulnerable Warden: 4 hits of 2 × 1.5.
        s.expect(byClass("hp-text"))
          .toHaveText("24 / 36 HP")
          .expect(byClass("bead"))
          .toHaveCount(3)
          // Back to the start: a jump, and the trail past it stays clickable.
          .click(Locator.attr("data-node", "0"))
          .expectNone()
          .expect(Locator.attr("data-node", "0"))
          .toHaveAttribute("aria-current", "step")
          .expect(byClass("bead"))
          .toHaveCount(3)
          .expect(byClass("hp-text"))
          .toHaveText("36 / 36 HP")
          .expect(byClass("tarot-hand"))
          .toHaveCount(5)
          // Z undoes, and at the root there is nothing to undo.
          .fireDocument("keydown", { key: "z" })
          .expect(Locator.attr("data-node", "0"))
          .toHaveAttribute("aria-current", "step")
          .click(Locator.attr("data-node", "1"))
          .click(button("Prove Lethal from Here"))
          .expectHas(SolveNode)
          .expect(byClass("verdict"))
          .toHaveText("Solving from this node…")
        yield* settle(s, SolveNode)
        s.expect(byClass("verdict"))
          .toHaveText("Exact lethal in 3 plays")
          .expect(byClass("tarot-badge"))
          .toHaveCount(3)
          .fireDocument("keydown", { key: "z" })
          .expect(Locator.attr("data-node", "0"))
          .toHaveAttribute("aria-current", "step")
          .expect(byClass("verdict"))
          .toHaveText("Your turn · play a card")
      })
    )

    it.effect("Expectimax on Puzzle V prices every opening over the four unseen draws", () =>
      Effect.gen(function* () {
        const s = yield* openAt("/?puzzle=mirror-oracle&mode=expectimax")
        s.expect(byClass("verdict"))
          .toHaveText("75% lethal probability · 4 draw worlds")
          .expect(byClass("opening"))
          .toHaveCount(3)
          .expect(Locator.inside(Locator.and(byClass("opening"), byClass("best")), byClass("opening-p")))
          .toHaveText("75% lethal")
          .expect(Locator.inside(Locator.and(byClass("opening"), byClass("best")), byClass("opening-card")))
          .toHaveText("Hourglass")
          .expect(byClass("branch"))
          .toHaveCount(4)
          .expect(Locator.and(byClass("branch"), byClass("is-lethal")))
          .toHaveCount(3)
          .expect(byClass("objective-seg"))
          .toExist()
          .expect(Locator.inside(card("hourglass"), byClass("tarot-badge")))
          .toHaveText("#1")
        // After stepping Hourglass, no unseen draw remains on the continuation, so the folio stops claiming a draw split.
        s.click(button("Step Next"))
        yield* settle(s, StepCard)
        yield* settle(s, SolveNode)
        const panelText = Locator.textOf(s.get(byClass("expectimax")))
        assert.include(panelText, "No unseen draws remain on this line.")
        assert.notInclude(panelText, "One branch per face-down card")
        assert.notInclude(panelText, "winning line")
      })
    )

    it.effect("a fatal runner-up line, when picked, says so without claiming every line falls", () =>
      Effect.gen(function* () {
        const initial = yield* initialOf("brass-warden")
        assert.strictEqual(initial.report.mode, "optimal")
        const lines = initial.report.mode === "optimal" ? initial.report.lines : []
        const best = lines[0]!
        // A runner-up that dies: a surviving (here, lethal) line exists above it.
        const fatal: SolveLine = {
          steps: [
            { kind: "play", choice: "c4", card: "quick-dagger" },
            { kind: "end", choice: "end", card: null },
          ],
          outcome: { ...best.outcome, result: "dead", enemyHp: 32, overkill: 0, heroHp: 0, plays: 1 },
        }
        const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt("/") })
        const ranked = {
          ...initial,
          report: initial.report.mode === "optimal" ? { ...initial.report, lines: [best, fatal] } : initial.report,
        }
        s.loaded("initial", ranked)
        yield* settle(s, OpenSession)
        s.expectMount(yield* webMcpMount(routeAt("/"), ranked)).expectMount(
          yield* tableSoundMount(routeAt("/"), ranked)
        )
        const fatalCard = Locator.and(byClass("line-card"), byClass("is-dead"))
        s.expect(byClass("verdict"))
          .toHaveText("Exact lethal in 4 plays")
          .expect(Locator.inside(fatalCard, byClass("line-title")))
          .toHaveText("You fall on this line")
          .click(fatalCard)
          .expect(fatalCard)
          .toHaveAttribute("aria-pressed", "true")
          .expect(byClass("verdict"))
          .toHaveText("Selected line ends with you falling · a surviving line exists")
        assert.notInclude(Locator.textOf(s.get(byClass("ribbon"))), "Every line")
      })
    )

    it.effect("a surviving runner-up says where it leaves the enemy, and Step Next follows it once picked", () =>
      Effect.gen(function* () {
        const s = yield* openAt("/")
        const lineCard = (index: number) =>
          Locator.make(`line card ${index + 1}`, (root) =>
            Locator.all(root, byClass("line-card")).slice(index, index + 1)
          )
        // Line 1 is lethal, so line 2 never claims "No lethal": it says only where it leaves the Warden.
        s.expect(byClass("verdict"))
          .toHaveText("Exact lethal in 4 plays")
          .expect(Locator.inside(lineCard(1), byClass("line-title")))
          .toHaveText("Leaves 3 HP")
        assert.notInclude(Locator.textOf(s.get(byClass("lines"))), "No lethal")
        s.click(lineCard(1))
          .expect(lineCard(1))
          .toHaveAttribute("aria-pressed", "true")
          .expect(byClass("verdict"))
          .toHaveText("Selected line leaves 3 HP")
          // The badges follow the picked line: Hex, then Quick Dagger.
          .expect(Locator.inside(card("hex"), byClass("tarot-badge")))
          .toHaveText("#1")
          .expect(Locator.inside(card("quick-dagger"), byClass("tarot-badge")))
          .toHaveText("#2")
          .click(button("Step Next"))
          .expectHas(StepCard)
        yield* settle(s, StepCard)
        // After Hex, the table still follows line 2: Quick Dagger is next, not Cogwork Fury, before and after the
        // node's own solve lands.
        s.expect(byClass("verdict"))
          .toHaveText("Selected line leaves 3 HP")
          .expect(Locator.inside(card("quick-dagger"), byClass("tarot-badge")))
          .toHaveText("#1")
          .expect(Locator.inside(card("cogwork-fury"), byClass("tarot-badge")))
          .toHaveText("#2")
          .expect(button("Step Next"))
          .toBeDisabled(false)
          .expectHas(SolveNode)
        yield* settle(s, SolveNode)
        s.expect(byClass("verdict"))
          .toHaveText("Selected line leaves 3 HP")
          .expect(Locator.inside(card("quick-dagger"), byClass("tarot-badge")))
          .toHaveText("#1")
      })
    )

    it.effect("Max Damage labels only the top line as Max; runner-ups state their own damage", () =>
      Effect.gen(function* () {
        const s = yield* openAt("/?objective=max-damage")
        const lineCard = (index: number) =>
          Locator.make(`line card ${index + 1}`, (root) =>
            Locator.all(root, byClass("line-card")).slice(index, index + 1)
          )
        s.expect(byClass("verdict"))
          .toHaveText("Max damage: 36 · lethal")
          .expect(Locator.inside(lineCard(0), byClass("line-title")))
          .toHaveText("Max damage: 36 · lethal")
          .expect(Locator.inside(lineCard(1), byClass("line-title")))
          .toHaveText("33 damage")
          .click(lineCard(1))
          .expect(byClass("verdict"))
          .toHaveText("Selected line: 33 damage")
      })
    )

    // Opening the dialog runs the headless kit Dialog, so the Play (`App.play.test.ts`) clicks it through.
    it.effect("the proof card offers the whole engine as a dialog, and the rail no longer competes with it", () =>
      Effect.gen(function* () {
        const s = yield* openAt("/")
        s.expect(button("Full source →"))
          .toHaveAttributes({ "aria-haspopup": "dialog", "aria-keyshortcuts": "I" })
          .expect(byClass("rules-btn"))
          .toBeAbsent()
          .expect(byClass("telemetry-card"))
          .toBeAbsent()
      })
    )

    it.effect(
      "when lethal poison will finish the boss before its attack, neither the hero plinth nor the intent tooltip forecasts an attack, and ending the turn clears intent and hand-mode prompt truthfully",
      () =>
        Effect.gen(function* () {
          const s = yield* openAt("/?mode=hand")
          for (const id of ["hex", "cogwork-fury", "arc-coil", "quick-dagger"] as const) {
            s.click(card(id))
            yield* settle(s, StepCard)
          }
          s.expect(byClass("hp-text"))
            .toHaveText("3 / 36 HP")
            .expect(byClass("pill-poison"))
            .toHaveAccessibleName("Poison 3")
            .expect(byClass("verdict"))
            .toHaveText("No playable cards · end your turn")
            .expect(byClass("incoming"))
            .toHaveText("Poison ticks 3 first · falls before attacking")
            .expect(Locator.and(byClass("incoming"), byClass("danger")))
            .toBeAbsent()
          const tipsBefore = s.all(byClass("tip")).map(Locator.textOf).join("\n")
          assert.include(tipsBefore, "3 Poison ticks first and finishes it before it can attack")
          assert.notInclude(tipsBefore, "attacks for 18 when your turn ends")
          s.click(button("End Turn"))
          yield* settle(s, StepCard)
          s.expect(byClass("verdict")).toHaveText("The Brass Warden falls at exactly 0 HP")
          const tipsAfter = s.all(byClass("tip")).map(Locator.textOf).join("\n")
          assert.include(tipsAfter, "The Brass Warden has fallen and never attacked.")
          assert.notInclude(tipsAfter, "attacks for 18 when your turn ends")
        })
    )

    it.effect(
      "mid-card Thorns death reports falling before the boss could attack, and loss copy matches the active mode",
      () =>
        Effect.gen(function* () {
          const s = yield* openAt("/?puzzle=thorned-automaton&mode=optimal")
          s.click(card("arc-coil"))
          yield* settle(s, StepCard)
          s.click(card("strike"))
          yield* settle(s, StepCard)
          s.expect(byClass("verdict")).toHaveText("You fall · reset the turn to try another line")
          const tips = s.all(byClass("tip")).map(Locator.textOf).join("\n")
          assert.include(tips, "You fell before The Thorned Automaton could attack (20 damage taken).")
          assert.notInclude(tips, "resolved its turn")
        })
    )

    it.effect("a page that isn't a table says so and deals nothing", () =>
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt("/nowhere") })
        s.expectMount(yield* webMcpMount(routeAt("/nowhere"), undefined))
          .expectMount(yield* tableSoundMount(routeAt("/nowhere"), undefined))
          .expectNone()
          .expect(Locator.tag("h1"))
          .toHaveText("No table here")
          .expect(HtmlLocator.role("link", { name: "Back to Puzzle I" }))
          .toHaveAttribute("href", "/")
          .expect(byClass("arena"))
          .toBeAbsent()
      })
    )

    it.effect("global ? Explain toggle lights up non-overlapping callouts and Esc closes it", () =>
      Effect.gen(function* () {
        const s = yield* openAt("/")
        s.expect(byClass("explain-callout"))
          .toHaveCount(0)
          .expect(byClass("explain-banner"))
          .toBeAbsent()
          .expect(byClass("explain-toggle"))
          .toHaveAttribute("aria-pressed", "false")
          .click(byClass("explain-toggle"))
          .expect(byClass("explain-toggle"))
          .toHaveAttribute("aria-pressed", "true")
          .expect(byClass("explain-banner"))
          .toExist()
          .expect(byClass("explain-callout"))
          .toHaveCount(4)
          .fireDocument("keydown", { key: "Escape" })
          .expect(byClass("explain-callout"))
          .toHaveCount(0)
          .expect(byClass("explain-banner"))
          .toBeAbsent()
          .expect(byClass("explain-toggle"))
          .toHaveAttribute("aria-pressed", "false")
      })
    )

    it.effect("inline ? Explain buttons open rich popovers and click-outside or Esc closes them", () =>
      Effect.gen(function* () {
        const s = yield* openAt("/")
        for (const topic of ["arena", "modes", "folio", "code"] as const) {
          s.click(Locator.attr("data-explain-trigger", topic))
            .expect(Locator.attr("data-explain-popover", topic))
            .toExist()
            .expect(byClass("explain-backdrop"))
            .toExist()
          const popText = Locator.textOf(s.get(Locator.attr("data-explain-popover", topic)))
          assert.include(popText, "What you're looking at")
          assert.include(popText, "What ForkScript is doing here")
          assert.include(popText, "Try this")
          assert.notMatch(popText, /\bplain\b/i)
          s.click(byClass("explain-backdrop"))
            .expect(byClass("explain-popover"))
            .toBeAbsent()
            .expect(byClass("explain-backdrop"))
            .toBeAbsent()
        }
        s.click(Locator.attr("data-explain-trigger", "arena"))
          .expect(Locator.attr("data-explain-popover", "arena"))
          .toExist()
          .fireDocument("keydown", { key: "Escape" })
          .expect(byClass("explain-popover"))
          .toBeAbsent()
      })
    )

    it.effect("card plays trigger flight animation overlays, impact popups, and pile pulses, cleared on undo", () =>
      Effect.gen(function* () {
        const s = yield* openAt("/?puzzle=thorned-automaton&mode=hand")
        s.expect(byClass("flight-stage")).toBeAbsent()
        // Venom Flask applies +5 Poison and goes to Discard.
        s.click(card("venom-flask"))
        yield* settle(s, StepCard)
        s.expect(byClass("flight-stage"))
          .toHaveAttributes({ "data-fx-card": "venom-flask", "data-fx-dest": "discard" })
          .expect(byClass("fx-popups-enemy"))
          .toHaveText(/\+5 Poison/)
          .expect(Locator.and(byClass("pile-discard"), byClass("fx-pulse")))
          .toExist()
        // Catalyst doubles Poison, exhausts, and triggers Aegis Brooch (+6 Block, -4 damage).
        s.click(card("catalyst"))
        yield* settle(s, StepCard)
        s.expect(byClass("flight-stage"))
          .toHaveAttributes({ "data-fx-card": "catalyst", "data-fx-dest": "exhaust" })
          .expect(byClass("fx-popups-enemy"))
          .toHaveText(/2× Poison!/)
          .expect(byClass("fx-popups-hero"))
          .toHaveText(/\+6 Block/)
          .expect(byClass("fx-popups-hero"))
          .toHaveText(/Aegis Brooch!/)
          .expect(Locator.and(byClass("pile-exhaust"), byClass("fx-pulse")))
          .toExist()
        // Undo clears active animation state cleanly.
        s.click(button("Undo")).expect(byClass("flight-stage")).toBeAbsent().expect(byClass("fx-popups")).toBeAbsent()
      })
    )
  })

  describe("the way back to the gallery", () => {
    it.effect("loads the gallery's document on a plain click", () =>
      Effect.gen(function* () {
        const s = yield* openAt("/")
        s.expect(Locator.attr("id", "demos-link"))
          .toHaveAttributes({ href: "/", "aria-label": "All 10 Demos" })
          .expect(Locator.attr("id", "demos-link"))
          .toHaveText("←All 10 DemosDemos")
          // A plain click leaves the app: a full document load of the site's root, not a route of this one.
          .click(Locator.attr("id", "demos-link"))
          .expectExact(Router.Load.make({ href: "/" }))
          .resolve(Router.Load, "navigated")
      })
    )

    it("leaves a modified or middle click to the browser, so it opens the gallery in a new tab or window", () => {
      const plain = {
        button: 0,
        x: 0,
        y: 0,
        shift: false,
        ctrl: false,
        alt: false,
        meta: false,
        pointerId: 1,
        pointerType: "mouse" as const,
      }
      assert.isTrue(isPlainClick(plain))
      for (const modified of [
        { meta: true },
        { ctrl: true },
        { shift: true },
        { alt: true },
        { button: 1 },
        { button: 2 },
      ]) {
        assert.isFalse(isPlainClick({ ...plain, ...modified }), JSON.stringify(modified))
      }
    })
  })
})
