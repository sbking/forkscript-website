import { Router } from "@effect/ui"
import { Story } from "@effect/ui/testing"
import { assert, layer } from "@effect/vitest"
import { Effect } from "effect"

import { ChooseStory } from "#commands/choose-story"
import { CopyBookmark } from "#commands/copy-bookmark"
import { OpenStory } from "#commands/open-story"
import { ProveStory } from "#commands/prove-story"
import { PublishBookmark } from "#commands/publish-bookmark"
import { ReadHash } from "#commands/read-hash"
import { SealStory } from "#commands/seal-story"
import { WriteHash } from "#commands/write-hash"
import { ledgerIsEdited } from "#components/passage-folio"
import { canonicalStoryTypeScript } from "#domain/programs"
import { secretEndingOf } from "#domain/story-catalog"
import { isConclusive, StoryNodeIdSchema } from "#domain/story-types"

import { AppMessageSchema } from "../src/app-message.ts"
import { AppNoDeps, bookmarkHint } from "../src/app.ts"
import type { InitialStage } from "../src/queries/initial-stage.ts"
import { StoryVm } from "../src/services/story-vm.ts"
import { present, drain, routeAt, settle, TestServices } from "./fixtures.ts"

const boot = (url: string, initial: InitialStage) =>
  Effect.gen(function* appStoryStep1() {
    const s = yield* Story.make(AppNoDeps, { route: routeAt(url) })
    s.loaded("initial", initial)
      .expectExact(ReadHash)
      .resolve(ReadHash, AppMessageSchema.CompletedReadHash({ hash: "" }))

    return s
  })

