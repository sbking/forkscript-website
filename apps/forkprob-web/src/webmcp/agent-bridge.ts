import { Mount, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { registerWebMcpToolsScoped } from "@forkscript-website/forkscript-runtime/webmcp"
import { Effect, Queue, Schema, Stream, SubscriptionRef } from "effect"

import { AppMessage } from "../app-message.ts"
import type { Message } from "../app-message.ts"
import { ForkprobSnapshotSchema, forkprobWebMcpTools } from "./forkprob-tools.ts"
import type { ForkprobPort, LiveSnapshot } from "./forkprob-tools.ts"

export const ForkprobWebMcp = Mount.makeStream(
  "ForkprobWebMcp",
  { args: { snapshot: ForkprobSnapshotSchema } },
  (_node: HTMLElement, { snapshot }, changes) =>
    Stream.callback<Message>(
      Effect.fnUntraced(function* bridgeAgentTools(queue) {
        const live = yield* SubscriptionRef.make<LiveSnapshot>({ version: 0, snapshot })

        const port: ForkprobPort = {
          current: SubscriptionRef.get(live),
          changes: SubscriptionRef.changes(live),
          dispatch: (message) =>
            Effect.sync(() => {
              Queue.offerUnsafe(queue, message)
            }),
        }

        const tools = yield* forkprobWebMcpTools(port)
        yield* registerWebMcpToolsScoped(tools)
        yield* Stream.runForEach(changes, (next) =>
          SubscriptionRef.update(live, (previous) => ({ version: previous.version + 1, snapshot: next.snapshot }))
        )
      })
    )
)

export const AgentBridgeProps = Schema.Struct({ snapshot: ForkprobSnapshotSchema })

export const AgentBridgeMessage = UiSchema.TaggedEnum({
  ReceivedAgentRequest: { message: AppMessage },
})

export const AgentBridgeEvents = UiSchema.TaggedEnum({
  RequestedByAgent: { message: AppMessage },
})

const AgentBridgeDef = Html.component({
  name: "AgentBridge",
  props: AgentBridgeProps,
  model: Schema.Struct({}),
  message: AgentBridgeMessage,
  events: AgentBridgeEvents,
})

export const AgentBridge = AgentBridgeDef.make({
  init: () => ({}),
  update: {
    ReceivedAgentRequest: ($, { message }) => $.emit(AgentBridgeEvents.RequestedByAgent({ message })),
  },
  view: (h) =>
    h.div
      .class("agent-bridge")
      .attrs({ id: "forkprob-webmcp", hidden: "", "aria-hidden": "true" })
      .onMount(
        ForkprobWebMcp({ snapshot: h.props.snapshot }).pipe(
          Mount.map((message) => AgentBridgeMessage.ReceivedAgentRequest({ message }))
        )
      ),
})
