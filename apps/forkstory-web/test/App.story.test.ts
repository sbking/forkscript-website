/**
 * App state-machine stories: messages in, Model and Commands out, settled against the real inline ForkScript VM.
 */
import { Router } from "@effect/ui"
import { Story } from "@effect/ui/testing"
import { assert, layer } from "@effect/vitest"
import { Effect } from "effect"

import { ledgerIsEdited } from "#components/LedgerStages"
import { isConclusive, secretEndingOf, StoryNodeId } from "#domain/GlassLedger"
import { canonicalStoryTypeScript } from "#domain/Programs"

import {
  AppNoDeps,
  bookmarkHint,
  ChooseStory,
  CopyBookmark,
  OpenStory,
  ProveStory,
  PublishBookmark,
  ReadHash,
  SealStory,
  WriteHash,
} from "../src/App.ts"
import { AppMessage } from "../src/AppMessage.ts"
import type { InitialStage } from "../src/queries/InitialStage.ts"
import { StoryVm } from "../src/services/StoryVm.ts"
import { drain, routeAt, settle, TestServices } from "./fixtures.ts"

const boot = (url: string, initial: InitialStage) =>
  Effect.gen(function* () {
    const s = yield* Story.make(AppNoDeps, { route: routeAt(url) })
    s.loaded("initial", initial)
      .expectExact(ReadHash)
      .resolve(ReadHash, AppMessage.CompletedReadHash({ hash: "" }))
    return s
  })

