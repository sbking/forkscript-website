import { Mount, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { registerWebMcpToolsScoped } from "@forkscript-website/forkscript-runtime/webmcp"
import { Effect, Queue, Schema, Stream, SubscriptionRef } from "effect"

import { AppMessage } from "../AppMessage.ts"
import { ForkstoryStateSchema } from "./forkstory-state.ts"
import { forkstoryPortWith, forkstoryTools } from "./forkstory-tools.ts"

export const RegisterForkstoryTools = Mount.makeStream(
  "RegisterForkstoryTools",
  { args: { state: ForkstoryStateSchema } },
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

export const ForkstoryWebMcpMessageSchema = UiSchema.TaggedEnum({
  RelayedMessage: { message: AppMessage },
})

export type ForkstoryWebMcpMessage = typeof ForkstoryWebMcpMessageSchema.Type

export const ForkstoryWebMcpEventsSchema = UiSchema.TaggedEnum({
  RequestedMessage: { message: AppMessage },
})

export type ForkstoryWebMcpEvents = typeof ForkstoryWebMcpEventsSchema.Type

const ForkstoryWebMcpDef = Html.component({
  name: "ForkstoryWebMcp",
  props: ForkstoryStateSchema,
  model: Schema.Struct({}),
  message: ForkstoryWebMcpMessageSchema,
  events: ForkstoryWebMcpEventsSchema,
})

export const ForkstoryWebMcp = ForkstoryWebMcpDef.make({
  init: () => ({}),
  update: {
    RelayedMessage: ($, { message }) => $.emit(ForkstoryWebMcpEventsSchema.RequestedMessage({ message })),
  },
  view: (h) =>
    h.span
      .attrs({ id: "forkstory-webmcp", "aria-hidden": "true" })
      .attr("hidden", "")
      .onMount(
        RegisterForkstoryTools({ state: h.props }).pipe(
          Mount.map((message) => ForkstoryWebMcpMessageSchema.RelayedMessage({ message }))
        )
      ),
})
