import { Router } from "@effect/ui"
import { ssr } from "@effect/ui/html/testing"
import { TestHost } from "@effect/ui/testing"
import { assert, layer } from "@effect/vitest"
import { Effect, Layer } from "effect"

import { App } from "../src/app.ts"
import { AppRouteSchema } from "../src/routes.ts"
import { Bookmarks } from "../src/services/bookmarks.ts"
import { StoryVmInline } from "../src/services/inline-story-vm.ts"
import { StoryVm } from "../src/services/story-vm.ts"

const prepare = Effect.gen(function* appSsrStep1() {
  const vm = yield* StoryVm
  const glassView = yield* vm.peekStory("glass-ledger", null)
  const glassProof = yield* vm.proveStory("glass-ledger", null)
  const roomView = yield* vm.peekStory("room-4b", null)
  const roomProof = yield* vm.proveStory("room-4b", null)

  return { glassView, glassProof, roomView, roomProof }
}).pipe(Effect.provide(StoryVmInline), Effect.orDie)

type Prepared = Effect.Success<typeof prepare>

const preparedVm = (prepared: Prepared) =>
  Layer.effect(
    StoryVm,
    Effect.gen(function* appSsrStep2() {
      const inline = yield* StoryVm

      return StoryVm.of({
        ...inline,
        peekStory: (story, token) =>
          token === null
            ? Effect.succeed(story === "glass-ledger" ? prepared.glassView : prepared.roomView)
            : inline.peekStory(story, token),
        proveStory: (story, source) =>
          source === null
            ? Effect.succeed(story === "glass-ledger" ? prepared.glassProof : prepared.roomProof)
            : inline.proveStory(story, source),
      })
    })
  ).pipe(Layer.provide(StoryVmInline))

const pageAt = (url: string) =>
  Layer.unwrap(
    prepare.pipe(
      Effect.map((prepared) =>
        Layer.mergeAll(
          Router.memory({ routes: AppRouteSchema, url }),
          preparedVm(prepared),
          Bookmarks.layerMemory()
        ).pipe(Layer.provideMerge(TestHost.layer()))
      )
    )
  )

const render = Effect.gen(function* renderWithMeter() {
  const inline = yield* StoryVm
  const calls = { openStory: 0, peekStory: 0, proveStory: 0 }
  let phase = 0

  const props = Router.props(AppRouteSchema).pipe(
    Effect.tap(() =>
      Effect.sync(() => {
        phase += 1
      })
    )
  )

  const metered = StoryVm.of({
    ...inline,
    openStory: (...args) => {
      if (phase > 1) {
        calls.openStory += 1
      }

      return inline.openStory(...args)
    },
    peekStory: (...args) => {
      if (phase > 1) {
        calls.peekStory += 1
      }

      return inline.peekStory(...args)
    },
    proveStory: (...args) => {
      if (phase > 1) {
        calls.proveStory += 1
      }

      return inline.proveStory(...args)
    },
  })

  const instrumented = Layer.succeed(StoryVm, metered)
  const page = yield* ssr(App, props, { budget: "20 seconds" }).pipe(Effect.provide(instrumented))
  yield* TestHost.settle
  assert.strictEqual(phase, 2)
  assert.deepStrictEqual(calls, { openStory: 0, peekStory: 0, proveStory: 0 })

  return page
})

layer(pageAt("/"), { buildPerTest: true, timeout: "120 seconds" })("App SSR at / (Story I: The Glass Ledger)", (it) => {
  it.effect(
    "renders The Glass Ledger by default with no Line 14 references, Guide closed at rest, and hydrates cleanly",
    () =>
      Effect.gen(function* appSsrStep3() {
        const result = yield* render
        const { html } = result
        assert.include(html, "ForkStory")
        assert.include(html, "I.</span>")
        assert.include(html, "Glass Ledger")
        assert.include(html, "II.</span> Room 4B")
        assert.notInclude(html, "Line 14")
        assert.include(html, "The Clearinghouse Floor")
        assert.match(html, /paused at line \d+/u)
        assert.isDefined(result.root.model()?.opening?.askLine)
        assert.include(html, "Enter the Counting Room")
        assert.include(html, "Call Stack &amp; Locals")
        assert.include(html, "Timeline &amp; Forks")
        assert.include(html, 'data-testid="guide"')
        assert.notInclude(html, 'data-testid="explain-callout-stage"')
        assert.strictEqual(result.head.title, "The Glass Ledger · ForkStory")
        assert.deepStrictEqual(result.misses, [])
        assert.include(result.adopted, "/App")
        assert.strictEqual(result.container.querySelector<HTMLElement>(".app")?.dataset.story, "glass-ledger")
        assert.isFalse(result.container.querySelector('[data-tab="room-4b"]')?.hasAttribute("disabled") ?? true)
        assert.isFalse(result.container.querySelector('[data-testid="guide"]')?.hasAttribute("disabled") ?? true)
      })
  )
})

