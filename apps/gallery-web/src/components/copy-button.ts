import { Mount } from "@effect/ui"
import { Effect, Queue, Schema, Stream } from "effect"

import type { CopyTarget } from "../app-message.ts"
import { CopyTargetSchema } from "../app-message.ts"

export const MountCopyButton = Mount.makeStream(
  "MountCopyButton",
  { args: { text: Schema.String, target: CopyTargetSchema } },
  (node: HTMLButtonElement, initial) =>
    Stream.callback<CopyTarget>(
      Effect.fnUntraced(function* attachCopy(queue) {
        const onClick = () => {
          if (globalThis.navigator?.clipboard?.writeText !== undefined) {
            void globalThis.navigator.clipboard.writeText(initial.text)
          }

          Queue.offerUnsafe(queue, initial.target)
        }

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            node.addEventListener("click", onClick)
          }),
          () =>
            Effect.sync(() => {
              node.removeEventListener("click", onClick)
            })
        )
      })
    )
)
