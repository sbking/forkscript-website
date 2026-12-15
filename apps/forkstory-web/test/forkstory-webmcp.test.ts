import { Story } from "@effect/ui/testing"
import { assert, layer } from "@effect/vitest"
import { registerWebMcpTools, webMcpInspector } from "@forkscript-website/forkscript-runtime/webmcp"
import type { WebMcpToolResult } from "@forkscript-website/forkscript-runtime/webmcp"
import { Effect, SubscriptionRef } from "effect"

import { ChooseStory } from "#commands/choose-story"
import { OpenStory } from "#commands/open-story"
import { ProveStory } from "#commands/prove-story"
import { ReadHash } from "#commands/read-hash"
import { canonicalStoryTypeScript } from "#domain/programs"
import type { StoryId } from "#domain/seal-token"
import { secretEndingOf } from "#domain/story-catalog"
import { StoryNodeIdSchema } from "#domain/story-types"

import { AppMessageSchema } from "../src/app-message.ts"
import type { AppMessage } from "../src/app-message.ts"
import { AppNoDeps } from "../src/app.ts"
import { StoryVm } from "../src/services/story-vm.ts"
import { brokenSourceOf, forkstoryStateOf } from "../src/webmcp/forkstory-state.ts"
import type { ForkStoryState } from "../src/webmcp/forkstory-state.ts"
import {
  choosePlan,
  editStoryCodePlan,
  forkstoryPortWith,
  forkstoryTools,
  selectStoryPlan,
  setModePlan,
  toggleExplainPlan,
} from "../src/webmcp/forkstory-tools.ts"
import type { ForkStoryPlan, ForkStoryPort } from "../src/webmcp/forkstory-tools.ts"
import { drain, routeAt, settle, TestServices } from "./fixtures.ts"

const boot = (url: string, story: StoryId) =>
  Effect.gen(function* bootStory() {
    const vm = yield* StoryVm
    const view = yield* Effect.orDie(vm.peekStory(story, null))
    const s = yield* Story.make(AppNoDeps, { route: routeAt(url) })

    s.loaded("initial", { kind: "story", story, ...view, proof: null })
      .expectExact(ReadHash)
      .resolve(ReadHash, AppMessageSchema.CompletedReadHash({ hash: "" }))

    return s
  })

type AppStory = Effect.Success<ReturnType<typeof boot>>

const stateOf = (s: AppStory): ForkStoryState => forkstoryStateOf(s.model, null, true)

const send = (s: AppStory, plan: ForkStoryPlan) => {
  for (const message of plan.messages) {
    s.send(message)
  }
}

const rejected = (plan: Effect.Effect<ForkStoryPlan, { readonly message: string }>) =>
  Effect.map(Effect.flip(plan), (failure) => failure.message)

const textOf = (result: WebMcpToolResult) => result.content.map((part) => part.text).join("")

