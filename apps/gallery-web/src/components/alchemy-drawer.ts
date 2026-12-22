import { Tabs } from "@effect/ui-kit"
import type { Html } from "@effect/ui/html"
import { Predicate } from "effect"

import { PresetSchema, presets, readCapability, wiring } from "../alchemy/presets.ts"
import type { Action, WorkbenchNode } from "../alchemy/protocol.ts"
import { branchName, bytes, executionState, Message, selected, tabs } from "../alchemy/state.ts"
import type { Model } from "../alchemy/state.ts"
import { dispatch } from "../alchemy/workbench.ts"
import { AppMessage } from "../app-message.ts"
import type { AppMessageType } from "../app-message.ts"

type H = Html.H<AppMessageType>

const Header = (h: H, model: Model) =>
  h.header.class("rail").children(
    h.div.class("plate").children(
      h.button.attr("id", "close-chassis").on("click", AppMessage.ClosedAlchemyChassis()).children("← Close chassis"),
      h.h1.children("Alchemy Service Bay"),
      h.span
        .class("status", model.live && "live")
        .attr("role", "status")
        .children(model.live ? "Live Worker · DO + R2" : "API standby")
    ),
    h.nav
      .class("presets")
      .attr("aria-label", "Cartridge presets")
      .children(
        PresetSchema.literals.map((id, i) =>
          h.button
            .key(id)
            .attrs({ "data-preset": id, "aria-pressed": id === model.preset ? "true" : "false" })
            .disabled(model.busy !== null)
            .on("click", dispatch(Message.Preset({ id })))
            .children(h.span.children(`0${i + 1}`), " ", presets[id].title)
        )
      )
  )

const control = (h: H, action: Action, label: string, disabled: boolean) =>
  h.button
    .class("action", action)
    .attr("data-action", action)
    .disabled(disabled)
    .on("click", dispatch(Message.Submit({ action })))
    .children(label)

const input = (h: H, model: Model, field: "resume" | "fork") => {
  const preset = presets[model.preset]
  const choice = field === "resume" ? 0 : 1

  return h.div.class("payload").children(
    h.div.children(
      h.label.attr("for", field).children(`${field} JSON`),
      h.button
        .attr("aria-label", `Use ${preset.choices[choice]} for ${field}`)
        .on("click", dispatch(Message.Edit({ field, value: preset[field] })))
        .children(preset.choices[choice])
    ),
    h.textarea
      .attrs({ id: field, rows: "2", spellcheck: "false" })
      .value(model[field])
      .on("input", ({ value }) => dispatch(Message.Edit({ field, value })))
  )
}

const Outcome = (h: H, model: Model) => {
  const node = selected(model)
  const status = executionState(model)
  const outcome = node ? node.outcome : model.reply?.outcome

  return (
    model.tab === tabs[0] &&
    status !== "suspended" &&
    outcome !== undefined &&
    h.div
      .class("result")
      .children(
        h.h3.children(`Last outcome · ${node ? branchName(node, model.reply?.tree ?? []) : "MAIN"}`),
        h.pre.children(JSON.stringify(outcome))
      )
  )
}

const Controls = (h: H, model: Model) => {
  const node = selected(model)
  const locked = model.busy !== null
  const suspended = node?.status === "suspended"
  const canBranch = node !== undefined && node.status !== "aborted"
  const webhook = model.webhooks[model.selected]
  const status = executionState(model)
  const display = status === "idle" ? "No checkpoint" : status

  return h.section
    .class("controls")
    .children(
      h.div
        .class("section-head")
        .children(
          h.h2.children("Continuation"),
          h.span.attr("role", "status").children(model.busy !== null && model.busy !== "tree" ? "Worker busy" : display)
        ),
      h.div.class("inputs").children(input(h, model, "resume"), input(h, model, "fork")),
      h.div
        .class("switches")
        .children(
          control(h, "resume", "Resume", locked || !suspended),
          control(h, "fork", "Fork branch", locked || !canBranch),
          control(h, "webhook", "Fire webhook", locked || !suspended || webhook === undefined)
        ),
      h.div
        .class("switches", "secondary")
        .children(control(h, "fail", "Fail", locked || !suspended), control(h, "abort", "Abort", locked || !suspended)),
      model.error && h.p.class("error").attr("role", "alert").children(model.error),
      Outcome(h, model)
    )
}

