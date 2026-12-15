import { Mount, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { registerWebMcpToolsScoped } from "@forkscript-website/forkscript-runtime/webmcp"
import { Effect, Queue, Schema, Stream, SubscriptionRef } from "effect"

import { AppMessageSchema } from "../app-message.ts"
import type { AppMessage } from "../app-message.ts"
import { ForkStoryStateSchema } from "./forkstory-state.ts"
import { forkstoryPortWith, forkstoryTools } from "./forkstory-tools.ts"

export const RegisterForkStoryTools = Mount.makeStream(
  "RegisterForkStoryTools",
  { args: { state: ForkStoryStateSchema } },
  (_node: HTMLElement, { state }, changes) =>
    Stream.callback<AppMessage>(
      Effect.fnUntraced(function* registerTools(queue) {
        const latest = yield* SubscriptionRef.make(state)

        yield* changes.pipe(
          Stream.runForEach((next) => SubscriptionRef.set(latest, next.state)),
          Effect.forkScoped
        )

        const port = yield* forkstoryPortWith(latest, (message) => {
          Queue.offerUnsafe(queue, message)
        })

        yield* registerWebMcpToolsScoped(forkstoryTools(port))
      })
    )
)

export const ForkStoryWebMcpMessageSchema = UiSchema.TaggedEnum({
  RelayedMessage: { message: AppMessageSchema },
})

export type ForkStoryWebMcpMessage = typeof ForkStoryWebMcpMessageSchema.Type

export const ForkStoryWebMcpEventsSchema = UiSchema.TaggedEnum({
  RequestedMessage: { message: AppMessageSchema },
})

export type ForkStoryWebMcpEvents = typeof ForkStoryWebMcpEventsSchema.Type

const ForkStoryWebMcpDef = Html.component({
  name: "ForkStoryWebMcp",
  props: ForkStoryStateSchema,
  model: Schema.Struct({}),
  message: ForkStoryWebMcpMessageSchema,
  events: ForkStoryWebMcpEventsSchema,
})

export const ForkStoryWebMcp = ForkStoryWebMcpDef.make({
  init: () => ({}),
  update: {
    RelayedMessage: ($, { message }) => $.emit(ForkStoryWebMcpEventsSchema.RequestedMessage({ message })),
  },
  view: (h) =>
    h.span
      .attrs({ id: "forkstory-webmcp", "aria-hidden": "true" })
      .attr("hidden", "")
      .onMount(
        RegisterForkStoryTools({ state: h.props }).pipe(
          Mount.map((message) => ForkStoryWebMcpMessageSchema.RelayedMessage({ message }))
        )
      ),
})
