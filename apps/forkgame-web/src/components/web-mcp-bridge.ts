import { Mount, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { registerWebMcpToolsScoped } from "@forkscript-website/forkscript-runtime/webmcp"
import type { WebMcpRealm } from "@forkscript-website/forkscript-runtime/webmcp"
import { Duration, Effect, Option, Queue, Schema, Stream, SubscriptionRef } from "effect"

import { Messages } from "../app-message.ts"
import type { AppMessage } from "../app-message.ts"
import { AgentView, forkgameTools } from "../webmcp/forkgame-tools.ts"
import type { AgentSnapshot } from "../webmcp/forkgame-tools.ts"

const firstChangeWindow = Duration.millis(900)

const settleWindow = Duration.seconds(15)

const firstOf = (views: SubscriptionRef.SubscriptionRef<AgentSnapshot>, accept: (view: AgentSnapshot) => boolean) =>
  SubscriptionRef.changes(views).pipe(Stream.filter(accept), Stream.runHead, Effect.map(Option.isSome))

export const settleAfter = (
  views: SubscriptionRef.SubscriptionRef<AgentSnapshot>,
  before: AgentSnapshot,
  sent: Effect.Effect<void>,
  done: (view: AgentSnapshot) => boolean
): Effect.Effect<AgentSnapshot> =>
  Effect.gen(function* settle() {
    yield* sent

    const changed = yield* firstOf(views, (view) => view !== before).pipe(
      Effect.timeoutOption(firstChangeWindow),
      Effect.map(Option.getOrElse(() => false))
    )

    if (changed) {
      yield* firstOf(views, (view) => view.activity === "idle" && done(view)).pipe(Effect.timeoutOption(settleWindow))
    }

    return yield* SubscriptionRef.get(views)
  })

const deliverTo = <E>(queue: Queue.Enqueue<AppMessage, E>, message: AppMessage) =>
  Effect.sync(() => {
    Queue.offerUnsafe(queue, message)
  })

export const forkgameToolStream = (
  view: AgentSnapshot,
  changes: Stream.Stream<AgentSnapshot>,
  realm: WebMcpRealm = globalThis
): Stream.Stream<AppMessage> =>
  Stream.callback<AppMessage>((queue) =>
    Effect.gen(function* registerForkgameTools() {
      const views = yield* SubscriptionRef.make(view)

      yield* Effect.forkScoped(changes.pipe(Stream.runForEach((next) => SubscriptionRef.set(views, next))))

      yield* registerWebMcpToolsScoped(
        forkgameTools({
          current: SubscriptionRef.get(views),
          send: (message, done) =>
            SubscriptionRef.get(views).pipe(
              Effect.flatMap((before) => settleAfter(views, before, deliverTo(queue, message), done))
            ),
        }),
        realm
      )
    })
  )

export const ExposeForkgameTools = Mount.makeStream(
  "ExposeForkgameTools",
  { args: { view: AgentView } },
  (_node: HTMLElement, { view }, changes) => forkgameToolStream(view, changes.pipe(Stream.map((next) => next.view)))
)

const BridgeMessage = UiSchema.TaggedEnum({
  RelayedRequest: { message: Messages },
})

export const WebMcpBridgeEvents = UiSchema.TaggedEnum({
  Requested: { message: Messages },
})

export const WebMcpBridge = Html.component({
  name: "WebMcpBridge",
  props: Schema.Struct({ view: AgentView }),
  model: Schema.Struct({}),
  message: BridgeMessage,
  events: WebMcpBridgeEvents,
  restore: false,
}).make({
  init: () => ({}),
  update: {
    RelayedRequest: ($, { message }) => $.set($.model).emit(WebMcpBridgeEvents.Requested({ message })),
  },
  view: (h) =>
    h.span
      .class("webmcp-bridge")
      .attr("hidden", "")
      .onMount(
        ExposeForkgameTools({ view: h.props.view }).pipe(
          Mount.map((message) => BridgeMessage.RelayedRequest({ message }))
        )
      ),
})
