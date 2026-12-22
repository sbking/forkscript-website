import { UiSchema } from "@effect/ui"
import { Predicate, Schema } from "effect"

import type { PcbBoardState } from "../render/rack3d/pcb-texture.ts"
import { PresetSchema, presets } from "./presets.ts"
import type { Preset } from "./presets.ts"
import { ActionSchema, CapabilityEvent, ReplySchema } from "./protocol.ts"
import type { WorkbenchNode } from "./protocol.ts"

export const tabs = ["Guest.ts", "Alchemy.run.ts", "Fork tree"] as const

const Field = Schema.Literals(["code", "resume", "fork"])

export const Message = UiSchema.TaggedEnum({
  Connected: { live: Schema.Boolean, keys: Schema.Array(Schema.String) },
  Preset: { id: PresetSchema },
  Tab: { value: Schema.String },
  Edit: { field: Field, value: Schema.String },
  Select: { id: Schema.String },
  RunGuest: {},
  Submit: { action: ActionSchema },
  Received: { action: ActionSchema, reply: ReplySchema, now: Schema.Finite },
  Error: { message: Schema.String, trace: Schema.Array(CapabilityEvent) },
  Tick: { now: Schema.Finite },
})

export const ModelSchema = Schema.Struct({
  preset: PresetSchema,
  code: Schema.String,
  ran: Schema.String,
  resume: Schema.String,
  fork: Schema.String,
  live: Schema.Boolean,
  keys: Schema.Array(Schema.String),
  tab: Schema.String,
  reply: Schema.NullOr(ReplySchema),
  selected: Schema.String,
  webhooks: Schema.Record(Schema.String, Schema.String),
  busy: Schema.NullOr(ActionSchema),
  error: Schema.String,
  trace: Schema.Array(CapabilityEvent),
  now: Schema.Finite,
  offset: Schema.Finite,
  nextPoll: Schema.Finite,
})

export type Model = typeof ModelSchema.Type

export const initial = (preset: Preset): Model => ({
  preset,
  code: presets[preset].code,
  ran: "",
  resume: presets[preset].resume,
  fork: presets[preset].fork,
  live: false,
  keys: [],
  tab: tabs[0],
  reply: null,
  selected: "",
  webhooks: {},
  busy: null,
  error: "",
  trace: [],
  now: 0,
  offset: 0,
  nextPoll: 0,
})

export const selected = (model: Model) => model.reply?.tree.find((node) => node.id === model.selected)

export const branchName = (node: WorkbenchNode, tree: readonly WorkbenchNode[]) => {
  const id = node.branchId.slice(0, 8)

  if (node.branchId === tree[0]?.branchId) {
    return `MAIN · ${id}`
  }

  const label = tree.find((entry) => entry.branchId === node.branchId && entry.label !== undefined)?.label

  if (label === undefined || label.length === 0 || label.length > 16) {
    return `FORK · ${id}`
  }

  return tree.some((entry) => entry.branchId !== node.branchId && entry.label === label)
    ? `FORK · ${id}`
    : `${label.toUpperCase()} · ${id}`
}

export const bytes = (length: number) => length.toLocaleString("en-US")

export const executionState = (model: Model) => {
  if (model.busy === "run") {
    return "running"
  }

  const node = selected(model)

  if (node) {
    return node.status
  }

  const outcome = model.reply?.outcome

  if (Predicate.isTagged(outcome, "Completed")) {
    return "completed"
  }

  return Predicate.isTagged(outcome, "Failed") ? "failed" : "idle"
}

export const wakeAt = (node: WorkbenchNode): number | undefined => {
  const { timing } = node

  const relative = timing?.after === undefined ? undefined : node.createdAt + timing.after

  return node.status === "suspended" || node.status === "running"
    ? (timing?.wakeAt ?? timing?.at ?? relative)
    : undefined
}

export const alarm = (model: Model) =>
  model.reply?.tree.flatMap((node) => wakeAt(node) ?? []).toSorted((a, b) => a - b)[0]

export const PcbStateSchema = Schema.Struct({
  status: Schema.Literals(["idle", "suspended", "completed", "running", "failed", "aborted"]),
  branchCount: Schema.Int,
  storedCount: Schema.Int,
  version: Schema.optionalKey(Schema.Int),
  effect: Schema.optionalKey(Schema.String),
  checkpointId: Schema.optionalKey(Schema.String),
  location: Schema.optionalKey(Schema.Struct({ line: Schema.Int, column: Schema.Int })),
  byteLength: Schema.optionalKey(Schema.Finite),
  fingerprint: Schema.optionalKey(Schema.String),
  webhookActive: Schema.Boolean,
  alarmRemainingMs: Schema.Finite,
})

export const boardState = (model: Model): typeof PcbStateSchema.Type => {
  const node = selected(model)
  const tree = model.reply?.tree ?? []
  const wake = alarm(model)

  return {
    status: executionState(model),
    branchCount: new Set(tree.map((entry) => entry.branchId)).size,
    storedCount: tree.length,
    webhookActive: node?.status === "suspended" && model.webhooks[node.id] !== undefined,
    alarmRemainingMs: wake === undefined ? 0 : Math.max(0, wake - model.now - model.offset),
    ...(node && {
      version: node.version,
      effect: node.effect,
      checkpointId: node.id,
      byteLength: node.byteLength,
      fingerprint: node.fingerprint,
      ...(node.location && { location: node.location }),
    }),
  } satisfies PcbBoardState
}
