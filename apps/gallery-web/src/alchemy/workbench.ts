import { Command, Subscription } from "@effect/ui"
import { Clock, Effect, Match, Option, Schema, Stream } from "effect"

import { AppMessage } from "../app-message.ts"
import type { PcbPart } from "../render/rack3d/pcb-geometry.ts"
import { presets } from "./presets.ts"
import { RequestDataSchema } from "./protocol.ts"
import type { Action, Reply } from "./protocol.ts"
import { alarm, boardState, executionState, initial, Message, selected, tabs } from "./state.ts"
import type { Model } from "./state.ts"
import { WorkbenchApi } from "./workbench-api.ts"

export const dispatch = (event: typeof Message.Type) => AppMessage.Workbench({ event })

const monitor = Subscription.make(
  "worker-health",
  Stream.tick("30 seconds").pipe(
    Stream.mapEffect(() =>
      Effect.gen(function* checkWorker() {
        const api = yield* WorkbenchApi
        const live = yield* api.health.pipe(Effect.orElseSucceed(() => false))
        const keys = live ? yield* api.invoices.pipe(Effect.orElseSucceed(() => [])) : []

        return dispatch(Message.Connected({ live, keys }))
      })
    )
  )
)

const ticks = Subscription.make(
  "alarm",
  Stream.tick("250 millis").pipe(
    Stream.mapEffect(() => Clock.currentTimeMillis),
    Stream.map((now) => dispatch(Message.Tick({ now })))
  )
)

export class Execute extends Command.Service<Execute>()("alchemy/Execute", {
  args: RequestDataSchema.fields,
  success: Message,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* execute() {
      const api = yield* WorkbenchApi

      return (data) =>
        api.request(data).pipe(
          Effect.zipWith(Clock.currentTimeMillis, (reply, now) =>
            Message.Received({ action: data.action, reply, now })
          ),
          Effect.catchTag("ApiError", (failure) =>
            Effect.succeed(Message.Error({ message: failure.message, trace: failure.trace ?? [] }))
          )
        )
    })
  )
}

const parse = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json))

const suspended = Schema.decodeUnknownOption(
  Schema.Struct({ checkpointId: Schema.String, webhookUrl: Schema.optionalKey(Schema.String) })
)

const requestFor = (model: Model, action: Action, value: Schema.Json) => {
  const body = Match.value(action).pipe(
    Match.when("run", () => ({ code: model.code, preset: model.preset })),
    Match.when("webhook", () => value),
    Match.when("fork", () => ({ value, label: presets[model.preset].label })),
    Match.when("fail", () => ({ error: "Rejected by operator" })),
    Match.when("abort", () => ({ reason: "Aborted by operator" })),
    Match.orElse(() => ({ value }))
  )

  const id = action === "webhook" ? (model.webhooks[model.selected] ?? "") : model.selected

  return Execute.make({ action, id, body, root: model.reply?.rootId ?? "" })
}

const nextNode = (model: Model, action: Action, reply: Reply) => {
  const current = reply.tree.find((node) => node.id === model.selected)
  const paused = Option.getOrUndefined(suspended(reply.outcome))

  if (paused) {
    return paused.checkpointId
  }

  if (action === "webhook" || action === "fork") {
    const before = new Set(model.reply?.tree.map((node) => node.id))

    return reply.tree.find((node) => !before.has(node.id))?.id ?? model.selected
  }

  if (action === "tree" && current?.status === "completed" && selected(model)?.status !== "completed") {
    return (
      reply.tree.find((node) => node.parentId === current.id && node.branchId === current.branchId)?.id ?? current.id
    )
  }

  return current?.id ?? reply.tree[0]?.id ?? ""
}

const received = (model: Model, action: Action, reply: Reply, now: number): Model => {
  const paused = Option.getOrUndefined(suspended(reply.outcome))
  const webhooks = action === "run" ? {} : model.webhooks
  const offset = reply.serverNowMs === undefined ? model.offset : reply.serverNowMs - now
  const previous = action === "run" ? [] : model.trace
  const elapsedMs = action === "run" ? reply.elapsedMs : (model.reply?.elapsedMs ?? 0) + (reply.elapsedMs ?? 0)
  const events = reply.trace ?? []

  const verified =
    action === "webhook" && !events.some((event) => event.kind === "webhook.verify")
      ? [{ kind: "webhook.verify", label: "Sandbox.webhook", detail: "verified", atMs: now }]
      : []

  return {
    ...model,
    reply: elapsedMs === undefined ? reply : { ...reply, elapsedMs },
    trace: [...previous, ...events, ...verified].slice(-64),
    ran: action === "run" ? model.code : model.ran,
    selected: nextNode(model, action, reply),
    busy: null,
    now,
    offset,
    nextPoll: now + 800,
    webhooks: paused?.webhookUrl === undefined ? webhooks : { ...webhooks, [paused.checkpointId]: paused.webhookUrl },
  }
}

export const subscriptions = (model: Model) => (alarm(model) === undefined ? [monitor] : [monitor, ticks])

interface Transition {
  readonly model: Model
  readonly command?: ReturnType<typeof requestFor>
}

const submit = (model: Model, action: Action): Transition => {
  if (model.busy !== null || (action !== "run" && action !== "tree" && !selected(model))) {
    return { model }
  }

  const needsValue = action === "resume" || action === "fork" || action === "webhook"
  const value = needsValue ? parse(action === "fork" ? model.fork : model.resume) : Option.some(null)

  if (Option.isNone(value)) {
    return { model: { ...model, error: "Enter valid JSON for the selected action." } }
  }

  return { model: { ...model, busy: action, error: "" }, command: requestFor(model, action, value.value) }
}

export const updateWorkbench = (model: Model, event: typeof Message.Type): Transition =>
  Match.valueTags(event, {
    Connected: ({ live, keys }) => ({ model: { ...model, live, keys } }),
    Preset: ({ id }) => ({
      model: model.busy === null ? { ...initial(id), live: model.live, keys: model.keys } : model,
    }),
    Tab: ({ value }) => ({ model: { ...model, tab: value } }),
    Edit: ({ field, value }) => ({ model: { ...model, [field]: value } }),
    Select: ({ id }) => ({ model: { ...model, selected: id } }),
    RunGuest: () => submit({ ...model, tab: tabs[0] }, "run"),
    Submit: ({ action }) => submit(model, action),
    Received: ({ action, reply, now }) => ({ model: received(model, action, reply, now) }),
    Error: ({ message, trace }) => ({
      model: { ...model, busy: null, error: message, trace: [...model.trace, ...trace].slice(-64) },
    }),
    Tick: ({ now }) =>
      model.busy !== null || model.error !== "" || now < model.nextPoll || alarm(model) === undefined
        ? { model: { ...model, now } }
        : submit({ ...model, now }, "tree"),
  })

export const activatePart = (model: Model, part: PcbPart) => {
  if (part === "door") {
    return AppMessage.ClosedAlchemyChassis()
  }

  if (part === "u1") {
    return dispatch(
      executionState(model) === "idle" && model.code.trim() ? Message.RunGuest() : Message.Tab({ value: tabs[0] })
    )
  }

  if (part === "u2") {
    return dispatch(Message.Tab({ value: tabs[2] }))
  }

  if (part === "j2" && boardState(model).webhookActive) {
    return dispatch(Message.Submit({ action: "webhook" }))
  }

  return dispatch(Message.Preset({ id: part === "y1" ? "retry-alarm" : "invoice-approval" }))
}
