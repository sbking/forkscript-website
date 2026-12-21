import { Router } from "@effect/ui"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { Effect, Ref } from "effect"

import { Clipboard } from "#services/clipboard"
import { ClipboardError } from "#services/clipboard-error"

import { App } from "../src/app.ts"
import { AppRoute } from "../src/routes.ts"
import { playAt, settleRun } from "./fixtures.ts"

const play = HtmlPlay.make(App, Router.props(AppRoute))

const byClass = Locator.className

const row = (n: number) => Locator.and(byClass("swim-row"), Locator.attr("data-step", String(n)))

const node = (key: string) => Locator.attr("data-node", key)

const selectedLine = Locator.and(byClass("source-line"), Locator.attr("data-active", "true"))

it.layer(playAt("/"), { buildPerTest: true, excludeTestServices: true })("Schedule instruments", (test) => {
  test.effect("keeps row, fork, keyboard, watched state and active line in lockstep", () =>
    Effect.gen(function* lockstep() {
      const p = yield* play
      yield* settleRun(p.root)
      yield* p.expect(row(12)).toHaveAttribute("aria-current", "step")
      yield* p.click(row(3))
      yield* p.expect(node("0")).toHaveAttribute("aria-current", "step")
      yield* p.expect(byClass("dock")).toHaveAttribute("data-event", "3")
      yield* p.click(node("0,1"))
      yield* p.expect(row(5)).toHaveAttribute("aria-current", "step")
      yield* p.click(byClass("next"))
      yield* p.expect(node("0,1,0")).toHaveAttribute("aria-current", "step")
      yield* p.click(byClass("code-toggle"))
      yield* p.expect(selectedLine).toHaveAttribute("data-source-line", "43")
      yield* p.expect(byClass("dock")).toHaveAttribute("data-event", "6")
      yield* p.press("ArrowLeft")
      yield* p.expect(selectedLine).toHaveAttribute("data-source-line", "41")
      yield* p.press("ArrowRight")
      yield* p.expect(row(6)).toHaveAttribute("aria-current", "step")
      const router = yield* Router.Router
      assert.include(router.location().url, "code=true")
      yield* p.click(byClass("code-toggle"))
      yield* p.expect(node("0,1,0")).toHaveAttribute("aria-current", "step")
    })
  )
  test.effect("replays against the real fix and returns to the minimal failure", () =>
    Effect.gen(function* compareVariants() {
      const p = yield* play
      yield* settleRun(p.root)
      yield* p.expect(byClass("compare")).toHaveText("Replay Against Fix")
      yield* p.click(byClass("compare"))
      yield* settleRun(p.root)
      yield* p.expect(byClass("verdict")).toHaveAttribute("data-status", "pass")
      yield* p.expect(byClass("verdict-badge")).toHaveText(/VERIFIED · 0 VIOLATIONS/u)
      yield* p.expect(byClass("telemetry")).toHaveText(/14 branches · 14 passed/u)
      yield* p.expect(node("0,1,0,1,1")).toHaveAttribute("aria-current", "step")
      yield* p.expect(byClass("verdict-copy")).toHaveText(/Replayed failing schedule \[0,1,0,1,1\] — passed/u)
      yield* p.expect(byClass("compare")).toHaveText("Compare Buggy")
      yield* p.expect(byClass("dock")).toHaveAttribute("data-event", "11")
      yield* p.click(byClass("compare"))
      yield* settleRun(p.root)
      yield* p.expect(byClass("verdict")).toHaveAttribute("data-status", "fail")
      yield* p.expect(row(12)).toHaveAttribute("aria-current", "step")
    })
  )
  test.effect("expands a rollup, inspects a passing leaf and preserves the overall verdict", () =>
    Effect.gen(function* inspectBranch() {
      const p = yield* play
      yield* settleRun(p.root)
      const rollup = Locator.attr("data-expand", "1,1")
      yield* p.click(rollup)
      yield* settleRun(p.root)
      yield* p.expect(rollup).toBeAbsent()
      yield* p.expect(node("1,1,0")).toExist()
      yield* p.click(node("0,0,0"))
      yield* settleRun(p.root)
      yield* p.expect(node("0,0,0")).toHaveAttribute("aria-current", "step")
      yield* p.expect(byClass("studio")).toHaveAttribute("data-terminal", "pass")
      yield* p.expect(byClass("verdict")).toHaveAttribute("data-status", "fail")
      yield* p.click(byClass("find-all"))
      yield* settleRun(p.root)
      yield* p.expect(byClass("tally")).toHaveText(/^[1-9]\d* failing · \d+ passed$/u)
      yield* p.expect(Locator.and(byClass("hot"), Locator.attr("data-prefix", "0,1,0,1,1"))).toExist()
    })
  )
  test.effect("opens one contextual guide and exposes the live search clauses", () =>
    Effect.gen(function* guide() {
      const p = yield* play
      yield* settleRun(p.root)
      yield* p.click(byClass("guide"))
      yield* p.expect(byClass("manual")).toHaveCount(1)
      yield* p.expect(byClass("lead")).toHaveText(/in breadth-first order\./u)
      yield* p.expect(byClass("handler")).toHaveText(/queue\.value\.push/u)
      yield* p.expect(byClass("meter")).toHaveText(/13 branches/u)
      yield* p.expect(Locator.and(byClass("clause"), byClass("active"))).toHaveText(/k\.abort/u)
      yield* p.click(Locator.attr("aria-label", "Close"))
      yield* p.expect(byClass("manual")).toBeAbsent()
      yield* p.click(byClass("code-toggle"))
      yield* p.click(HtmlLocator.role("button", { name: "DFS" }))
      yield* settleRun(p.root)
      yield* p.click(byClass("guide"))
      yield* p.expect(byClass("lead")).toHaveText(/in depth-first order\./u)
      yield* p.expect(byClass("handler")).toHaveText(/expand\(item\)/u)
    })
  )
  test.effect(
    "opens the local quickstart both ways and copies the displayed commands, prompt and replay separately",
    () =>
      Effect.gen(function* quickstart() {
        const contents = yield* Ref.make("")
        const clipboard = Clipboard.of({ writeText: (text) => Ref.set(contents, text) })
        const p = yield* play.pipe(Effect.provideService(Clipboard, clipboard))

        const commands =
          "npx forkcheck scenario fencing-lock\nnpx forkcheck init --skill\nnpx forkcheck model.ts --strategy hybrid"

        const prompt =
          "Read https://forkscript.com/forkcheck/llms.txt and use the ForkCheck v0.2 CLI to check this repo’s concurrent TypeScript flows. Model I/O arrivals with check.io inside exploreAsync and keep FIFO microtasks. Show each failure with its replay command. Flag TRUNCATED or VACUOUS results and ask before changing code."

        const copyCommands = Locator.attr("aria-label", "Copy CLI commands")
        const copyPrompt = Locator.attr("aria-label", "Copy coding agent prompt")

        yield* settleRun(p.root)
        yield* p.expect(byClass("quickstart")).toBeAbsent()
        yield* p.click(byClass("quickstart-toggle"))
        yield* p.expect(Locator.attr("id", "guide-title")).toHaveText("Use ForkCheck Locally & with Coding Agents")
        yield* p
          .expect(Locator.inside(byClass("quickstart"), Locator.tag("pre")))
          .toHaveText(commands.replaceAll("\n", " "))
        yield* p.expect(byClass("agent-prompt")).toHaveText(prompt)
        yield* p.expect(Locator.attr("href", "/forkcheck/llms.txt")).toHaveText("llms.txt")
        yield* p.expect(Locator.attr("href", "/forkcheck/SKILL.md")).toHaveText("SKILL.md")
        yield* p.expect(Locator.attr("href", "https://github.com/sbking/forkcheck")).toHaveText("GitHub")
        const effectLink = Locator.inside(byClass("quickstart-links"), Locator.attr("href", "https://effect.website"))
        yield* p.expect(effectLink).toHaveText("Effect UI")
        yield* p.expect(effectLink).toHaveAttribute("target", "_blank")
        yield* p.expect(effectLink).toHaveAttribute("rel", "noopener noreferrer")
        const author = Locator.inside(byClass("quickstart-links"), Locator.attr("href", "https://x.com/sbkingio"))
        yield* p.expect(author).toHaveText("@sbkingio")
        yield* p.expect(author).toHaveAttribute("target", "_blank")
        yield* p.expect(author).toHaveAttribute("rel", "noopener noreferrer")
        yield* p.click(copyCommands)
        yield* settleRun(p.root)
        assert.strictEqual(yield* Ref.get(contents), commands)
        yield* p.expect(copyCommands).toHaveText("Copied")
        yield* p.expect(Locator.and(byClass("copy-status"), Locator.text("Copied CLI commands"))).toExist()
        yield* p.expect(copyPrompt).toHaveText("Copy")
        yield* p.click(copyPrompt)
        yield* settleRun(p.root)
        assert.strictEqual(yield* Ref.get(contents), prompt)
        yield* p.expect(copyPrompt).toHaveText("Copied")
        yield* p.expect(Locator.and(byClass("copy-status"), Locator.text("Copied coding agent prompt"))).toExist()
        yield* p.expect(copyCommands).toHaveText("Copy")
        yield* p.click(Locator.and(Locator.tag("button"), Locator.text("How it works")))
        yield* p.expect(byClass("handler")).toExist()
        yield* p.expect(byClass("quickstart")).toBeAbsent()
        yield* p.click(Locator.attr("aria-label", "Close"))
        yield* p.click(byClass("guide"))
        yield* p.click(
          Locator.inside(byClass("manual-head"), Locator.and(Locator.tag("button"), Locator.text("CLI & Agents")))
        )
        yield* p.expect(byClass("manual")).toHaveCount(1)
        yield* p.expect(copyPrompt).toHaveText("Copy")
        yield* p.click(Locator.attr("aria-label", "Close"))
        yield* p.expect(byClass("copy")).toHaveText("Copy Replay")
        yield* p.click(byClass("copy"))
        yield* settleRun(p.root)
        assert.strictEqual(yield* Ref.get(contents), "[0,1,0,1,1]")
        yield* p.expect(byClass("copy")).toHaveText("Copied")
      })
  )
  test.effect("keeps the prompt selectable and reports a denied clipboard inside the dialog", () =>
    Effect.gen(function* blockedClipboard() {
      const denied = Clipboard.of({ writeText: () => Effect.fail(new ClipboardError({ message: "Denied" })) })
      const p = yield* play.pipe(Effect.provideService(Clipboard, denied))
      yield* settleRun(p.root)
      yield* p.click(byClass("quickstart-toggle"))
      yield* p.click(Locator.attr("aria-label", "Copy coding agent prompt"))
      yield* settleRun(p.root)
      yield* p.expect(Locator.inside(byClass("manual"), Locator.attr("role", "alert"))).toHaveText(/Select the text/u)
      yield* p.expect(byClass("agent-prompt")).toExist()
      yield* p.expect(byClass("copied")).toBeAbsent()
      yield* p.click(Locator.attr("aria-label", "Close"))
      yield* p.expect(Locator.attr("role", "alert")).toBeAbsent()
    })
  )
})

it.layer(playAt("/?model=optimistic-ui"), { excludeTestServices: true })("Optimistic UI Race", (test) => {
  test.effect("replays the selected failure instead of an unrelated passing schedule", () =>
    Effect.gen(function* replayRace() {
      const p = yield* play
      yield* settleRun(p.root)
      yield* p.expect(node("1,1,0,0")).toHaveAttribute("aria-current", "step")
      yield* p.expect(byClass("studio")).toHaveAttribute("data-terminal", "fail")
      yield* p.click(byClass("compare"))
      yield* settleRun(p.root)
      yield* p.expect(node("1,1,0,0")).toHaveAttribute("aria-current", "step")
      yield* p.expect(byClass("studio")).toHaveAttribute("data-terminal", "pass")
      yield* p.expect(byClass("verdict-copy")).toHaveText(/Replayed failing schedule \[1,1,0,0\] — passed/u)
    })
  )
})
