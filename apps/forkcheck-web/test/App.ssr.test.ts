import { Router } from "@effect/ui"
import { ssr } from "@effect/ui/html/testing"
import { assert, it } from "@effect/vitest"
import { Effect } from "effect"

// @vitest-environment happy-dom
import { bundledSource } from "#domain/StudioState"

import { App } from "../src/App.ts"
import { AppRoute } from "../src/routes.ts"
import { appAt, cacheScenario, firstScenario, specSelectParsing } from "./fixtures.ts"

// Each page renders on the server and hydrates in a fresh document, under what `entry.server.ts` and
// `entry.client.ts` provide: a Router, and a checker that answers the bundled models with real runs.
const render = ssr(App, Router.props(AppRoute), { budget: "20 seconds" })

it.layer(appAt("/"), { buildPerTest: true, timeout: 120_000 })("App SSR", (it) => {
  it.effect("renders the real verdict on the server and hydrates it without checking again", () =>
    Effect.gen(function* () {
      const result = yield* render
      const status = result.container.querySelector("#status")
      assert.strictEqual(status?.getAttribute("data-status"), "fail")
      assert.match(status?.textContent ?? "", /BUG FOUND · \d+ DECISIONS?/)
      // The editor opens on the model itself: no import on line 1.
      assert.match(result.container.querySelector(".ed-line")?.textContent ?? "", /^export default function /)
      assert.notInclude(result.html, "@forkscript-website/forkcheck-core")
      assert.include(result.html, 'id="copy-replay"')
      // A bounded search: the page never claims every interleaving or every failing path.
      assert.notInclude(result.html, "Checking every interleaving")
      assert.notInclude(result.html, "Showing every failing path")
      // The decision tree is the default tab, and the first; it plays from its own bar, with no playbar over it.
      assert.deepStrictEqual(
        Array.from(result.container.querySelectorAll("[role=tab]"), (tab) => tab.textContent),
        ["Decision Tree", "Swimlane"]
      )
      assert.strictEqual(result.container.querySelector("[role=tab][aria-selected=true]")?.textContent, "Decision Tree")
      assert.deepStrictEqual(
        Array.from(result.container.querySelectorAll("#mobile-switch [data-view]"), (view) =>
          view.getAttribute("data-view")
        ),
        ["tree", "trace", "code"]
      )
      assert.isNotNull(result.container.querySelector("svg.stree-svg"))
      assert.notInclude(result.html, "swim-row")
      assert.isNull(result.container.querySelector("#playbar"))
      assert.strictEqual(result.container.querySelector(".spine-bar #play")?.textContent, "▶Play")
      assert.isNull(result.container.querySelector("#rhythm-grid-btn"))
      assert.strictEqual(result.container.querySelector("#vm-peek-btn")?.textContent, "How it works")
      assert.deepStrictEqual(result.misses, [])
      assert.include(result.adopted, "/App")
      // The client adopted the server's InitialCheck result instead of fetching it.
      assert.isFalse(result.log.some((entry) => entry._tag === "FetchStarted"))
      assert.strictEqual(result.head.title, `${firstScenario.meta.name} · forkcheck`)
      assert.strictEqual(result.head.html.lang, "en")
      assert.deepStrictEqual(result.head.html.data, { "data-theme": "dark" })
    })
  )

  it.effect("hydrates the editor with the model's source in its field", () =>
    Effect.gen(function* () {
      const result = yield* render
      const field = result.container.querySelector("textarea.ed-input")
      assert.instanceOf(field, HTMLTextAreaElement)
      assert.strictEqual(field.value, bundledSource(firstScenario.meta.id, "buggy"))
    })
  )
})

it.layer(appAt("/?tab=swimlane"), { buildPerTest: true, timeout: 120_000 })("App SSR on the swimlane", (it) => {
  it.effect("renders the trace's rows and its playbar on the server, and hydrates them without checking again", () =>
    Effect.gen(function* () {
      const result = yield* render
      assert.strictEqual(result.container.querySelector("#status")?.getAttribute("data-status"), "fail")
      assert.strictEqual(result.container.querySelector("[role=tab][aria-selected=true]")?.textContent, "Swimlane")
      assert.include(result.html, "swim-row")
      assert.isNotNull(result.container.querySelector("#playbar"))
      assert.strictEqual(result.container.querySelector("#play")?.textContent, "▶Play Trace")
      assert.deepStrictEqual(result.misses, [])
      assert.include(result.adopted, "/App")
      assert.isFalse(result.log.some((entry) => entry._tag === "FetchStarted"))
    })
  )
})

