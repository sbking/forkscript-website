// @vitest-environment happy-dom
/**
 * Full-app play tests over TestHost with real clicks, Router transitions, inline ForkScript VM, and log replay.
 */
import { Router } from "@effect/ui"
import { HtmlPlay } from "@effect/ui/html/testing"
import { Locator, Story, TestHost } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Cause, Data, Effect, Layer, Schedule } from "effect"

import { App, AppNoDeps, type AppModel } from "../src/App.ts"
import { AppRoute } from "../src/routes.ts"
import { TestPlatform } from "./fixtures.ts"

class PollFailure extends Data.TaggedError("PollFailure")<{ readonly message: string }> {}

const attr = (name: string, value: string) => Locator.attr(name, value)

const pageAt = (url: string) =>
  Layer.mergeAll(Router.memory({ routes: AppRoute, url }), TestPlatform).pipe(Layer.provideMerge(TestHost.layer()))

const start = HtmlPlay.make(App, Router.props(AppRoute))
type AppPlay = Effect.Success<typeof start>

const eventually = <E>(assertion: Effect.Effect<void, E>): Effect.Effect<void, PollFailure> =>
  assertion.pipe(
    Effect.sandbox,
    Effect.retry({ schedule: Schedule.spaced("20 millis"), times: 500 }),
    Effect.mapError((cause) => new PollFailure({ message: Cause.pretty(cause) }))
  )

const modelOf = (play: AppPlay): AppModel => {
  const model = play.root.model()
  if (model === undefined) throw new Error("The App has no Model")
  return model
}

describe("App play", () => {
  it.live("plays The Glass Ledger to an ending, switches to Room 4B, verifies Broken Draft, and replays cleanly", () =>
    Effect.gen(function* () {
      const play = yield* start
      yield* eventually(
        Effect.try({
          try: () => assert.isNotNull(modelOf(play).ledger),
          catch: (error) => new PollFailure({ message: String(error) }),
        })
      )

      // Toggle global ? Explain and inline ? popover while live in Read mode (tests single keydown subscription).
      yield* play.click(attr("data-testid", "explain-global"))
      yield* eventually(play.expect(attr("data-testid", "explain-callout-stage")).toExist())
      yield* play.click(attr("data-testid", "explain-trigger-code"))
      yield* eventually(play.expect(attr("data-testid", "explain-popover-code")).toExist())
      yield* play.click(attr("data-testid", "explain-backdrop"))
      yield* eventually(play.expect(attr("data-testid", "explain-popover-code")).toBeAbsent())
      yield* play.click(attr("data-testid", "explain-global"))
      yield* eventually(play.expect(attr("data-testid", "explain-callout-stage")).toBeAbsent())

      // Play The Glass Ledger -> Glass Vault -> The Shattered Vault (2 clicks).
      yield* play.click(attr("data-choice", "1"))
      yield* eventually(play.expect(attr("data-testid", "passage")).toHaveText(/The Glass Vault/))
      yield* play.click(attr("data-choice", "1"))
      yield* eventually(play.expect(attr("data-testid", "ending")).toHaveText(/The Shattered Vault/))

      // Switch to Story II: Room 4B -> clean fresh session!
      yield* play.click(attr("data-tab", "room-4b"))
      yield* eventually(play.expect(attr("data-testid", "passage")).toHaveText(/Opening Move/))

      // Switch to Verify mode -> flip to Broken Draft -> catches 1 UNREACHABLE ENDING!
      yield* play.click(attr("data-tab", "prove"))
      yield* eventually(play.expect(attr("data-testid", "story-score")).toHaveText("6/6"))
      yield* play.click(attr("data-testid", "draft-broken"))
      yield* eventually(play.expect(attr("data-testid", "story-score")).toHaveText("5/6"))
      yield* eventually(play.expect(attr("data-testid", "unreachable-badge")).toHaveText("1 UNREACHABLE ENDING"))

      // Switching back to Story I resets cleanly to Clean Draft (7/7)!
      yield* play.click(attr("data-tab", "glass-ledger"))
      yield* eventually(play.expect(attr("data-testid", "story-score")).toHaveText("7/7"))

      // Pure replay of the recorded session log lands on the exact same Model!
      const replay = Story.fromLog(AppNoDeps, play.root.log())
      assert.deepStrictEqual(replay.model, modelOf(play))
    }).pipe(Effect.scoped, Effect.provide(pageAt("/")))
  )
})