layer(TestServices, { timeout: "300 seconds", excludeTestServices: true })("App story", (it) => {
  it.effect("queues a bookmark before the Beat I session exists", () =>
    Effect.gen(function* bookmarkFirst() {
      const vm = yield* StoryVm

      const s = yield* boot("/", {
        kind: "story",
        story: "glass-ledger",
        ...(yield* Effect.orDie(vm.peekStory("glass-ledger", null))),
        proof: null,
      })

      s.expectExact().send(AppMessageSchema.ClickedBookmarkRibbon()).expectExact(OpenStory)
      yield* settle(s, OpenStory)
      s.expectExact(SealStory)
      yield* settle(s, SealStory)
      yield* settle(s, PublishBookmark)
      yield* settle(s, CopyBookmark)
      yield* settle(s, WriteHash)
      assert.isDefined(s.model.glassBookmark?.token)
      drain(s)
    })
  )

  it.effect("reads The Glass Ledger along two forks of Beat 1, bookmarks a beat, and wakes it", () =>
    Effect.gen(function* appStoryStep2() {
      const vm = yield* StoryVm

      const s = yield* boot("/", {
        kind: "story",
        story: "glass-ledger",
        ...(yield* Effect.orDie(vm.peekStory("glass-ledger", null))),
        proof: null,
      })

      s.expectExact()
      s.send(AppMessageSchema.RequestedChoice({ choice: 0 })).expectExact(OpenStory)
      yield* settle(s, OpenStory)
      s.expectExact(ChooseStory)
      yield* settle(s, ChooseStory)
      const firstChild = present(present(s.model.ledger).nodes[1])
      assert.strictEqual(firstChild.view.kind === "passage" && firstChild.view.passage, "counting")

      s.send(AppMessageSchema.PickedPassage({ id: StoryNodeIdSchema.make(0) }))
      s.send(AppMessageSchema.RequestedChoice({ choice: 1 }))
      yield* settle(s, ChooseStory)
      assert.strictEqual(present(s.model.ledger).nodes.length, 3)
      assert.deepStrictEqual(
        present(s.model.ledger).nodes.map((node) => node.parentId),
        [null, 0, 0]
      )

      s.send(AppMessageSchema.ClickedBookmarkRibbon()).expectExact(SealStory)
      assert.isTrue(s.model.bookmarkOpen)
      yield* settle(s, SealStory)
      yield* settle(s, PublishBookmark)
      yield* settle(s, WriteHash)
      yield* settle(s, CopyBookmark)
      assert.strictEqual(s.model.glassBookmark?.story, "glass-ledger")
      assert.match(s.model.glassBookmark?.href ?? "", /#save=[A-Za-z0-9_-]+&story=glass-ledger$/u)
      assert.isFalse(s.model.ledgerSealing)
      drain(s)
    })
  )

  it.effect(
    "toggles Clean Draft / Broken Draft in Verify mode, catches unreachable ending, and resets cleanly on story switch",
    () =>
      Effect.gen(function* appStoryStep3() {
        const vm = yield* StoryVm

        const s = yield* boot("/?mode=prove", {
          kind: "story",
          story: "glass-ledger",
          ...(yield* Effect.orDie(vm.peekStory("glass-ledger", null))),
          proof: null,
        })

        s.expectExact(ProveStory)
        yield* settle(s, ProveStory)
        assert.strictEqual(Object.keys(present(s.model.proof).report.endings).length, 7)
        assert.isNull(s.model.editorSource)

        s.send(AppMessageSchema.SelectedDraftPreset({ preset: "broken" })).expectExact(ProveStory)
        yield* settle(s, ProveStory)
        assert.strictEqual(Object.keys(present(s.model.proof).report.endings).length, 6)
        assert.isUndefined(present(s.model.proof).report.endings[secretEndingOf("glass-ledger")])
        assert.isNotNull(s.model.editorSource)

        s.send(AppMessageSchema.ChangedRoute({ route: routeAt("/?story=room-4b&mode=prove") }))
        assert.strictEqual(s.model.story, "room-4b")
        assert.isNull(s.model.editorSource)
        assert.isTrue(s.model.proof === null)
        yield* settle(s, ProveStory)
        assert.strictEqual(present(s.model.proof).story, "room-4b")
        assert.strictEqual(Object.keys(present(s.model.proof).report.endings).length, 6)
        assert.isTrue(isConclusive(present(s.model.proof).report))

        s.send(AppMessageSchema.SelectedDraftPreset({ preset: "broken" })).expectExact(ProveStory)
        yield* settle(s, ProveStory)
        assert.strictEqual(Object.keys(present(s.model.proof).report.endings).length, 5)
        assert.isUndefined(present(s.model.proof).report.endings["The Wiretap Flip"])

        s.send(AppMessageSchema.SelectedDraftPreset({ preset: "clean" })).expectExact(ProveStory)
        yield* settle(s, ProveStory)
        assert.strictEqual(Object.keys(present(s.model.proof).report.endings).length, 6)
        s.send(AppMessageSchema.ClickedJumpToEnding({ ending: "The Wiretap Flip" }))
        yield* settle(s, OpenStory)
        yield* settle(s, ChooseStory)
        const active = present(present(s.model.ledger).nodes.find((n) => n.id === present(s.model.ledger).activeId))
        assert.deepStrictEqual(active.view, { kind: "ending", ending: "The Wiretap Flip" })
        drain(s)
      })
  )

  it.effect("opens the Guide and highlights a topic until Escape", () =>
    Effect.gen(function* appStoryStep4() {
      const vm = yield* StoryVm

      const s = yield* boot("/", {
        kind: "story",
        story: "glass-ledger",
        ...(yield* Effect.orDie(vm.peekStory("glass-ledger", null))),
        proof: null,
      })

      s.expectExact()
      assert.isFalse(s.model.explainAll)
      assert.isNull(s.model.openExplain)

      s.send(AppMessageSchema.ToggledExplainAll())
      assert.isTrue(s.model.explainAll)

      s.send(AppMessageSchema.ToggledExplainPopover({ id: "stage" }))
      assert.strictEqual(s.model.openExplain, "stage")

      s.send(AppMessageSchema.PressedEscape())
      assert.isNull(s.model.openExplain)
      assert.isFalse(s.model.explainAll)
      s.send(AppMessageSchema.PressedEscape())
      assert.isFalse(s.model.explainAll)

      s.send(AppMessageSchema.ToggledExplainPopover({ id: "code" }))
      assert.strictEqual(s.model.openExplain, "code")
      s.send(AppMessageSchema.ClosedExplain())
      assert.isNull(s.model.openExplain)
      drain(s)
    })
  )

  it.effect("handles Bookmark at an ending, edited-script bookmarks, lost sessions, and All Demos link", () =>
    Effect.gen(function* appStoryStep5() {
      const vm = yield* StoryVm

      const s = yield* boot("/", {
        kind: "story",
        story: "glass-ledger",
        ...(yield* Effect.orDie(vm.peekStory("glass-ledger", null))),
        proof: null,
      })

      s.expectExact()
      s.send(AppMessageSchema.ClickedDemosLink()).expectExact(Router.Load.make({ href: "/" }))
      s.resolve(Router.Load, "navigated")

      s.send(AppMessageSchema.RequestedChoice({ choice: 1 }))
      yield* settle(s, OpenStory)
      yield* settle(s, ChooseStory)
      s.send(AppMessageSchema.RequestedChoice({ choice: 1 }))
      yield* settle(s, ChooseStory)
      s.send(AppMessageSchema.ClickedBookmarkRibbon()).expectExact()
      assert.isTrue(s.model.bookmarkOpen)
      assert.include(bookmarkHint(s.model, null), "only a paused beat can be bookmarked")

      const dead = present(s.model.ledger).sessionId
      yield* vm.closeSession(dead)
      s.send(AppMessageSchema.PickedPassage({ id: StoryNodeIdSchema.make(0) }))
      s.send(AppMessageSchema.RequestedChoice({ choice: 2 }))
      yield* settle(s, ChooseStory)
      assert.isNull(s.model.ledger)
      assert.isNotNull(s.model.lost)
      s.send(AppMessageSchema.ClickedRestartStory()).expectExact(OpenStory)
      yield* settle(s, OpenStory)
      assert.isNotNull(s.model.ledger)

      const edited = canonicalStoryTypeScript("glass-ledger").replace("Counting Room", "Ledger Room")
      s.send(AppMessageSchema.ChangedRoute({ route: routeAt("/?mode=prove") }))
      yield* settle(s, ProveStory)
      s.send(AppMessageSchema.RequestedProveScript({ source: edited }))
      yield* settle(s, ProveStory)
      s.send(AppMessageSchema.ClickedJumpToEnding({ ending: "The Shattered Vault" }))
      yield* settle(s, OpenStory)
      yield* settle(s, ChooseStory)
      drain(s)
      s.send(AppMessageSchema.ChangedRoute({ route: routeAt("/") }))
      assert.isTrue(ledgerIsEdited(present(s.model.ledger)))
      drain(s)
    })
  )
})
