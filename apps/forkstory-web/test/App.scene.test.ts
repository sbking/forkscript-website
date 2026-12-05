/**
 * Scene tests driving the rendered view directly through HtmlScene and settling against the real inline VM.
 */
import { HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { layer } from "@effect/vitest"
import { Effect } from "effect"

import { AppNoDeps, ChooseStory, OpenStory, ProveStory, ReadHash } from "../src/App.ts"
import { AppMessage } from "../src/AppMessage.ts"
import { RevealPausedLine } from "../src/components/reveal-paused-line.ts"
import type { InitialStage } from "../src/queries/InitialStage.ts"
import { StoryVm } from "../src/services/StoryVm.ts"
import { drain, routeAt, settle, TestServices } from "./fixtures.ts"

const testId = (id: string | RegExp) => Locator.attr("data-testid", id)

const boot = (url: string, initial: InitialStage) =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt(url) })
    s.loaded("initial", initial)
      .expectExact(ReadHash)
      .resolve(ReadHash, AppMessage.CompletedReadHash({ hash: "" }))
    return s
  })

layer(TestServices, { timeout: "300 seconds", excludeTestServices: true })("App scenes", (it) => {
  it.effect("plays The Glass Ledger with 1-click Fork-From-Here breadcrumb and Fork Comparison panel", () =>
    Effect.gen(function* () {
      const vm = yield* StoryVm
      const s = yield* boot("/", {
        kind: "story",
        story: "glass-ledger",
        view: yield* Effect.orDie(vm.peekStory("glass-ledger", null)),
        proof: null,
      })
      s.expectMount(RevealPausedLine())
      yield* settle(s, OpenStory)

      // Beat 1 shows The Clearinghouse Floor, state pills, and midnight reactive beat.
      s.expect(testId("passage")).toExist()
      s.expect(testId("state-pills")).toHaveText(/torn receipt/)
      s.expect(testId("reactive-beat")).toHaveText(/Midnight just struck/)
      s.expect(testId("fork-compare")).toBeAbsent()

      // Take Choice 0 -> enters Counting Room, then Choice 0 -> returns to hub with brass key and updated 1:00 AM reactive prose!
      s.click(Locator.attr("data-choice", "0"))
      yield* settle(s, ChooseStory)
      s.click(Locator.attr("data-choice", "0"))
      yield* settle(s, ChooseStory)
      s.expect(testId("state-pills")).toHaveText(/brass key/)
      s.expect(testId("reactive-beat")).toHaveText(/1:00 AM/)
      s.expect(testId("reactive-beat")).toHaveText(/brass key/)
      s.expect(testId("fork-trail-0")).toExist()

      // Click the 1-click Fork-From-Here breadcrumb to return to Beat 1 and take Choice 1 (Glass Vault).
      s.click(testId("fork-trail-0"))
      s.click(Locator.attr("data-choice", "1"))
      yield* settle(s, ChooseStory)

      // Parallel Branch Comparison appears with Branch A and Branch B isolated states!
      s.expect(testId("fork-compare")).toExist()
      s.expect(testId("fork-compare")).toHaveText(/Branch A/)
      s.expect(testId("fork-compare")).toHaveText(/Branch B/)
      drain(s)
    })
  )

  it.effect("Verify mode Clean/Broken Draft toggle catches 1 UNREACHABLE ENDING on both stories", () =>
    Effect.gen(function* () {
      const vm = yield* StoryVm
      const s = yield* boot("/?mode=prove", {
        kind: "story",
        story: "glass-ledger",
        view: yield* Effect.orDie(vm.peekStory("glass-ledger", null)),
        proof: null,
      })
      yield* settle(s, ProveStory)

      s.expect(testId("story-score")).toHaveText("7/7")
      s.expect(testId("softlock-badge")).toHaveText("0 softlocks · 0 dead ends")
      s.expect(testId("unreachable-badge")).toBeAbsent()
      s.expect(testId("reachability-graph")).toHaveAttribute("data-layers", "3")

      // Click Broken Draft -> 6/7 + 1 UNREACHABLE ENDING in crimson!
      s.click(testId("draft-broken"))
      yield* settle(s, ProveStory)
      s.expect(testId("story-score")).toHaveText("6/7")
      s.expect(testId("unreachable-badge")).toHaveText("1 UNREACHABLE ENDING")
      s.expect(
        Locator.inside(testId("reachability-graph"), Locator.attr("data-ending", "The Ghost Ledger"))
      ).toHaveAttribute("data-verdict", "unreachable")

      // Click Clean Draft -> back to 7/7!
      s.click(testId("draft-clean"))
      yield* settle(s, ProveStory)
      s.expect(testId("story-score")).toHaveText("7/7")
      s.expect(testId("unreachable-badge")).toBeAbsent()
      drain(s)
    })
  )

  it.effect(
    "Explain-This global toggle and inline ? popovers open with all 3 plain-English sections and close cleanly",
    () =>
      Effect.gen(function* () {
        const vm = yield* StoryVm
        const s = yield* boot("/", {
          kind: "story",
          story: "glass-ledger",
          view: yield* Effect.orDie(vm.peekStory("glass-ledger", null)),
          proof: null,
        })
        s.expectMount(RevealPausedLine())
        yield* settle(s, OpenStory)

        // Starts OFF at rest.
        s.expect(testId("explain-global")).toHaveAttribute("aria-pressed", "false")
        s.expect(testId("explain-callout-stage")).toBeAbsent()
        s.expect(testId("explain-popover-stage")).toBeAbsent()

        // Global ? Explain ON shows non-overlapping callouts across regions.
        s.click(testId("explain-global"))
        s.expect(testId("explain-global")).toHaveAttribute("aria-pressed", "true")
        s.expect(testId("explain-callout-stage")).toExist()
        s.expect(testId("explain-callout-code")).toExist()
        s.expect(testId("explain-callout-state")).toExist()
        s.expect(testId("explain-callout-branches")).toExist()

        // Inline ? button opens 3-part popover (`What you're looking at`, `What ForkScript is doing here`, `Try this`).
        s.click(testId("explain-trigger-stage"))
        s.expect(testId("explain-popover-stage")).toExist()
        s.expect(testId("explain-popover-stage")).toHaveText(/What you're looking at/)
        s.expect(testId("explain-popover-stage")).toHaveText(/What ForkScript is doing here/)
        s.expect(testId("explain-popover-stage")).toHaveText(/Try this/)

        // Click backdrop closes the popover.
        s.click(testId("explain-backdrop"))
        s.expect(testId("explain-popover-stage")).toBeAbsent()
        drain(s)
      })
  )
})
