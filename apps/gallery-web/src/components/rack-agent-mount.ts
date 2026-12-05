import { Mount } from "@effect/ui"
import { registerWebMcpToolsScoped } from "@forkscript-website/forkscript-runtime/webmcp"
import { Effect, Option, Queue, Stream, SubscriptionRef } from "effect"

import type { AppMessageType } from "../app-message.ts"
import type { RackAgentPort, RackAgentState } from "./rack-agent-tools.ts"
import { rackAgentTools, RackAgentStateSchema } from "./rack-agent-tools.ts"

export interface VersionedRackState {
  readonly version: number
  readonly state: RackAgentState
}

export const SettleBudget = "1500 millis"

export const settledAfter = (
  ref: SubscriptionRef.SubscriptionRef<VersionedRackState>,
  start: number
): Effect.Effect<RackAgentState> =>
  SubscriptionRef.changes(ref).pipe(
    Stream.filter((entry) => entry.version > start && entry.state.settled),
    Stream.runHead,
    Effect.timeoutOption(SettleBudget),
    Effect.map(Option.flatten),
    Effect.flatMap((found) =>
      Option.match(found, {
        onNone: () => SubscriptionRef.get(ref),
        onSome: (entry) => Effect.succeed(entry),
      })
    ),
    Effect.map((entry) => entry.state)
  )

export const makeRackAgentPort = (
  ref: SubscriptionRef.SubscriptionRef<VersionedRackState>,
  offer: (message: AppMessageType) => void
): RackAgentPort => ({
  current: () => SubscriptionRef.getUnsafe(ref).state,
  dispatch: (messages) =>
    Effect.gen(function* dispatchRackMessages() {
      const { version } = yield* SubscriptionRef.get(ref)

      for (const message of messages) {
        offer(message)
      }

      return yield* settledAfter(ref, version)
    }),
})

export const MountRackAgentTools = Mount.makeStream(
  "MountRackAgentTools",
  { args: { state: RackAgentStateSchema } },
  (_node: HTMLElement, initial, changes) =>
    Stream.callback<AppMessageType>(
      Effect.fnUntraced(function* attachRackAgentTools(queue) {
        const ref = yield* SubscriptionRef.make<VersionedRackState>({ version: 0, state: initial.state })

        yield* Stream.runForEach(changes, ({ state }) =>
          SubscriptionRef.update(ref, (entry) => ({ version: entry.version + 1, state }))
        ).pipe(Effect.forkScoped)

        const port = makeRackAgentPort(ref, (message) => {
          Queue.offerUnsafe(queue, message)
        })

        yield* registerWebMcpToolsScoped(rackAgentTools(port))
      })
    )
)
