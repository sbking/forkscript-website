import { Mount } from "@effect/ui"
import { Effect, Schema } from "effect"

const FinishedTransition = Schema.TaggedStruct("FinishedTransition", { value: Schema.String })

export const leftPanel = (value: string) => FinishedTransition.make({ value })

export const LeavePanel = Mount.make(
  "LeavePanel",
  { args: { value: Schema.String } },
  (_node: HTMLElement, { value }) => Effect.succeed(leftPanel(value))
)
