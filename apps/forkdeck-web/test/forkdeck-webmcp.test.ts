import { Router } from "@effect/ui"
import { HtmlPlay } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import type { TestHost } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { registerWebMcpToolsScoped, webMcpInspector } from "@forkscript-website/forkscript-runtime/webmcp"
import type { WebMcpToolInput, WebMcpToolResult } from "@forkscript-website/forkscript-runtime/webmcp"
import { Effect } from "effect"

import { DeckVm } from "#services/deck-vm"

import { tableSnapshot } from "../src/app-analysis.ts"
import { App } from "../src/app.ts"
import { AppRoutes } from "../src/routes.ts"
import { forkDeckTools, ForkDeckWebMcp } from "../src/webmcp/forkdeck-webmcp.ts"
import type { ForkDeckBridge } from "../src/webmcp/forkdeck-webmcp.ts"
import { appAt, settleGuest } from "./fixtures.ts"

const textOf = (result: WebMcpToolResult) => result.content.map((part) => part.text).join("")

const present = <A>(value: A | undefined, what: string): A => {
  if (value === undefined) {
    throw new Error(`expected ${what}`)
  }

  return value
}

const play = HtmlPlay.make(App, Router.props(AppRoutes))

const byClass = Locator.className

it.layer(appAt("/?mode=optimal"), { buildPerTest: true })("ForkDeck WebMCP, mounted", (test) => {
  test.effect("drives the live table through the mount: a real card flight, the guide, undo and a mode switch", () =>
    Effect.gen(function* drivesLiveTable() {
      const p = yield* play
      yield* settleGuest(p.root)
      const services = yield* Effect.context<TestHost.TestHost>()
      const vm = yield* DeckVm
      const initial = yield* vm.initial("brass-warden", "optimal", "exact-lethal")
      const read = Effect.sync(() => tableSnapshot(present(p.root.model(), "the App model"), initial, false))

      const bridge: ForkDeckBridge = {
        read,
        send: (message) =>
          Effect.andThen(
            Effect.orDie(p.mounted(ForkDeckWebMcp, message)),
            Effect.andThen(Effect.orDie(settleGuest(p.root).pipe(Effect.provide(services))), read)
          ),
      }

      yield* p.expectMount(ForkDeckWebMcp({ snapshot: yield* read }))

      yield* registerWebMcpToolsScoped(forkDeckTools(bridge))
      const inspector = present(webMcpInspector(), "the WebMCP inspector")
      const call = (name: string, input: WebMcpToolInput = {}) => Effect.promise(() => inspector.callTool(name, input))
      assert.deepStrictEqual(
        inspector.listTools().map((tool) => tool.name),
        [
          "forkdeck_get_state",
          "forkdeck_select_puzzle",
          "forkdeck_set_mode",
          "forkdeck_play_card",
          "forkdeck_step_solver",
          "forkdeck_toggle_explain",
        ]
      )
      assert.isTrue(inspector.listTools()[0]?.annotations?.readOnlyHint)
      const start = yield* call("forkdeck_get_state")
      assert.match(textOf(start), /"handSummary"/u)
      assert.match(textOf(start), /"openings":\[/u)
      assert.isTrue((yield* call("forkdeck_step_solver", { line: 99 })).isError)

      for (const choice of [{ card: "not a card" }, { index: -1 }, { index: 8 }, { mistake: true }]) {
        const rejected = yield* call("forkdeck_play_card", choice)
        assert.isTrue(rejected.isError)
      }

      assert.isTrue((yield* call("forkdeck_select_puzzle", { puzzle: "missing" })).isError)
      assert.isTrue((yield* call("forkdeck_set_mode", { mode: "unsupported" })).isError)

      assert.match(textOf(start), /"verdict":"Exact lethal in 4 plays"/u)

      const played = yield* call("forkdeck_play_card", { card: "Arc Coil" })

      assert.isUndefined(played.isError)
      assert.match(textOf(played), /"played":"Arc Coil"/u)
      yield* p.expect(byClass("tarot-hand")).toHaveCount(4)
      yield* p.expect(byClass("hp-text")).toHaveText("28 / 36 HP")
      yield* p.expect(byClass("flight")).toExist()

      yield* call("forkdeck_toggle_explain")
      yield* p.expect(byClass("explain-panel")).toExist()
      yield* call("forkdeck_toggle_explain", { open: false })
      yield* p.expect(byClass("explain-panel")).toBeAbsent()

      const undone = yield* call("forkdeck_play_card", { action: "undo" })

      assert.isUndefined(undone.isError)
      yield* p.expect(byClass("hp-text")).toHaveText("36 / 36 HP")
      yield* p.expect(byClass("tarot-hand")).toHaveCount(5)

      const moved = yield* call("forkdeck_set_mode", { mode: "play" })
      const refused = yield* call("forkdeck_step_solver")

      assert.match(textOf(moved), /"mode":"Play by Hand"/u)
      yield* p.expect(Locator.attr("data-mode", "hand")).toExist()
      assert.isTrue(refused.isError)
      yield* call("forkdeck_set_mode", { mode: "optimal" })
      const result = yield* call("forkdeck_step_solver")
      assert.isUndefined(result.isError)
      yield* p.expect(byClass("tarot-hand")).toHaveCount(4)
      yield* call("forkdeck_select_puzzle", { puzzle: "II" })
      yield* p.expect(byClass("boss-name")).toHaveText("The Gilded Sentinel")
    })
  )
})