const sourceLine = (h: H, line: string) => {
  const fragments = line.split(
    /(?<token>"(?:[^"\\]|\\.)*"|\b(?:import|from|as|yield|function|const|let|if|return|for|true|false|Alchemy|Cloudflare|Effect|Layer|Sandbox|readInvoice|\d[\d_]*)\b)/gu
  )

  return fragments.map((part, i) => {
    if (i % 2 === 0) {
      return part
    }

    const tone = part.startsWith('"') ? "literal" : "keyword"

    return h.span.class(tone).children(part)
  })
}

const CodeLines = (h: H, lines: readonly string[], editable: boolean, paused?: number) =>
  h.div
    .class("mirror")
    .attr("aria-hidden", editable ? "true" : undefined)
    .children(
      lines.map((line, i) =>
        h.div.class("row", i + 1 === paused && "stop").children(
          h.span
            .class("gutter", i + 1 === paused && "paused")
            .attr("aria-hidden", "true")
            .children(String(i + 1)),
          h.span.class("statement").children(sourceLine(h, line || " "))
        )
      )
    )

const Editor = (h: H, model: Model) => {
  const lines = model.code.split("\n")
  const node = selected(model)
  const paused = node?.status === "suspended" && model.code === model.ran ? node.location?.line : undefined

  return h.div.class("guest").children(
    h.div.class("tools", node?.status === "suspended" && "suspended").children(
      control(
        h,
        "run",
        node?.status === "suspended" ? "Re-run ▶" : "Run on Worker ▶",
        model.busy !== null || !model.code.trim()
      ),
      h.button
        .class("reset")
        .disabled(model.busy !== null)
        .on("click", dispatch(Message.Preset({ id: model.preset })))
        .children("Reset")
    ),
    h.div.class("source").children(
      CodeLines(h, lines, true, paused),
      h.textarea
        .class("code")
        .attrs({
          wrap: "off",
          readonly: model.busy === "run" ? "" : undefined,
          spellcheck: "false",
          autocapitalize: "off",
          autocomplete: "off",
          "aria-label": "Guest TypeScript",
          maxlength: "8192",
          rows: "1",
        })
        .value(model.code)
        .on("input", ({ value }) => dispatch(Message.Edit({ field: "code", value })))
    ),
    h.div
      .class("source-foot")
      .children(
        h.span.children(paused === undefined ? `${lines.length} lines` : `Paused at line ${paused}`),
        h.span.children("TypeScript")
      )
  )
}

const summary = (node: WorkbenchNode) => {
  const { outcome, status } = node

  if (status !== "completed" || !Predicate.isTagged(outcome, "Completed") || !Predicate.hasProperty(outcome, "value")) {
    return status
  }

  const { value } = outcome

  if (Predicate.hasProperty(value, "status") && Predicate.isString(value.status)) {
    return value.status === "settled-after-backoff" ? "settled" : value.status
  }

  return status
}

const Inspector = (h: H, node: WorkbenchNode, tree: readonly WorkbenchNode[]) =>
  h.div
    .class("inspect", node.branchId === tree[0]?.branchId && "main-branch")
    .children(
      h.h3.children(branchName(node, tree)),
      h.dl.children(
        h.dt.children("branchId"),
        h.dd.attr("title", node.branchId).children(node.branchId.slice(0, 8)),
        h.dt.children("parentId"),
        h.dd.attr("title", node.parentId ?? "—").children(node.parentId?.slice(0, 8) ?? "—"),
        h.dt.children("byteLength"),
        h.dd.children(`${bytes(node.byteLength)} B`),
        h.dt.children("fingerprint"),
        h.dd.attr("title", node.fingerprint).children(node.fingerprint.slice(0, 12))
      ),
      h.h4.children("Input"),
      h.pre.children(JSON.stringify(node.input ?? null, null, 2)),
      h.h4.children(
        node.outcome === undefined ? "Payload" : "Outcome",
        h.span.class("summary").children(summary(node))
      ),
      h.pre.children(JSON.stringify(node.outcome ?? node.payload ?? null, null, 2))
    )

