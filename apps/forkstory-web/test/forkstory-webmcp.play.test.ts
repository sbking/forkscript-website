import { Router } from "@effect/ui"
import { HtmlPlay } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import type { WebMcpToolInput, WebMcpToolResult } from "@forkscript-website/forkscript-runtime/webmcp"
import { Data, Duration, Effect, Layer, Option, Schedule, SubscriptionRef } from "effect"
import type { Predicate } from "effect"

import { canonicalStoryTypeScript } from "#domain/Programs"

import { App } from "../src/App.ts"
import type { AppModel } from "../src/App.ts"
import { AppRoute } from "../src/routes.ts"
import { forkstoryStateOf } from "../src/webmcp/forkstory-state.ts"
import type { ForkstoryState } from "../src/webmcp/forkstory-state.ts"
import { forkstoryPortWith, forkstoryTools } from "../src/webmcp/forkstory-tools.ts"
import type { ForkstoryPort } from "../src/webmcp/forkstory-tools.ts"
import { RegisterForkstoryTools } from "../src/webmcp/forkstory-web-mcp.ts"
import { TestPlatform } from "./fixtures.ts"

class StillSettling extends Data.TaggedError("StillSettling")<{ readonly tool: string }> {}

const pageAt = (url: string) =>
  Layer.mergeAll(Router.memory({ routes: AppRoute, url }), TestPlatform).pipe(Layer.provideMerge(TestHost.layer()))

const start = HtmlPlay.make(App, Router.props(AppRoute))

type AppPlay = Effect.Success<typeof start>

const attr = (name: string, value: string) => Locator.attr(name, value)

const modelOf = (play: AppPlay): AppModel => {
  const model = play.root.model()

  if (model === undefined) {
    throw new Error("The App has no Model")
  }

  return model
}

const eventually = <A, E>(check: Effect.Effect<A, E>) =>
  check.pipe(Effect.retry({ schedule: Schedule.spaced("20 millis"), times: 250 }), Effect.orDie)

const textOf = (result: WebMcpToolResult) => result.content.map((part) => part.text).join("")

const pollUntil = (
  read: Effect.Effect<ForkstoryState>,
  done: Predicate.Predicate<ForkstoryState>,
  wait: Duration.Duration
): Effect.Effect<Option.Option<ForkstoryState>> =>
  read.pipe(
    Effect.filterOrFail(done, () => new StillSettling({ tool: "forkstory" })),
    Effect.retry({ schedule: Schedule.spaced("20 millis") }),
    Effect.timeoutOption(wait),
    Effect.orElseSucceed(Option.none<ForkstoryState>)
  )

const settledRead = (play: AppPlay, host: TestHost.TestHost) =>
  TestHost.settle.pipe(
    Effect.provideService(TestHost.TestHost, host),
    Effect.orDie,
    Effect.andThen(Effect.sync(() => forkstoryStateOf(modelOf(play), null, true)))
  )

const mountedPort = (play: AppPlay) =>
  Effect.gen(function* mountedPortOf() {
    const read = settledRead(play, yield* TestHost.TestHost)
    const latest = yield* SubscriptionRef.make(yield* read)

    const live = yield* forkstoryPortWith(latest, () => {
      assert.fail("the mounted port dispatches through the Mount")
    })

    const port: ForkstoryPort = {
      ...live,
      current: read,
      dispatch: (messages) =>
        Effect.forEach(messages, (message) => Effect.orDie(play.mounted(RegisterForkstoryTools, message)), {
          discard: true,
        }),
      settle: (done, wait) => pollUntil(read, done, wait),
    }

    return port
  })

const callWith = (port: ForkstoryPort) => {
  const tools = forkstoryTools(port)

  return (name: string, input: WebMcpToolInput = {}) =>
    Effect.gen(function* callTool() {
      const tool = tools.find((entry) => entry.name === name)

      assert.isDefined(tool, name)

      if (tool === undefined) {
        return yield* Effect.die(new Error(`no tool ${name}`))
      }

      const result = yield* Effect.promise(() =>
        Promise.resolve(tool.execute(input, { requestUserInteraction: (go) => go() }))
      )

      assert.isUndefined(result.isError, textOf(result))

      return JSON.stringify(result.structuredContent)
    })
}

describe("Forkstory WebMCP, mounted", () => {
  it.live("plays, forks, switches stories, verifies drafts, edits code and explains through the mount", () =>
    Effect.gen(function* drivesTheMount() {
      const play = yield* start

      const ready = pollUntil(
        settledRead(play, yield* TestHost.TestHost),
        (state) => state.read.session === "ready",
        Duration.seconds(30)
      )

      assert.isTrue(Option.isSome(yield* ready))

      const call = callWith(yield* mountedPort(play))

      assert.match(yield* call("forkstory_get_state"), /"label":"Beat I"/u)
      assert.match(yield* call("forkstory_choose", { choice: 0 }), /"settled":true/u)
      yield* eventually(play.expect(attr("data-testid", "passage")).toHaveText(/The Counting Room/u))
      assert.match(yield* call("forkstory_choose", { choice: 0 }), /"settled":true/u)
      yield* eventually(play.expect(attr("data-testid", "state-pills")).toHaveText(/brass key/u))

      const forked = yield* call("forkstory_choose", { beat: 0, choice: 1 })

      assert.match(forked, /"forkPoints":1/u)
      yield* eventually(play.expect(attr("data-testid", "fork-compare")).toExist())
      assert.match(yield* call("forkstory_select_story", { story: "room-4b" }), /"story":"room-4b"/u)
      yield* eventually(play.expect(attr("data-testid", "passage")).toHaveText(/Opening Move/u))
      assert.strictEqual(modelOf(play).ledger?.nodes.length, 1)

      const broken = yield* call("forkstory_set_mode", { mode: "verify", draft: "broken" })

      const verified = forkstoryStateOf(modelOf(play), null, true)

      assert.strictEqual(verified.mode, "verify")
      assert.strictEqual(verified.draft, "broken")
      assert.strictEqual(verified.verify.status, "verified")
      assert.isTrue(verified.verify.current)
      assert.match(broken, /"unreachable":\["The Wiretap Flip"\]/u)
      yield* eventually(play.expect(attr("data-testid", "unreachable-badge")).toHaveText("1 UNREACHABLE ENDING"))

      const edited = yield* call("forkstory_edit_story_code", { source: canonicalStoryTypeScript("room-4b") })

      assert.match(edited, /"draft":"clean"/u)
      assert.match(edited, /"summary":"6\/6 endings reachable"/u)
      yield* eventually(play.expect(attr("data-testid", "story-score")).toHaveText("6/6"))

      const explained = yield* call("forkstory_toggle_explain", { topic: "verify" })

      assert.match(explained, /"topic":"verify"/u)
      yield* eventually(play.expect(attr("data-testid", "explain-popover-verify")).toExist())
      yield* call("forkstory_toggle_explain", { open: false })
      yield* eventually(play.expect(attr("data-testid", "explain-popover-verify")).toBeAbsent())
      assert.match(yield* call("forkstory_set_mode", { mode: "read" }), /"mode":"read"/u)
      assert.deepStrictEqual(modelOf(play).mode, "read")
    }).pipe(Effect.scoped, Effect.provide(pageAt("/")))
  )
})