layer(TestServices, { timeout: "300 seconds", excludeTestServices: true })("ForkStory WebMCP plans", (it) => {
  it.effect("plays a beat, forks an earlier beat into a parallel branch, and rewinds", () =>
    Effect.gen(function* playsAndForks() {
      const s = yield* boot("/", "glass-ledger")

      s.expectExact()

      const opened = stateOf(s)

      assert.strictEqual(opened.read.session, "ready")
      assert.strictEqual(opened.read.beat?.label, "Beat I")
      assert.isAbove(opened.read.beat?.choices.length ?? 0, 1)
      assert.strictEqual(opened.draft, "clean")
      assert.strictEqual(opened.code.source, canonicalStoryTypeScript("glass-ledger"))

      const phased = yield* Effect.orDie(setModePlan(opened, { mode: "verify", draft: "broken" }))

      assert.deepStrictEqual(phased.messages, [AppMessageSchema.SelectedModeTab({ value: "prove" })])
      assert.isDefined(phased.followUp)

      const take = yield* Effect.orDie(choosePlan(opened, { choice: 0 }))

      assert.deepStrictEqual(take.messages, [AppMessageSchema.RequestedChoice({ choice: 0 })])
      assert.isFalse(take.done(opened))
      send(s, take)
      yield* settle(s, OpenStory)
      yield* settle(s, ChooseStory)

      const advanced = stateOf(s)

      assert.isTrue(take.done(advanced))
      assert.strictEqual(advanced.read.beat?.beat, 1)
      assert.lengthOf(advanced.read.beat?.trail ?? [], 2)

      const fork = yield* Effect.orDie(choosePlan(advanced, { beat: 0, choice: 1 }))

      assert.deepStrictEqual(fork.messages, [
        AppMessageSchema.PickedPassage({ id: StoryNodeIdSchema.make(0) }),
        AppMessageSchema.RequestedChoice({ choice: 1 }),
      ])
      send(s, fork)
      yield* settle(s, ChooseStory)

      const forked = stateOf(s)

      assert.isTrue(fork.done(forked))
      assert.strictEqual(forked.read.forkPoints, 1)
      assert.lengthOf(forked.read.branches, 3)

      const rewind = yield* Effect.orDie(choosePlan(forked, { reset: true }))

      assert.deepStrictEqual(rewind.messages, [AppMessageSchema.PickedPassage({ id: StoryNodeIdSchema.make(0) })])
      send(s, rewind)
      assert.isTrue(rewind.done(stateOf(s)))
      assert.strictEqual(stateOf(s).read.beat?.beat, 0)
      assert.match(yield* rejected(choosePlan(forked, { choice: 7 })), /No choice 7/u)
      assert.match(yield* rejected(choosePlan(forked, { beat: 5 })), /No beat 5/u)
      assert.match(yield* rejected(choosePlan(forked, {})), /Give `choice`/u)
      assert.match(yield* rejected(choosePlan(forked, { beat: 0, node: 1 })), /at most one/u)
      drain(s)
    })
  )

  it.effect("verifies Clean and Broken drafts, catches the unreachable ending, and re-verifies live edits", () =>
    Effect.gen(function* verifiesDrafts() {
      const s = yield* boot("/?mode=prove", "glass-ledger")

      s.expectExact(ProveStory)
      yield* settle(s, ProveStory)

      const clean = stateOf(s)

      assert.strictEqual(clean.mode, "verify")
      assert.strictEqual(clean.verify.status, "verified")
      assert.isTrue(clean.verify.current)
      assert.lengthOf(clean.verify.reachable, 7)
      assert.deepStrictEqual(clean.verify.unreachable, [])
      assert.isAbove(clean.verify.pathsExplored ?? 0, 100)
      assert.strictEqual(clean.verify.summary, "7/7 endings reachable")

      const broken = yield* Effect.orDie(setModePlan(clean, { mode: "verify", draft: "broken" }))

      assert.deepStrictEqual(broken.messages, [AppMessageSchema.SelectedDraftPreset({ preset: "broken" })])
      send(s, broken)
      assert.strictEqual(stateOf(s).verify.status, "verifying")
      assert.isFalse(broken.done(stateOf(s)))
      yield* settle(s, ProveStory)

      const caught = stateOf(s)

      assert.isTrue(broken.done(caught))
      assert.strictEqual(caught.draft, "broken")
      assert.strictEqual(caught.code.source, brokenSourceOf("glass-ledger"))
      assert.deepStrictEqual(caught.verify.unreachable, [secretEndingOf("glass-ledger")])
      assert.match(caught.verify.summary, /6\/7 endings reachable · 1 UNREACHABLE/u)

      const nonce = s.model.draftNonce
      const restore = editStoryCodePlan(caught, canonicalStoryTypeScript("glass-ledger"))

      assert.deepStrictEqual(restore.messages, [
        AppMessageSchema.ReplacedEditorSource({ source: canonicalStoryTypeScript("glass-ledger") }),
      ])
      send(s, restore)
      assert.strictEqual(s.model.draftNonce, nonce + 1)
      yield* settle(s, ProveStory)
      assert.isTrue(restore.done(stateOf(s)))
      assert.strictEqual(stateOf(s).draft, "clean")
      assert.deepStrictEqual(stateOf(s).verify.unreachable, [])

      const garbled = "export function glassLedger(story {"
      const typo = editStoryCodePlan(stateOf(s), garbled)

      send(s, typo)
      yield* settle(s, ProveStory)
      assert.isTrue(typo.done(stateOf(s)))
      assert.strictEqual(stateOf(s).verify.status, "failed")
      assert.strictEqual(stateOf(s).draft, "custom")
      assert.isNotNull(stateOf(s).verify.problem)
      assert.match(yield* rejected(setModePlan(clean, { mode: "read", draft: "clean" })), /Verify mode/u)
      assert.deepStrictEqual((yield* Effect.orDie(setModePlan(clean, { mode: "read" }))).messages, [
        AppMessageSchema.SelectedModeTab({ value: "read" }),
      ])
      drain(s)
    })
  )

  it.effect("switches to Room 4B on a fresh session and opens the Guide and its topics", () =>
    Effect.gen(function* switchesAndExplains() {
      const s = yield* boot("/", "glass-ledger")

      s.expectExact()

      const glass = stateOf(s)
      const room = selectStoryPlan(glass, "room-4b")

      assert.deepStrictEqual(room.messages, [AppMessageSchema.SelectedStoryTab({ value: "room-4b" })])
      assert.deepStrictEqual(selectStoryPlan(glass, "glass-ledger").messages, [])
      s.send(AppMessageSchema.ChangedRoute({ route: routeAt("/?story=room-4b") }))
      assert.isFalse(room.done(stateOf(s)))
      yield* settle(s, OpenStory)
      assert.isTrue(room.done(stateOf(s)))
      assert.strictEqual(stateOf(s).read.beat?.title, "Opening Move")
      assert.lengthOf(stateOf(s).read.branches, 1)

      const guide = yield* Effect.orDie(toggleExplainPlan(stateOf(s), {}))

      assert.deepStrictEqual(guide.messages, [AppMessageSchema.ToggledExplainAll()])
      send(s, guide)
      assert.isTrue(guide.done(stateOf(s)))

      const code = yield* Effect.orDie(toggleExplainPlan(stateOf(s), { topic: "code" }))

      send(s, code)
      assert.isTrue(code.done(stateOf(s)))
      assert.match(stateOf(s).explain.card?.title ?? "", /Live Story Script/u)
      assert.match(yield* rejected(toggleExplainPlan(stateOf(s), { topic: "verify" })), /Verify mode/u)

      const off = yield* Effect.orDie(toggleExplainPlan(stateOf(s), { open: false }))

      assert.deepStrictEqual(off.messages, [AppMessageSchema.ClosedExplain()])
      send(s, off)
      assert.isTrue(off.done(stateOf(s)))
      drain(s)
    })
  )

  it.effect("registers six tools behind the inspector, decodes their input, and reports rejections", () =>
    Effect.gen(function* registersTools() {
      const s = yield* boot("/", "glass-ledger")

      s.expectExact()

      const sent: AppMessage[] = []
      const latest = yield* SubscriptionRef.make(stateOf(s))

      const live = yield* forkstoryPortWith(latest, (message) => {
        sent.push(message)
      })

      const port: ForkStoryPort = { ...live, settle: () => Effect.succeedNone }
      const realm = { document: {} }
      const handle = registerWebMcpTools(forkstoryTools(port), realm)
      const inspector = webMcpInspector(realm)

      assert.isDefined(inspector)

      if (inspector === undefined) {
        return
      }

      assert.deepStrictEqual(
        inspector.listTools().map((tool) => tool.name),
        [
          "forkstory_get_state",
          "forkstory_select_story",
          "forkstory_set_mode",
          "forkstory_choose",
          "forkstory_edit_story_code",
          "forkstory_toggle_explain",
        ]
      )
      assert.isTrue(inspector.listTools()[0]?.annotations?.readOnlyHint)

      const read = yield* Effect.promise(() => inspector.callTool("forkstory_get_state"))

      assert.isUndefined(read.isError)
      assert.match(textOf(read), /"story":"glass-ledger"/u)
      assert.include(textOf(read), '"entry":"glassLedger"')
      assert.include(textOf(read), JSON.stringify(canonicalStoryTypeScript("glass-ledger")))

      const badStory = yield* Effect.promise(() => inspector.callTool("forkstory_select_story", { story: "room-9" }))
      const emptyCode = yield* Effect.promise(() => inspector.callTool("forkstory_edit_story_code", { source: "" }))
      const wrongMode = yield* Effect.promise(() => inspector.callTool("forkstory_toggle_explain", { topic: "editor" }))

      assert.isTrue(badStory.isError)
      assert.isTrue(emptyCode.isError)
      assert.isTrue(wrongMode.isError)
      assert.match(textOf(wrongMode), /forkstory_set_mode/u)

      const chose = yield* Effect.promise(() => inspector.callTool("forkstory_choose", { choice: 1 }))

      assert.isUndefined(chose.isError)
      assert.match(textOf(chose), /"applied":\["RequestedChoice"\]/u)
      yield* Effect.promise(() => inspector.callTool("forkstory_set_mode", { mode: "verify", draft: "broken" }))
      assert.deepStrictEqual(sent, [
        AppMessageSchema.RequestedChoice({ choice: 1 }),
        AppMessageSchema.SelectedModeTab({ value: "prove" }),
      ])
      handle.dispose()
      assert.lengthOf(inspector.listTools(), 0)
      drain(s)
    })
  )
})
