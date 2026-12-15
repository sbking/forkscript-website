import { Router } from "@effect/ui"
import { HtmlPlay } from "@effect/ui/html/testing"
import { Locator, Story, TestHost } from "@effect/ui/testing"
import { assert, layer } from "@effect/vitest"
import { Cause, Data, Effect, Layer, Schedule } from "effect"

import type { AppModel } from "../src/app-state.ts"
import { App, AppNoDeps } from "../src/app.ts"
import { AppRouteSchema } from "../src/routes.ts"
import { PreparedPlatform } from "./fixtures.ts"

class PollFailure extends Data.TaggedError("PollFailure")<{ readonly message: string }> {}

const attr = (name: string, value: string) => Locator.attr(name, value)

const pageAt = (url: string) =>
  Layer.mergeAll(Router.memory({ routes: AppRouteSchema, url }), PreparedPlatform).pipe(
    Layer.provideMerge(TestHost.layer())
  )

const start = HtmlPlay.make(App, Router.props(AppRouteSchema))

type AppPlay = Effect.Success<typeof start>

const eventually = <E>(assertion: Effect.Effect<void, E>): Effect.Effect<void, PollFailure> =>
  assertion.pipe(
    Effect.sandbox,
    Effect.retry({ schedule: Schedule.spaced("20 millis"), times: 500 }),
    Effect.mapError((cause) => new PollFailure({ message: Cause.pretty(cause) }))
  )

const modelOf = (play: AppPlay): AppModel => {
  const model = play.root.model()

  if (model === undefined) {
    throw new Error("The App has no Model")
  }

  return model
}

layer(pageAt("/"), { excludeTestServices: true })("App play", (it) => {
  it.effect(
    "plays The Glass Ledger to an ending, switches to Room 4B, verifies Broken Draft, and replays cleanly",
    () =>
      Effect.gen(function* appPlayStep1() {
        const play = yield* start
        yield* eventually(
          Effect.try({
            try: () => {
              assert.isTrue(modelOf(play).live)
            },
            catch: (error) => new PollFailure({ message: String(error) }),
          })
        )

        yield* play.click(attr("data-testid", "guide"))
        yield* eventually(play.expect(attr("data-testid", "guide-code")).toExist())
        yield* play.click(attr("data-testid", "close-guide"))
        yield* eventually(play.expect(attr("data-testid", "guide")).toHaveAttribute("aria-expanded", "false"))
        yield* play.click(attr("data-choice", "1"))
        yield* eventually(play.expect(attr("data-testid", "passage")).toHaveText(/The Glass Vault/u))
        yield* play.click(attr("data-choice", "1"))
        yield* eventually(play.expect(attr("data-testid", "ending")).toHaveText(/The Shattered Vault/u))

        yield* play.click(attr("data-tab", "room-4b"))
        yield* eventually(play.expect(attr("data-testid", "passage")).toHaveText(/Opening Move/u))

        yield* play.click(attr("data-tab", "prove"))
        yield* eventually(play.expect(attr("data-testid", "story-score")).toHaveText("6/6"))
        yield* play.click(attr("data-testid", "draft-broken"))
        yield* eventually(play.expect(attr("data-testid", "story-score")).toHaveText("5/6"))
        yield* eventually(play.expect(attr("data-testid", "unreachable-badge")).toHaveText("1 unreachable ending"))

        yield* play.click(attr("data-tab", "glass-ledger"))
        yield* eventually(play.expect(attr("data-testid", "story-score")).toHaveText("7/7"))

        const replay = Story.fromLog(AppNoDeps, play.root.log())
        assert.deepStrictEqual(replay.model, modelOf(play))
      }).pipe(Effect.scoped)
  )
})