layer(TestServices, { timeout: "300 seconds", excludeTestServices: true })("App story", (it) => {
  it.effect("reads The Glass Ledger along two forks of Beat 1, bookmarks a beat, and wakes it", () =>
    Effect.gen(function* () {
      const vm = yield* StoryVm
      const s = yield* boot("/", {
        kind: "story",
        story: "glass-ledger",
        view: yield* Effect.orDie(vm.peekStory("glass-ledger", null)),
        proof: null,
      })
      s.expectExact(OpenStory)
      yield* settle(s, OpenStory)

      // Choice 0 enters the Counting Room wing.
      s.send(AppMessage.RequestedChoice({ choice: 0 })).expectExact(ChooseStory)
      yield* settle(s, ChooseStory)
      const firstChild = s.model.ledger!.nodes[1]!
      assert.strictEqual(firstChild.view.kind === "passage" && firstChild.view.passage, "counting")

      // Fork from Beat 1 (node 0) via Choice 1 -> second branch with isolated state.
      s.send(AppMessage.PickedPassage({ id: StoryNodeId.make(0) }))
      s.send(AppMessage.RequestedChoice({ choice: 1 }))
      yield* settle(s, ChooseStory)
      assert.strictEqual(s.model.ledger!.nodes.length, 3)
      assert.deepStrictEqual(
        s.model.ledger!.nodes.map((node) => node.parentId),
        [null, 0, 0]
      )

      // Bookmark the paused beat.
      s.send(AppMessage.ClickedBookmarkRibbon()).expectExact(SealStory)
      assert.isTrue(s.model.bookmarkOpen)
      yield* settle(s, SealStory)
      yield* settle(s, PublishBookmark)
      yield* settle(s, WriteHash)
      yield* settle(s, CopyBookmark)
      assert.strictEqual(s.model.glassBookmark?.story, "glass-ledger")
      assert.match(s.model.glassBookmark?.href ?? "", /#save=[A-Za-z0-9_-]+&story=glass-ledger$/)
      assert.isFalse(s.model.ledgerSealing)
      drain(s)
    })
  )

  it.effect(
    "toggles Clean Draft / Broken Draft in Verify mode, catches unreachable ending, and resets cleanly on story switch",
    () =>
      Effect.gen(function* () {
        const vm = yield* StoryVm
        const s = yield* boot("/?mode=prove", {
          kind: "story",
          story: "glass-ledger",
          view: yield* Effect.orDie(vm.peekStory("glass-ledger", null)),
          proof: null,
        })
        s.expectExact(ProveStory)
        yield* settle(s, ProveStory)
        assert.strictEqual(Object.keys(s.model.proof!.report.endings).length, 7)
        assert.isNull(s.model.editorSource)

        // Flip to Broken Draft -> 6/7 endings, The Ghost Ledger unreachable.
        s.send(AppMessage.SelectedDraftPreset({ preset: "broken" })).expectExact(ProveStory)
        yield* settle(s, ProveStory)
        assert.strictEqual(Object.keys(s.model.proof!.report.endings).length, 6)
        assert.isUndefined(s.model.proof!.report.endings[secretEndingOf("glass-ledger")])
        assert.isNotNull(s.model.editorSource)

        // Switch to Room 4B -> editorSource resets to Clean Draft (null) and proves Room 4B 6/6!
        s.send(AppMessage.ChangedRoute({ route: routeAt("/?story=room-4b&mode=prove") }))
        assert.strictEqual(s.model.story, "room-4b")
        assert.isNull(s.model.editorSource)
        assert.isNull(s.model.proof)
        yield* settle(s, ProveStory)
        assert.strictEqual(s.model.proof!.story, "room-4b")
        assert.strictEqual(Object.keys(s.model.proof!.report.endings).length, 6)
        assert.isTrue(isConclusive(s.model.proof!.report))

        // Broken Draft on Room 4B catches The Wiretap Flip unreachable.
        s.send(AppMessage.SelectedDraftPreset({ preset: "broken" })).expectExact(ProveStory)
        yield* settle(s, ProveStory)
        assert.strictEqual(Object.keys(s.model.proof!.report.endings).length, 5)
        assert.isUndefined(s.model.proof!.report.endings["The Wiretap Flip"])

        // Flip back to Clean Draft and replay The Wiretap Flip live.
        s.send(AppMessage.SelectedDraftPreset({ preset: "clean" })).expectExact(ProveStory)
        yield* settle(s, ProveStory)
        assert.strictEqual(Object.keys(s.model.proof!.report.endings).length, 6)
        s.send(AppMessage.ClickedJumpToEnding({ ending: "The Wiretap Flip" }))
        yield* settle(s, OpenStory)
        yield* settle(s, ChooseStory)
        const active = s.model.ledger!.nodes.find((n) => n.id === s.model.ledger!.activeId)!
        assert.deepStrictEqual(active.view, { kind: "ending", ending: "The Wiretap Flip" })
        drain(s)
      })
  )

  it.effect("toggles global ? Explain mode, inline popovers, and closes cleanly with Escape or story switch", () =>
    Effect.gen(function* () {
      const vm = yield* StoryVm
      const s = yield* boot("/", {
        kind: "story",
        story: "glass-ledger",
        view: yield* Effect.orDie(vm.peekStory("glass-ledger", null)),
        proof: null,
      })
      yield* settle(s, OpenStory)

      assert.isFalse(s.model.explainAll)
      assert.isNull(s.model.openExplain)

      s.send(AppMessage.ToggledExplainAll())
      assert.isTrue(s.model.explainAll)

      s.send(AppMessage.ToggledExplainPopover({ id: "stage" }))
      assert.strictEqual(s.model.openExplain, "stage")

      // First Escape closes the open inline popover; second Escape turns off global Explain mode.
      s.send(AppMessage.PressedEscape())
      assert.isNull(s.model.openExplain)
      assert.isTrue(s.model.explainAll)
      s.send(AppMessage.PressedEscape())
      assert.isFalse(s.model.explainAll)

      // Inline popover closes cleanly on ClosedExplain (backdrop/close click) or story switch.
      s.send(AppMessage.ToggledExplainPopover({ id: "code" }))
      assert.strictEqual(s.model.openExplain, "code")
      s.send(AppMessage.ClosedExplain())
      assert.isNull(s.model.openExplain)
      drain(s)
    })
  )

  it.effect("handles Bookmark at an ending, edited-script bookmarks, lost sessions, and All 10 Demos link", () =>
    Effect.gen(function* () {
      const vm = yield* StoryVm
      const s = yield* boot("/", {
        kind: "story",
        story: "glass-ledger",
        view: yield* Effect.orDie(vm.peekStory("glass-ledger", null)),
        proof: null,
      })
      yield* settle(s, OpenStory)

      // All 10 Demos loads `/` as a full document.
      s.send(AppMessage.ClickedDemosLink()).expectExact(Router.Load.make({ href: "/" }))
      s.resolve(Router.Load, "navigated")

      // Reaching The Shattered Vault (2 steps: Glass Vault -> smash) and clicking Bookmark explains why only paused beats can be bookmarked.
      s.send(AppMessage.RequestedChoice({ choice: 1 }))
      yield* settle(s, ChooseStory)
      s.send(AppMessage.RequestedChoice({ choice: 1 }))
      yield* settle(s, ChooseStory)
      s.send(AppMessage.ClickedBookmarkRibbon()).expectExact()
      assert.isTrue(s.model.bookmarkOpen)
      assert.include(bookmarkHint(s.model, null), "only a paused beat can be bookmarked")

      // Lost session recovery.
      const dead = s.model.ledger!.sessionId
      yield* vm.closeSession(dead)
      s.send(AppMessage.PickedPassage({ id: StoryNodeId.make(0) }))
      s.send(AppMessage.RequestedChoice({ choice: 2 }))
      yield* settle(s, ChooseStory)
      assert.isNull(s.model.ledger)
      assert.isNotNull(s.model.lost)
      s.send(AppMessage.ClickedRestartStory()).expectExact(OpenStory)
      yield* settle(s, OpenStory)
      assert.isNotNull(s.model.ledger)

      // Edited script bookmark sets edited=1.
      const edited = canonicalStoryTypeScript("glass-ledger").replace("Counting Room", "Ledger Room")
      s.send(AppMessage.ChangedRoute({ route: routeAt("/?mode=prove") }))
      yield* settle(s, ProveStory)
      s.send(AppMessage.RequestedProveScript({ source: edited }))
      yield* settle(s, ProveStory)
      s.send(AppMessage.ClickedJumpToEnding({ ending: "The Shattered Vault" }))
      yield* settle(s, OpenStory)
      yield* settle(s, ChooseStory)
      drain(s)
      s.send(AppMessage.ChangedRoute({ route: routeAt("/") }))
      assert.isTrue(ledgerIsEdited(s.model.ledger!))
      drain(s)
    })
  )
})