it.layer(appAt("/?variant=fixed&tab=tree"), { buildPerTest: true, timeout: 120_000 })(
  "App SSR, fixed variant on the tree",
  (it) => {
    it.effect("renders the passing verdict and the decision tree", () =>
      Effect.gen(function* () {
        const result = yield* render
        assert.strictEqual(result.container.querySelector("#status")?.getAttribute("data-status"), "pass")
        assert.isNotNull(result.container.querySelector("svg.stree-svg"))
        assert.strictEqual(
          result.container.querySelector("[role=tab][aria-selected=true]")?.textContent,
          "Decision Tree"
        )
        assert.deepStrictEqual(result.misses, [])
        assert.include(result.adopted, "/App")
      })
    )
  }
)

it.layer(appAt("/?model=cache-stampede&findAll=true&tab=tree"), { buildPerTest: true, timeout: 120_000 })(
  "App SSR, Find All on the cache race's tree",
  (it) => {
    it.effect(
      "renders the failure heatmap, the tally and the stack pins on the server, and hydrates them as they are",
      () =>
        Effect.gen(function* () {
          // The cache race is the fourth scenario: its `<option selected>` needs spec parsing (see `specSelectParsing`).
          yield* specSelectParsing
          const result = yield* render
          const html = result.html
          assert.strictEqual(result.head.title, `${cacheScenario.meta.name} · forkcheck`)
          assert.strictEqual(result.container.querySelector("#status")?.getAttribute("data-status"), "fail")
          // Every failing path, counted on the server.
          assert.include(html, 'id="status-tally"')
          assert.strictEqual(result.container.querySelector("#status-tally")?.textContent, "2 failing paths · 8 passed")
          assert.include(html, "heat-hot")
          assert.include(html, "heat-badge")
          assert.strictEqual(result.container.querySelector('[data-key=""] .heat-badge')?.textContent, "2✗8✓")
          assert.strictEqual(
            result.container.querySelector('[data-key=""] .heat-badge')?.getAttribute("data-heat-text"),
            "2✗ · 8✓"
          )
          assert.isAbove(result.container.querySelectorAll(".stree-edge.heat-hot").length, 0)
          // The playhead sits on the failing leaf the trace ends at, and the stacks show both actors done there.
          assert.isNotNull(result.container.querySelector('[data-key="0,0,1,1"] .node-playhead'))
          assert.strictEqual(result.container.querySelectorAll("#ed-pins .ed-pin.is-done").length, 2)
          assert.strictEqual(result.container.querySelectorAll("#insp-stacks .stack-card").length, 2)
          // The tree plays from its own bar: no playbar stacks over it.
          assert.isNull(result.container.querySelector("#playbar"))
          assert.strictEqual(result.container.querySelector(".spine-bar #play")?.textContent, "▶Play")
          assert.strictEqual(result.container.querySelector("#find-all")?.getAttribute("aria-checked"), "true")
          // The dialog is closed, so nothing of it is rendered but its trigger.
          assert.isNotNull(result.container.querySelector("#vm-peek-btn"))
          assert.isNull(result.container.querySelector(".peek-popup"))
          assert.deepStrictEqual(result.misses, [])
          assert.include(result.adopted, "/App")
          assert.isFalse(result.log.some((entry) => entry._tag === "FetchStarted"))
        })
    )
  }
)

it.layer(appAt("/nowhere"), { buildPerTest: true })("App SSR, a page that isn't the studio", (it) => {
  it.effect("renders the not-found page with its own title, and checks nothing", () =>
    Effect.gen(function* () {
      const result = yield* render
      assert.strictEqual(result.head.title, "Not found · forkcheck")
      assert.strictEqual(result.container.querySelector("h1")?.textContent, "Nothing here")
      assert.isNull(result.container.querySelector("#workbench"))
      assert.deepStrictEqual(result.misses, [])
      assert.deepStrictEqual(result.commands, [])
    })
  )
})