layer(pageAt("/?story=room-4b"), { buildPerTest: true, timeout: "120 seconds" })(
  "App SSR at ?story=room-4b (Story II: Room 4B)",
  (it) => {
    it.effect("renders Room 4B's opening interrogation beat, state pills, and code margin", () =>
      Effect.gen(function* appSsrStep4() {
        const result = yield* render
        assert.include(result.html, "Opening Move")
        assert.include(result.html, "Mara Vance")
        assert.include(result.html, "room-4b.ts")
        assert.include(result.html, "Wheel in the vault monitor")
        assert.strictEqual(result.head.title, "Room 4B · ForkStory")
        assert.deepStrictEqual(result.misses, [])
        assert.strictEqual(result.container.querySelector<HTMLElement>(".app")?.dataset.story, "room-4b")
      })
    )
  }
)

layer(pageAt("/?mode=prove"), { buildPerTest: true, timeout: "120 seconds" })(
  "App SSR at ?mode=prove (Verify Narrative QA)",
  (it) => {
    it.effect(
      "renders 7/7 endings reachable, 0 softlocks badge, Clean/Broken draft toggle, layered graph, and editor",
      () =>
        Effect.gen(function* appSsrStep5() {
          const result = yield* render
          assert.match(result.html, /data-testid="story-score"[^>]*>7\/7</u)
          assert.include(result.html, "0 softlocks")
          assert.isNotNull(result.root.model()?.proof)
          assert.include(result.html, "Clean Draft")
          assert.include(result.html, "Broken Draft")
          assert.match(result.html, /<svg[^>]*class="graph"/u)
          assert.include(result.html, 'data-layers="3"')
          assert.include(result.html, "Replay path →")
          assert.include(result.html, "function glassLedger(story: Story): string {")
          assert.strictEqual(result.head.title, "The Glass Ledger · Verify · ForkStory")
          assert.deepStrictEqual(result.misses, [])
          const editor = result.container.querySelector("textarea.editor-input")
          assert.isTrue(editor instanceof HTMLTextAreaElement && editor.value.startsWith("function glassLedger("))
        })
    )
  }
)

layer(pageAt("/?story=room-4b&mode=prove"), { buildPerTest: true, timeout: "120 seconds" })(
  "App SSR at ?story=room-4b&mode=prove",
  (it) => {
    it.effect("renders Room 4B's 6/6 verified endings, 5-layer DAG graph, and room4b editor", () =>
      Effect.gen(function* appSsrStep6() {
        const result = yield* render
        assert.match(result.html, /data-testid="story-score"[^>]*>6\/6</u)
        assert.include(result.html, 'data-layers="5"')
        assert.include(result.html, "The Wiretap Flip")
        assert.include(result.html, "Full Confession on Tape")
        assert.include(result.html, "function room4b(story: Story): string {")
        assert.strictEqual(result.head.title, "Room 4B · Verify · ForkStory")
        assert.deepStrictEqual(result.misses, [])
      })
    )
  }
)

layer(pageAt("/missing"), { buildPerTest: true, timeout: "120 seconds" })("App SSR at an unknown path", (it) => {
  it.effect("renders the not-found page", () =>
    Effect.gen(function* appSsrStep7() {
      const result = yield* render
      assert.include(result.html, "This page was never written.")
      assert.strictEqual(result.head.title, "Not found · ForkStory")
      assert.deepStrictEqual(result.misses, [])
      assert.strictEqual(result.container.querySelector<HTMLElement>(".app")?.dataset.route, "NotFound")
    })
  )
})