const Tree = (h: H, model: Model) => {
  const tree = model.reply?.tree ?? []
  const node = selected(model)
  const main = tree[0]?.branchId
  const onMain = node?.branchId === main
  const left = onMain ? node : tree[0]
  const right = onMain ? tree.find((n) => n.branchId !== main) : node
  const shared = left !== undefined && right?.parentId === left.id
  const depths = new Map<string, number>()

  return h.div.class("tree").children(
    h.div
      .class("section-head")
      .children(
        h.h2.children("Timeline fork tree"),
        Boolean(model.reply?.rootId) && control(h, "tree", "Refresh", model.busy !== null)
      ),
    tree.length === 0 && h.p.children("Run a guest to capture a checkpoint."),
    shared &&
      h.div
        .class("origin")
        .attr("title", left.id)
        .children(`Frozen checkpoint · ${left.id.slice(0, 8)}`),
    tree.map((n) => {
      const depth = n.parentId === undefined ? 0 : (depths.get(n.parentId) ?? 0) + 1
      depths.set(n.id, depth)

      const level = shared ? Math.max(0, depth - 1) : depth
      const joint = n === left && shared ? "├─" : "└─"
      const prefix = !shared && depth === 0 ? "●" : `${"  ".repeat(Math.min(level, 5))}${joint}`

      return h.button
        .key(n.id)
        .class("node", n.branchId === main && "main-branch")
        .attrs({ "data-node": n.id, "aria-pressed": n.id === model.selected ? "true" : "false" })
        .on("click", dispatch(Message.Select({ id: n.id })))
        .children(h.span.children(`${prefix} ${branchName(n, tree)}`), n.status)
    }),
    left && h.div.class("diff").children(Inspector(h, left, tree), right && Inspector(h, right, tree))
  )
}

const traceDetail = (h: H, text: string) => {
  const compact = text.replaceAll(
    /\b(?<start>[\da-f]{8})-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{6}(?<end>[\da-f]{6})\b/giu,
    "$<start>…$<end>"
  )

  return h.span.attr("title", compact === text ? undefined : text).children(compact)
}

const Trace = (h: H, model: Model) => {
  const { trace } = model
  const counts = new Map<string, number>()

  const keyFor = (id: string) => {
    const occurrence = (counts.get(id) ?? 0) + 1
    counts.set(id, occurrence)

    return `${id}:${occurrence}`
  }

  return h.section.class("trace").children(
    h.div
      .class("section-head")
      .children(
        h.h2.children("Capability trace"),
        h.span.children(model.reply?.elapsedMs === undefined ? "— ms" : `${model.reply.elapsedMs} ms`)
      ),
    trace.length === 0 && h.p.children("Run the guest to trace host calls and checkpoints."),
    h.ol.children(
      trace.map((event) =>
        h.li
          .key(keyFor(`${event.kind}-${event.atMs}`))
          .class(event.kind === "policy.deny" && "error")
          .children(h.strong.children(event.kind), traceDetail(h, event.detail || event.label))
      )
    )
  )
}

const Console = (h: H, model: Model) =>
  Tabs(h, {
    key: "console",
    props: { value: model.tab, activateOnFocus: true, tabs: tabs.map((value) => ({ value })) },
    onEmit: { Selected: ({ value }) => dispatch(Message.Tab({ value })) },
    view: (parts) =>
      parts
        .root(h.section.class("console"))
        .children(
          parts
            .list(h.nav.class("tabs").attr("aria-label", "Workbench"))
            .children(
              tabs.map((value) =>
                parts.tab({ element: h.button.key(value).attr("data-tab", value), value }).children(value)
              )
            ),
          parts
            .panel({ element: h.div.class("panel"), value: model.tab })
            ?.children(
              model.tab === tabs[0] && Editor(h, model),
              model.tab === tabs[1] &&
                h.div
                  .class("wiring")
                  .children(
                    h.h2.children("Worker and Durable Object"),
                    CodeLines(h, wiring.split("\n"), false),
                    h.h2.children("Read-only capability equivalent"),
                    CodeLines(h, readCapability.split("\n"), false)
                  ),
              model.tab === tabs[2] && Tree(h, model)
            ),
          model.tab !== tabs[1] && Controls(h, model),
          Trace(h, model)
        ),
  })

export const AlchemyDrawer = (h: H, model: Model) =>
  h.aside
    .class("service-bay")
    .attrs({ id: "alchemy-drawer", "aria-label": "Alchemy Service Bay" })
    .children(Header(h, model), Console(h, model))
