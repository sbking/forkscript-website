import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { Effect } from "effect"

import { CodeReel, FollowLine } from "#components/code-reel"
import type { CodeReelProps } from "#components/code-reel"
import { AdoptRequested, IndentOnTab, LivePrEditor, LivePrEditorEvents, RestoreDraft } from "#components/live-pr-editor"
import type { LivePrEditorProps } from "#components/live-pr-editor"
import { bundledSource } from "#domain/bundled-source"
import { lineDiff } from "#domain/diff"
import { tokenize } from "#domain/syntax"

const byId = (id: string) => Locator.attr("id", id)

const reelProps = (overrides: Partial<CodeReelProps> = {}): CodeReelProps => {
  const diff = lineDiff(bundledSource.checkout.buggy, bundledSource.checkout.fixed)

  return {
    id: "pr-code",
    file: "submitOrder.ts",
    lines: diff.lines,
    active: null,
    fault: null,
    follow: true,
    ...overrides,
  }
}

it.effect("the code reel marks the fix's added and removed lines, and lights the line the step ran on", () =>
  Effect.gen(function* verifyDiff() {
    const props = reelProps()
    const s = yield* HtmlScene.make(CodeReel, props)
    const added = props.lines.filter((line) => line.mark === "added").length
    const fixedLines = bundledSource.checkout.fixed.split("\n").length
    const removed = props.lines.filter((line) => line.mark === "removed").length
    assert.isAbove(removed, 0)
    s.expectMount(FollowLine({ line: null, lines: props.lines.length, follow: true }))
      .expect(Locator.className("code-line"))
      .toHaveCount(props.lines.length)
      .expect(Locator.className("is-added"))
      .toHaveCount(added)

      .expect(Locator.className("is-removed"))
      .toHaveCount(removed)
      .expect(Locator.and(Locator.className("is-removed"), Locator.attr("data-line", "1")))
      .toHaveCount(0)
      .expect(
        Locator.inside(Locator.className("is-removed"), Locator.and(Locator.className("code-mark"), Locator.text("−")))
      )
      .toHaveCount(removed)
      .expect(Locator.attr("data-line", String(fixedLines)))
      .toExist()
      .expect(Locator.attr("data-line", String(fixedLines + 1)))
      .toBeAbsent()
      .expect(Locator.className("is-active"))
      .toHaveCount(0)
      .props((current) => ({ ...current, active: { line: 15, lane: 0, tick: 5, fault: false } }))
      .expectMount(FollowLine({ line: 15, lines: props.lines.length, follow: true }))
      .expect(Locator.className("is-active"))
      .toHaveText(/ctx\.chargeCard\(clickId, cart\.total\)A · t05$/u)
      .expect(Locator.attr("aria-current", "step"))
      .toHaveAttribute("data-line", "15")
  })
)

it.effect("the code reel rests at line 1 while it isn't following, and follows the lit line once it is", () =>
  Effect.gen(function* followReel() {
    const props = reelProps({ active: { line: 19, lane: 0, tick: 7, fault: false }, follow: false })
    const s = yield* HtmlScene.make(CodeReel, props)
    s.expectMount(FollowLine({ line: 19, lines: props.lines.length, follow: false }))
      .props((current) => ({ ...current, follow: true }))
      .expectMount(FollowLine({ line: 19, lines: props.lines.length, follow: true }))
  })
)

it("colours the PR's tokens without losing a character", () => {
  for (const source of Object.values(bundledSource).flatMap((pair) => [pair.buggy, pair.fixed])) {
    for (const line of source.split("\n")) {
      assert.strictEqual(
        tokenize(line)
          .map((token) => token.text)
          .join(""),
        line
      )
    }
  }

  const kinds = tokenize("  const receipt = await ctx.chargeCard(clickId, 98) // pay")
  assert.deepStrictEqual(
    kinds.filter((token) => token.kind !== "plain").map((token) => [token.kind, token.text]),
    [
      ["kw", "const"],
      ["await", "await"],
      ["ctx", "ctx"],
      ["call", "chargeCard"],
      ["num", "98"],
      ["com", "// pay"],
    ]
  )
})

const editorProps = (overrides: Partial<LivePrEditorProps> = {}): LivePrEditorProps => ({
  file: "submitOrder.ts",
  bundled: bundledSource.checkout.buggy,
  initialSource: bundledSource.checkout.buggy,
  requested: bundledSource.checkout.buggy,
  ran: bundledSource.checkout.buggy,
  failure: null,
  failedSource: null,
  running: false,
  hint: null,
  faultLine: null,
  faultTick: null,
  activeLine: null,
  activeLane: null,
  activeTick: null,
  ...overrides,
})

