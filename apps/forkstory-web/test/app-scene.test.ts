import { HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { layer } from "@effect/vitest"
import { Effect } from "effect"

import { ChooseStory } from "#commands/choose-story"
import { OpenStory } from "#commands/open-story"
import { ProveStory } from "#commands/prove-story"
import { ReadHash } from "#commands/read-hash"
import { StoryNodeIdSchema } from "#domain/story-types"
import { FolioAudio } from "#services/folio-audio"

import { AppMessageSchema } from "../src/app-message.ts"
import { AppNoDeps } from "../src/app.ts"
import { RevealPausedLine } from "../src/components/reveal-paused-line.ts"
import type { InitialStage } from "../src/queries/initial-stage.ts"
import { StoryVm } from "../src/services/story-vm.ts"
import { drain, present, routeAt, settle, TestServices } from "./fixtures.ts"

const testId = (id: string | RegExp) => Locator.attr("data-testid", id)

const boot = (url: string, initial: InitialStage) =>
  Effect.gen(function* appSceneStep1() {
    const s = yield* HtmlScene.make(AppNoDeps, { route: routeAt(url) })
    s.loaded("initial", initial)
      .expectExact(ReadHash)
      .resolve(ReadHash, AppMessageSchema.CompletedReadHash({ hash: "" }))

    return s
  })

layer(TestServices, { timeout: "300 seconds", excludeTestServices: true })("App scenes", (it) => {
  it.effect("plays The Glass Ledger with 1-click Fork-From-Here breadcrumb and Fork Comparison panel", () =>
    Effect.gen(function* appSceneStep2() {
      const vm = yield* StoryVm

      const s = yield* boot("/", {
        kind: "story",
        story: "glass-ledger",
        ...(yield* Effect.orDie(vm.peekStory("glass-ledger", null))),
        proof: null,
      })

      s.expectMount(FolioAudio({ muted: false, ending: false, completions: 0 }))
      s.expectMount(RevealPausedLine())
      s.expectExact()

      s.expect(testId("passage")).toExist()
      s.expect(testId("state-pills")).toHaveText(/torn receipt/u)
      s.expect(testId("reactive-beat")).toHaveText(/Midnight just struck/u)
      s.expect(testId("fork-compare")).toBeAbsent()

      s.click(Locator.attr("data-choice", "0"))
      yield* settle(s, OpenStory)
      yield* settle(s, ChooseStory)
      s.click(Locator.attr("data-choice", "0"))
      yield* settle(s, ChooseStory)
      s.expect(testId("state-pills")).toHaveText(/brass key/u)
      s.expect(testId("reactive-beat")).toHaveText(/1:00 AM/u)
      s.expect(testId("reactive-beat")).toHaveText(/brass key/u)
      s.expect(testId("fork-trail-0")).toExist()

      s.click(testId("fork-trail-0"))
      s.click(Locator.attr("data-choice", "1"))
      yield* settle(s, ChooseStory)

      s.expect(testId("fork-compare")).toExist()
      s.expect(testId("fork-compare")).toHaveText(/Branch A/u)
      s.expect(testId("fork-compare")).toHaveText(/Branch B/u)
      drain(s)
    })
  )

  for (const [story, path, entry, helper, passage] of [
    ["glass-ledger", [1], "glassLedger(story)", "crackVaultLatch(story, hasKey, quietApproach)", "vault-latch"],
    ["room-4b", [2, 0], "room4b(story)", "pressContradiction(story, anchor)", "contradiction"],
  ] as const) {
    it.effect(`restores the ${passage} helper only for a canonical bookmark`, () =>
      Effect.gen(function* restoreNestedBeat() {
        const vm = yield* StoryVm
        const { sessionId } = yield* vm.openStory(story, null, null)
        const nodes = yield* vm.pathStory(sessionId, StoryNodeIdSchema.make(0), path)
        const { token } = yield* vm.sealStory(sessionId, present(nodes.at(-1)).id)
        yield* vm.closeSession(sessionId)
        const peek = yield* vm.peekStory(story, token)

        for (const edited of [false, true]) {
          const s = yield* boot(`/?story=${story}&save=${token}${edited ? "&edited=1" : ""}`, {
            kind: "story",
            story,
            ...peek,
            askLine: null,
            proof: null,
          })

          const frames = `${entry}${edited ? "" : helper}story.ask("${passage}")`

          s.expectMount(FolioAudio({ muted: false, ending: false, completions: 0 }))
          s.expect(Locator.className("frames")).toHaveText(frames)
          yield* settle(s, OpenStory)
          s.expect(Locator.className("frames")).toHaveText(frames)
          drain(s)
        }
      })
    )
  }

  it.effect("Verify mode Clean/Broken Draft toggle catches 1 unreachable ending on both stories", () =>
    Effect.gen(function* appSceneStep3() {
      const vm = yield* StoryVm

      const s = yield* boot("/?mode=prove", {
        kind: "story",
        story: "glass-ledger",
        ...(yield* Effect.orDie(vm.peekStory("glass-ledger", null))),
        proof: null,
      })

      yield* settle(s, ProveStory)
      s.expectMount(FolioAudio({ muted: false, ending: false, completions: 1 }))

      s.expect(testId("story-score")).toHaveText("7/7")
      s.expect(testId("softlock-badge")).toHaveText("0 softlocks")
      s.expect(testId("unreachable-badge")).toBeAbsent()
      s.expect(testId("reachability-graph")).toHaveAttribute("data-layers", "3")

      s.click(testId("draft-broken"))
      yield* settle(s, ProveStory)
      s.expectMount(FolioAudio({ muted: false, ending: false, completions: 2 }))
      s.expect(testId("story-score")).toHaveText("6/7")
      s.expect(testId("unreachable-badge")).toHaveText("1 unreachable ending")
      s.expect(
        Locator.inside(testId("reachability-graph"), Locator.attr("data-ending", "The Ghost Ledger"))
      ).toHaveAttribute("data-verdict", "unreachable")

      s.click(testId("draft-clean"))
      yield* settle(s, ProveStory)
      s.expectMount(FolioAudio({ muted: false, ending: false, completions: 3 }))
      s.expect(testId("story-score")).toHaveText("7/7")
      s.expect(testId("unreachable-badge")).toBeAbsent()
      drain(s)
    })
  )

  it.effect("the single Guide opens in Read mode with a drawer close control", () =>
    Effect.gen(function* appSceneStep4() {
      const vm = yield* StoryVm

      const s = yield* boot("/", {
        kind: "story",
        story: "glass-ledger",
        ...(yield* Effect.orDie(vm.peekStory("glass-ledger", null))),
        proof: null,
      })

      s.expectMount(FolioAudio({ muted: false, ending: false, completions: 0 }))
      s.expectMount(RevealPausedLine())
      s.expectExact()

      s.expect(testId("guide")).toHaveAttribute("aria-expanded", "false")
      s.click(testId("guide"))
      s.expect(testId("guide")).toHaveAttribute("aria-expanded", "true")
      s.expect(testId("guide-drawer")).toExist()
      s.expect(testId("guide-code")).toHaveText(/Live Story Script/u)
      s.expect(testId("guide-state")).toHaveText(/Copy-on-Write/u)
      s.expect(testId("close-guide")).toExist()
      drain(s)
    })
  )
})
