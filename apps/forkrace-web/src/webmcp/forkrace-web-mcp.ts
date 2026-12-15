import { Mount, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { registerWebMcpToolsScoped } from "@forkscript-website/forkscript-runtime/webmcp"
import { Effect, Queue, Schema, Stream, SubscriptionRef } from "effect"

import type { Message } from "../app-message.ts"
import { AppMessage } from "../app-message.ts"
import { ForkraceStateSchema } from "./forkrace-state.ts"
import { forkracePort, forkraceTools } from "./forkrace-tools.ts"

export const RegisterForkraceTools = Mount.makeStream(
  "RegisterForkraceTools",
  { args: { state: ForkraceStateSchema } },
  (_node: HTMLElement, { state }, changes) =>
    Stream.callback<Message>(
      Effect.fnUntraced(function* registerTools(queue) {
        const latest = yield* SubscriptionRef.make(state)

        yield* changes.pipe(
          Stream.runForEach((next) => SubscriptionRef.set(latest, next.state)),
          Effect.forkScoped
        )

        const port = forkracePort(latest, (message) => {
          Queue.offerUnsafe(queue, message)
        })

        yield* registerWebMcpToolsScoped(forkraceTools(port))
      })
    )
)

export const ForkraceWebMcpMessageSchema = UiSchema.TaggedEnum({
  RelayedMessage: { message: AppMessage },
})

export type ForkraceWebMcpMessage = typeof ForkraceWebMcpMessageSchema.Type

export const ForkraceWebMcpEventsSchema = UiSchema.TaggedEnum({
  RequestedMessage: { message: AppMessage },
})

export type ForkraceWebMcpEvents = typeof ForkraceWebMcpEventsSchema.Type

const ForkraceWebMcpDef = Html.component({
  name: "ForkraceWebMcp",
  props: ForkraceStateSchema,
  model: Schema.Struct({}),
  message: ForkraceWebMcpMessageSchema,
  events: ForkraceWebMcpEventsSchema,
})

export const ForkraceWebMcp = ForkraceWebMcpDef.make({
  init: () => ({}),
  update: {
    RelayedMessage: ($, { message }) => $.emit(ForkraceWebMcpEventsSchema.RequestedMessage({ message })),
  },
  view: (h) =>
    h.span
      .attrs({ id: "forkrace-webmcp", "aria-hidden": "true" })
      .attr("hidden", "")
      .onMount(
        RegisterForkraceTools({ state: h.props }).pipe(
          Mount.map((message) => ForkraceWebMcpMessageSchema.RelayedMessage({ message }))
        )
      ),
})