it.effect("the live editor marks an edit, explores the draft, and resets to the PR as written", () =>
  Effect.gen(function* editAndReset() {
    const draft = `${bundledSource.checkout.buggy}\n// mine`
    const s = yield* HtmlScene.make(LivePrEditor, editorProps())
    s.expectMount(RestoreDraft({ source: bundledSource.checkout.buggy }))
      .expectMount(IndentOnTab())
      .expectMount(FollowLine({ line: null, lines: bundledSource.checkout.buggy.split("\n").length, follow: true }))
      .expectMount(AdoptRequested({ requested: bundledSource.checkout.buggy, adopted: bundledSource.checkout.buggy }))
      .expect(byId("dirty-badge"))
      .toHaveText("Original")
      .expect(byId("explore-schedules"))
      .toBeDisabled()
      .expect(byId("reset-pr"))
      .toBeDisabled()

      .expect(Locator.className("editor-highlight"))
      .toHaveAttribute("aria-hidden", "true")
      .expect(Locator.className("editor-hl-line"))
      .toHaveCount(bundledSource.checkout.buggy.split("\n").length)
      .expect(
        Locator.inside(
          Locator.className("editor-highlight"),
          Locator.and(Locator.className("t-call"), Locator.text("chargeCard"))
        )
      )
      .toHaveCount(1)
      .expect(
        Locator.inside(
          Locator.className("editor-highlight"),
          Locator.and(Locator.className("t-await"), Locator.text("await"))
        )
      )
      .toHaveCount(2)
      .expect(Locator.className("editor-num"))
      .toHaveCount(bundledSource.checkout.buggy.split("\n").length)
      .type(byId("pr-source"), draft)
      .expectMount(RestoreDraft({ source: draft }))
      .expectMount(FollowLine({ line: null, lines: 0, follow: true }))
      .expect(byId("dirty-badge"))
      .toHaveText("Unsaved")
      .expect(byId("explore-schedules"))
      .toBeDisabled(false)

      .expect(Locator.className("editor-hl-line"))
      .toHaveCount(draft.split("\n").length)
      .expect(
        Locator.inside(
          Locator.className("editor-highlight"),
          Locator.and(Locator.className("t-com"), Locator.text("// mine"))
        )
      )
      .toHaveCount(1)
      .click(byId("explore-schedules"))
      .emitted(LivePrEditorEvents.RequestedRun({ source: draft }))

      .props((props) => ({ ...props, requested: draft, ran: null, running: true }))
      .expectMount(FollowLine({ line: null, lines: draft.split("\n").length, follow: true }))
      .expect(byId("dirty-badge"))
      .toHaveText("Testing…")
      .expect(byId("explore-schedules"))
      .toHaveText("Testing…")
      .expect(byId("explore-schedules"))
      .toBeDisabled()
      .props((props) => ({ ...props, ran: draft, running: false }))
      .expect(byId("dirty-badge"))
      .toHaveText("Tested")
      .expect(byId("explore-schedules"))
      .toHaveText("Up to date")
      .expect(byId("explore-schedules"))
      .toBeDisabled()
      .expect(byId("editor-keys"))
      .toHaveText("Tab indents · Esc then Tab exits")
      .click(byId("editor-done"))
      .emitted(LivePrEditorEvents.RequestedDone())
      .click(byId("reset-pr"))
      .emitted(LivePrEditorEvents.RequestedReset())
      .expectMount(FollowLine({ line: null, lines: 0, follow: true }))
      .expectMount(RestoreDraft({ source: bundledSource.checkout.buggy }))
      .props(() => editorProps())
      .expectMount(FollowLine({ line: null, lines: bundledSource.checkout.buggy.split("\n").length, follow: true }))
      .expect(byId("dirty-badge"))
      .toHaveText("Original")
  })
)

it.effect("the live editor pins a failure to its line", () =>
  Effect.gen(function* showFailure() {
    const s = yield* HtmlScene.make(
      LivePrEditor,
      editorProps({
        failure: { message: "ExecutionFailure: TypeError: ctx.nope is not a function.", line: 3 },
        failedSource: bundledSource.checkout.buggy,
      })
    )

    s.expectMount(RestoreDraft({ source: bundledSource.checkout.buggy }))
      .expectMount(IndentOnTab())
      .expectMount(FollowLine({ line: 3, lines: bundledSource.checkout.buggy.split("\n").length, follow: true }))
      .expectMount(AdoptRequested({ requested: bundledSource.checkout.buggy, adopted: bundledSource.checkout.buggy }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText("LINE 3 ExecutionFailure: TypeError: ctx.nope is not a function.")
      .expect(Locator.and(Locator.className("editor-num"), Locator.className("is-error")))
      .toHaveText("3")
      .expect(Locator.and(Locator.className("editor-hl-line"), Locator.className("is-error")))
      .toHaveCount(1)
  })
)

it.effect("the live editor drops a failure's pin as soon as the draft is no longer the source that failed", () =>
  Effect.gen(function* clearStalePin() {
    const failed = `${bundledSource.checkout.buggy}\nctx.nope()`
    const next = `${bundledSource.checkout.buggy}\n// draft B`

    const s = yield* HtmlScene.make(
      LivePrEditor,
      editorProps({
        initialSource: failed,
        requested: failed,
        ran: null,
        failure: { message: "ExecutionFailure: TypeError: ctx.nope is not a function.", line: 3 },
        failedSource: failed,
      })
    )

    s.expectMount(RestoreDraft({ source: failed }))
      .expectMount(IndentOnTab())
      .expectMount(FollowLine({ line: 3, lines: failed.split("\n").length, follow: true }))
      .expectMount(AdoptRequested({ requested: failed, adopted: failed }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText(/LINE 3/u)
      .expect(Locator.className("is-error"))
      .toHaveCount(2)

      .expect(byId("dirty-badge"))
      .toHaveText("Failed")
      .expect(byId("explore-schedules"))
      .toHaveText("Retry Run")
      .expect(byId("explore-schedules"))
      .toBeDisabled(false)
      .click(byId("explore-schedules"))
      .emitted(LivePrEditorEvents.RequestedRun({ source: failed }))

      .type(byId("pr-source"), next)
      .expectMount(RestoreDraft({ source: next }))
      .expectMount(FollowLine({ line: null, lines: 0, follow: true }))
      .expect(HtmlLocator.role("alert"))
      .toBeAbsent()
      .expect(Locator.className("is-error"))
      .toHaveCount(0)
      .expect(byId("dirty-badge"))
      .toHaveText("Unsaved")
  })
)
