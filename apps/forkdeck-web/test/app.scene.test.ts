import { Router } from "@effect/ui"
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, describe, layer } from "@effect/vitest"
import { Effect } from "effect"

import { isPlainClick } from "#components/top-rail"
import { solveModeOf } from "#domain/table"

import { OpenSession, SolveNode, StepCard } from "../src/app-commands.ts"
import { Messages } from "../src/app-message.ts"
import { AppNoDeps } from "../src/app.ts"
import { searchOfRoute } from "../src/routes.ts"
import { ForkDeckWebMcp } from "../src/webmcp/forkdeck-webmcp.ts"
import { initialOf, routeAt, settle, tableSoundMount, TestServices, webMcpMount, required } from "./fixtures.ts"

const byClass = Locator.className

const card = (id: string) => Locator.and(byClass("tarot-hand"), Locator.attr("data-card", id))

const button = (name: string) => HtmlLocator.role("button", { name })

const openAt = (url: string) =>
  Effect.gen(function* runOpenAt() {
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

layer(TestServices, { excludeTestServices: true })("App scene", (it) => {
  for (const mode of ["expectimax", "optimal"] as const) {
    it.effect(`prices every card on hover and focus in ${mode}`, () =>
      Effect.gen(function* inspectHand() {
        const s = yield* openAt(`/?mode=${mode}`)
        s.expect(byClass("boss-name"))
          .toHaveText("The Brass Warden")
          .expect(byClass("hp-text"))
          .toHaveText("36 / 36 HP")
          .expect(byClass("hp-hatch"))
          .toExist()
          .expect(byClass("intent"))
          .toHaveAccessibleName("Intent: Strike 18")
          .expect(byClass("tarot-hand"))
          .toHaveCount(5)
          .expect(byClass("tarot-badge"))
          .toHaveCount(4)
          .expect(byClass("relic"))
          .toHaveCount(2)
          .expect(byClass("bead"))
          .toHaveText("Start")
          .expect(byClass("gauge"))
          .toHaveAttributes({ "data-lethal": "100%", "data-enemy-hp": "0" })

        for (const id of ["arc-coil", "strike", "hex", "quick-dagger", "cogwork-fury"]) {
          const uid = required(s.get(card(id)).attrs?.["data-uid"])
          const wins = id === "hex" || id === "cogwork-fury"
          const hp = id === "arc-coil" ? "10" : String(Number(!wins) * 3)
          const expected = { "data-opening": uid, "data-lethal": wins ? "100%" : "0%", "data-enemy-hp": hp }
          s.fire(card(id), "pointerenter").expect(byClass("gauge")).toHaveAttributes(expected)
          s.fire(card(id), "pointerleave").focus(card(id)).expect(byClass("gauge")).toHaveAttributes(expected)
          s.blur(card(id)).expect(byClass("gauge")).toHaveAttributes({ "data-lethal": "100%" })
        }

        s.expectNone()
      })
    )
  }

  it.effect("carries the actual opening damage from the hand into the flight and impact", () =>
    Effect.gen(function* capturePlayedCard() {
      const s = yield* openAt("/?mode=hand")
      s.click(card("strike"))
      yield* settle(s, StepCard)
      s.expect(byClass("tarot-flight"))
        .toHaveText("1StrikeAttackDeal 8 damage.")
        .expect(byClass("popup-damage"))
        .toHaveText("-8")
        .expect(byClass("hp-text"))
        .toHaveText("28 / 36 HP")
    })
  )

  it.effect("follows a saved continuation, forks an alternate move and switches back in one click", () =>
    Effect.gen(function* jumpToBranch() {
      const s = yield* openAt("/?mode=hand")
      s.click(card("hex"))
      yield* settle(s, StepCard)
      s.expect(byClass("pill-vulnerable"))
        .toHaveAccessibleName("Vulnerable 2")
        .expect(byClass("flight"))
        .toExist()
        .expect(byClass("bead"))
        .toHaveCount(2)
        .click(Locator.attr("data-node", "0"))
        .expect(byClass("pill-vulnerable"))
        .toBeAbsent()
        .expect(byClass("flight"))
        .toBeAbsent()
        .click(card("arc-coil"))
      yield* settle(s, StepCard)
      s.expect(byClass("hp-text"))
        .toHaveText("28 / 36 HP")
        .expect(byClass("bead"))
        .toHaveCount(3)
        .expect(byClass("fork"))
        .toHaveAccessibleName("Branch to Hex")
        .expect(byClass("fork-tag"))
        .toHaveText("Fork")
        .click(Locator.attr("data-node", "1"))
        .expect(byClass("hp-text"))
        .toHaveText("36 / 36 HP")
        .expect(byClass("pill-vulnerable"))
        .toExist()
        .expectNone()
        .click(button("Prove Lethal"))
      yield* settle(s, SolveNode)
      s.expect(byClass("gauge")).toHaveAttributes({ "data-lethal": "100%" })
    })
  )
  it.effect("publishes four complete optimal follow-ups for the face-down pile", () =>
    Effect.gen(function* oracleWorlds() {
      const s = yield* openAt("/?puzzle=mirror-oracle&mode=expectimax")
      s.expect(byClass("gauge"))
        .toHaveAttributes({ "data-lethal": "75%", "data-enemy-hp": "0.25" })
        .expect(byClass("world-weight"))
        .toHaveCount(4)
        .expect(byClass("follow-up"))
        .toHaveCount(4)
        .expect(byClass("lethal"))
        .toHaveCount(3)
        .click(button("Step Next"))
      yield* settle(s, StepCard)
      yield* settle(s, SolveNode)
      s.expect(byClass("draw-tree")).toBeAbsent().expect(card("heavy-blade")).toExist()
    })
  )
  it.effect("exposes a compact guide only when asked and opens the drawer separately", () =>
    Effect.gen(function* guideAndCode() {
      const s = yield* openAt("/")
      s.expect(byClass("explain-panel"))
        .toBeAbsent()
        .expect(byClass("rules-popup"))
        .toBeAbsent()
        .mounted(ForkDeckWebMcp, Messages.ToggledExplainTopic({ topic: "code" }))
        .expect(byClass("explain-panel"))
        .toExist()
        .mounted(ForkDeckWebMcp, Messages.ClosedExplain())
        .expect(byClass("explain-panel"))
        .toBeAbsent()
        .click(button("Inspect Code"))
      s.expectNone()
    })
  )
  it.effect("renders the ended state and restores the live hand on reset", () =>
    Effect.gen(function* endAndReset() {
      const s = yield* openAt("/")
      s.click(button("End Turn"))
      yield* settle(s, StepCard)
      s.expect(byClass("outcome"))
        .toExist()
        .expect(byClass("gauge"))
        .toHaveAttributes({ "data-lethal": "0%" })
        .click(button("Reset"))
        .expect(byClass("outcome"))
        .toBeAbsent()
        .expect(byClass("tarot-hand"))
        .toHaveCount(5)
    })
  )
  describe("the way back to the gallery", () => {
    it.effect("loads the gallery's document on a plain click", () =>
      Effect.gen(function* openDemoIndex() {
        const s = yield* openAt("/")
        s.expect(Locator.attr("id", "demos-link"))
          .toHaveAttributes({ href: "/" })
          .expect(Locator.attr("id", "demos-link"))
          .toHaveText("← All Demos← Demos")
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
