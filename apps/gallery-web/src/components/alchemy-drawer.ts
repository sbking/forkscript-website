import { Tabs } from "@effect/ui-kit"
import type { Html } from "@effect/ui/html"
import { Match, Option, Predicate, Schema } from "effect"

import { alchemyTriangle, badgeArt } from "#domain/badges"

import { PresetSchema, presets, readCapability, wiring } from "../alchemy/presets.ts"
import type { Action, WorkbenchNode } from "../alchemy/protocol.ts"
import { alarm, boardState, branchName, bytes, executionState, Message, selected, tabs } from "../alchemy/state.ts"
import type { Model } from "../alchemy/state.ts"
import { dispatch } from "../alchemy/workbench.ts"
import { AppMessage } from "../app-message.ts"
import type { AppMessageType } from "../app-message.ts"

type H = Html.H<AppMessageType>

const installCommand = "pnpm add @forkscript/alchemy forkscript effect alchemy"

const packageLinks = [
  ["npm", "https://www.npmjs.com/package/@forkscript/alchemy"],
  ["GitHub", "https://github.com/sbking/forkscript/tree/main/packages/alchemy"],
  ["alchemy.run", "https://alchemy.run"],
] as const

const adapters = ["/cloudflare", "/aws", "/sql", "/ai"] as const

const tabLabels = {
  "Guest.ts": ["Test live board", "Guest.ts"],
  "Alchemy.run.ts": ["How it wires in Effect", "Alchemy.run.ts"],
  "Fork tree": ["Fork tree", "Saved timelines"],
} as const

const reasons = [
  [
    "Infrastructure is an Effect",
    "You yield the bucket, Worker and Durable Object in TypeScript, beside the code that uses them.",
  ],
  [
    "Bindings follow the code",
    "The CapabilityGraph records what your Effect code requests and binds only that. A guest that reaches further is denied, even inside try/catch.",
  ],
  [
    "Pauses are stored, not replayed",
    "A checkpoint keeps the paused stack and heap as signed bytes in DO SQLite. Resume and fork continue from that line without running the earlier code again.",
  ],
] as const

const wireMarks = [
  ["J1", 'R2.Bucket("Invoices")'],
  ["U1", 'Sandbox.make("workbench"'],
  ["U2", 'storage: "sqlite"'],
  ["Y1", "makeDurableObjectRuntimeLayers(sandbox)"],
  ["J2", "webhook: {"],
] as const

const boardRefs = new Map([
  ["r2", "J1"],
  ["vm", "U1"],
  ["policy", "U1"],
  ["do", "U2"],
  ["alarm", "Y1"],
  ["webhook", "J2"],
])

const Ref = (h: H, name: string) => h.b.class("ref").children(name)

const Crest = (h: H) =>
  h.svg
    .class("crest")
    .attrs({
      viewBox: "0 0 24 24",
      fill: "none",
      "aria-hidden": "true",
      "stroke-width": "1.6",
      "stroke-linejoin": "round",
    })
    .children(
      h.circle.attrs({ cx: "12", cy: "12", r: "9.5", stroke: "#a3c473" }),
      h.path.attrs({ d: alchemyTriangle, stroke: "#edc888" }),
      h.circle.attrs({ cx: "12", cy: "12", r: "1.6", fill: "#d8835a" })
    )

const Wordmark = (h: H) =>
  h.svg
    .class("wordmark")
    .attrs({ viewBox: "30 57 120 34", fill: badgeArt.alchemy.ink, role: "img", "aria-label": "Alchemy" })
    .children(h.path.attrs({ d: badgeArt.alchemy.wordmark }))

const Plate = (h: H, model: Model) =>
  h.div.class("plate").children(
    h.h1.children(Crest(h), Wordmark(h), h.span.children("Installation Guide")),
    h.button.attr("id", "close-chassis").on("click", AppMessage.ClosedAlchemyChassis()).children("← Close chassis"),
    h.span
      .class("status", model.live && "live")
      .attr("role", "status")
      .children(model.live ? "Live Worker · DO + R2" : "API standby")
  )

const About = (h: H) =>
  h.section
    .class("about")
    .attr("aria-label", "What Alchemy is in Effect")
    .children(
      h.h2.children("Effect-native cloud infra + forkable JS sandboxes"),
      h.p.children(
        h.strong.children("Alchemy"),
        " is infrastructure as Effect code. It provisions this site's Cloudflare Worker, R2 bucket and SQLite Durable Object, and its ",
        h.code.children("CapabilityGraph"),
        " binds only what your code requests."
      ),
      h.p.children(
        h.strong.children("@forkscript/alchemy"),
        " runs untrusted guest JavaScript inside that stack. A guest can freeze mid-loop into DO SQLite, then resume or fork from a webhook or alarm."
      )
    )

const Install = (h: H) =>
  h.div.class("install").children(
    h.code.class("command").children(installCommand),
    h.p.class("adapters").children(
      "Adapters",
      adapters.map((name) => h.code.key(name).children(name))
    ),
    h.nav
      .attr("aria-label", "@forkscript/alchemy package")
      .children(
        packageLinks.map(([label, href]) =>
          h.a.key(label).attrs({ href, target: "_blank", rel: "noopener noreferrer" }).children(`${label} ↗`)
        )
      )
  )

const Header = (h: H, model: Model) => h.header.class("rail").children(Plate(h, model), About(h), Install(h))

interface Control {
  readonly action: Action
  readonly label: string
  readonly note?: string | undefined
  readonly disabled: boolean
}

const control = (h: H, { action, label, note, disabled }: Control) =>
  h.button
    .class("action", action)
    .attr("data-action", action)
    .disabled(disabled)
    .on("click", dispatch(Message.Submit({ action })))
    .children(label, note !== undefined && h.span.children(note))

const forkControl = (model: Model): Control => {
  const preset = presets[model.preset]
  const node = selected(model)
  const custom = model.fork !== preset.fork

  return {
    action: "fork",
    label: custom ? "Fork · custom JSON" : preset.actions[1],
    note: custom ? "from the box below" : preset.notes[1],
    disabled: model.busy !== null || node === undefined || node.status === "aborted",
  }
}

const Scenarios = (h: H, model: Model) =>
  h.div.class("scenarios").children(
    h.nav
      .class("presets")
      .attr("aria-label", "Test scenarios")
      .children(
        PresetSchema.literals.map((id) =>
          h.button
            .key(id)
            .attrs({ "data-preset": id, "aria-pressed": id === model.preset ? "true" : "false" })
            .disabled(model.busy !== null)
            .on("click", dispatch(Message.Preset({ id })))
            .children(presets[id].title)
        )
      ),
    h.p.class("brief").children(presets[model.preset].brief)
  )

const branchesOf = (tree: readonly WorkbenchNode[]) => [...new Map(tree.map((node) => [node.branchId, node])).values()]

const lineOf = (node?: WorkbenchNode) => (node?.location ? `line ${node.location.line}` : "the pause")

interface Story {
  readonly tone: "idle" | "busy" | "frozen" | "done" | "forked" | "halted"
  readonly step: string
  readonly text: string
}

const forkedStory = (tree: readonly WorkbenchNode[]): Story => {
  const branches = branchesOf(tree)
  const frozen = branches.find((node) => node.status === "suspended")

  return {
    tone: "forked",
    step: `Forked ×${branches.length} from one frozen checkpoint`,
    text: frozen
      ? `${branchName(frozen, tree)} is still frozen at ${lineOf(frozen)}. Continue it, or compare the timelines below.`
      : "Same paused line, separate outcomes in DO SQLite. Compare them below or open the Fork tree.",
  }
}

const completedStory = (model: Model, node?: WorkbenchNode): Story =>
  node
    ? {
        tone: "done",
        step: "Step 3/3 · Resumed! Now fork the same checkpoint",
        text: `MAIN finished, and its checkpoint is still intact in SQLite. Fork it below to continue from ${lineOf(node)} again, ${presets[model.preset].again}.`,
      }
    : {
        tone: "done",
        step: "Finished without pausing",
        text: "No checkpoint was saved. Add Alchemy.suspend, Alchemy.sleep or Alchemy.waitForWebhook to freeze one.",
      }

const narrate = (model: Model): Story => {
  const node = selected(model)
  const tree = model.reply?.tree ?? []

  return Match.value(executionState(model)).pipe(
    Match.when("running", (): Story => ({
      tone: "busy",
      step: "Running on the Worker",
      text: "U1 (ForkScript.Sandbox) is executing the guest inside this site's Durable Object.",
    })),
    Match.when("failed", (): Story => ({
      tone: "halted",
      step: "The guest failed",
      text: node
        ? "Its checkpoint is still in SQLite. Fork it to try another answer, or edit the code and re-run."
        : "Nothing was frozen. Edit the code and run it again.",
    })),
    Match.when("aborted", (): Story => ({
      tone: "halted",
      step: "Timeline aborted",
      text: "The guest's finally blocks ran, and this checkpoint can no longer fork. Re-run to freeze a new one.",
    })),
    Match.when("suspended", (): Story =>
      node === undefined || branchesOf(tree).length > 1
        ? forkedStory(tree)
        : {
            tone: "frozen",
            step: `Step 2/3 · Frozen at ${lineOf(node)} (${bytes(node.byteLength)} B in U2 DO SQLite)`,
            text: `The guest has exited, and its paused call stack lives in SQLite. ${presets[model.preset].paused}`,
          }
    ),
    Match.when("completed", (): Story =>
      branchesOf(tree).length > 1 ? forkedStory(tree) : completedStory(model, node)
    ),
    Match.when("idle", (): Story => ({
      tone: "idle",
      step: "Step 1/3 · Run the guest",
      text: "Click Run on Worker ▶ to execute this TypeScript inside U1 (ForkScript.Sandbox) on the real Cloudflare Worker behind this site.",
    })),
    Match.exhaustive
  )
}

const Narrator = (h: H, model: Model) => {
  const { tone, step, text } = narrate(model)
  const working = model.busy !== null && model.busy !== "tree"

  return h.div
    .class("narrator")
    .attrs({ role: "status", "data-state": working ? "busy" : tone })
    .children(h.h2.children(step), h.p.children(text))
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

interface CodeView {
  readonly lines: readonly string[]
  readonly editable: boolean
  readonly checkpoint?: number | undefined
  readonly frozen?: boolean
  readonly marks?: ReadonlyMap<number, string>
}

const CodeLines = (h: H, { lines, editable, checkpoint, frozen = false, marks }: CodeView) =>
  h.div
    .class("mirror")
    .attr("aria-hidden", editable ? "true" : undefined)
    .children(
      lines.map((line, i) => {
        const held = i + 1 === checkpoint
        const mark = marks?.get(i)

        return h.div.class("row", held && "stop", held && !frozen && "spent").children(
          h.span
            .class("gutter", held && "paused", mark !== undefined && "mark")
            .attr("aria-hidden", "true")
            .children(mark ?? String(i + 1)),
          h.span.class("statement").children(sourceLine(h, line || " "))
        )
      })
    )

const Editor = (h: H, model: Model) => {
  const lines = model.code.split("\n")
  const node = selected(model)
  const unchanged = model.reply !== null && model.code === model.ran
  const checkpoint = unchanged ? node?.location?.line : undefined
  const frozen = node?.status === "suspended"

  const position =
    checkpoint === undefined
      ? `${lines.length} lines · TypeScript`
      : `${frozen ? "Paused" : "Checkpoint"} at line ${checkpoint}`

  return h.div.class("editor").children(
    h.div.class("tools", unchanged && "ran").children(
      control(h, {
        action: "run",
        label: unchanged ? "Re-run ▶" : "Run on Worker ▶",
        disabled: model.busy !== null || !model.code.trim(),
      }),
      h.span.class("position", checkpoint !== undefined && "held").children(position),
      h.button
        .class("reset")
        .disabled(model.busy !== null)
        .on("click", dispatch(Message.Preset({ id: model.preset })))
        .children("Reset")
    ),
    h.div.class("source").children(
      CodeLines(h, { lines, editable: true, checkpoint, frozen }),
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
    )
  )
}

interface Verdict {
  readonly title: string
  readonly detail: string
}

const readReturned = Schema.decodeUnknownOption(Schema.Struct({ value: Schema.Json }))

const readFailure = Schema.decodeUnknownOption(Schema.Struct({ error: Schema.Struct({ message: Schema.String }) }))

const readFields = Schema.decodeUnknownOption(
  Schema.Struct({
    status: Schema.optionalKey(Schema.String),
    rail: Schema.optionalKey(Schema.String),
    amountUsd: Schema.optionalKey(Schema.Finite),
    totalUsd: Schema.optionalKey(Schema.Finite),
    etaHours: Schema.optionalKey(Schema.Finite),
    approver: Schema.optionalKey(Schema.String),
    reason: Schema.optionalKey(Schema.String),
    attempts: Schema.optionalKey(Schema.Array(Schema.String)),
  })
)

const describe = (value: Schema.Json): Verdict => {
  const fields = Option.getOrUndefined(readFields(value))
  const title = fields?.status ?? fields?.rail

  if (fields === undefined || title === undefined) {
    return { title: "Returned", detail: JSON.stringify(value) }
  }

  const amount = fields.totalUsd ?? fields.amountUsd

  const details = [
    amount === undefined ? undefined : `$${amount.toLocaleString("en-US")}`,
    fields.approver,
    fields.reason,
    fields.etaHours === undefined ? undefined : `arrives in ${fields.etaHours} h`,
    fields.attempts === undefined ? undefined : `${fields.attempts.length} attempts logged`,
  ]

  return {
    title: title === "settled-after-backoff" ? "settled" : title,
    detail: details.filter(Predicate.isString).join(" · "),
  }
}

const verdictOf = (outcome: Schema.Json | undefined, node?: WorkbenchNode): Verdict => {
  if (node?.status === "suspended") {
    return { title: "Frozen", detail: `${lineOf(node)} · ${bytes(node.byteLength)} B` }
  }

  if (Predicate.isTagged(outcome, "Completed")) {
    return Option.match(readReturned(outcome), {
      onNone: () => ({ title: "Finished", detail: "no return value" }),
      onSome: ({ value }) => describe(value),
    })
  }

  if (Predicate.isTagged(outcome, "Failed")) {
    return Option.match(readFailure(outcome), {
      onNone: () => ({ title: "Failed", detail: "The guest threw" }),
      onSome: ({ error }) => ({ title: "Failed", detail: error.message }),
    })
  }

  return { title: node?.status ?? "Finished", detail: node ? lineOf(node) : "" }
}

const Card = (h: H, model: Model, node: WorkbenchNode) => {
  const tree = model.reply?.tree ?? []
  const { title, detail } = verdictOf(node.outcome, node)
  const halted = node.status === "failed" || node.status === "aborted"

  return h.li
    .key(node.branchId)
    .class("card", node.branchId === tree[0]?.branchId && "main-branch", halted && "halted")
    .children(
      h.span.children(branchName(node, tree)),
      h.strong.children(title),
      h.p.children(detail),
      node.status === "suspended" &&
        node.id !== model.selected &&
        h.button.on("click", dispatch(Message.Select({ id: node.id }))).children("Continue this one")
    )
}

const Outcomes = (h: H, model: Model) => {
  const branches = branchesOf(model.reply?.tree ?? [])
  const settled = branches.some((node) => node.status !== "suspended" && node.status !== "running")
  const outcome = model.reply?.outcome

  if (branches.length === 0 && outcome !== undefined) {
    const { title, detail } = verdictOf(outcome)
    const failed = Predicate.isTagged(outcome, "Failed")

    return h.ol.class("cards", "single").children(
      h.li
        .key("run")
        .class("card", "main-branch", failed && "halted")
        .children(h.span.children("MAIN"), h.strong.children(title), h.p.children(detail))
    )
  }

  if (!settled) {
    return false
  }

  const shown = branches.length > 4 ? [...branches.slice(0, 1), ...branches.slice(-3)] : branches

  return h.section
    .class("outcomes")
    .attr("aria-label", "Timeline outcomes")
    .children(
      h.ol.class("cards", branches.length === 1 && "single").children(shown.map((node) => Card(h, model, node))),
      h.button
        .class("to-tree")
        .on("click", dispatch(Message.Tab({ value: tabs[2] })))
        .children(
          branches.length > shown.length ? `Inspect all ${branches.length} in Fork tree →` : "Inspect in Fork tree →"
        )
    )
}

const input = (h: H, model: Model, field: "resume" | "fork") => {
  const preset = presets[model.preset]
  const choice = field === "resume" ? 0 : 1

  return h.div.class("payload", `for-${field}`).children(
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

const Advanced = (h: H, model: Model, suspended: boolean) =>
  h.details
    .class("advanced")
    .children(
      h.summary.children(suspended ? "Custom JSON · Fail · Abort" : "Custom JSON"),
      h.div.class("inputs").children(suspended && input(h, model, "resume"), input(h, model, "fork")),
      suspended &&
        h.div
          .class("secondary")
          .children(
            control(h, { action: "fail", label: "Fail", disabled: model.busy !== null }),
            control(h, { action: "abort", label: "Abort", disabled: model.busy !== null })
          )
    )

const Countdown = (h: H, model: Model) => {
  if (alarm(model) === undefined) {
    return false
  }

  const { alarmRemainingMs } = boardState(model)

  return h.p
    .class("wake")
    .children(
      Ref(h, "Y1"),
      alarmRemainingMs > 0
        ? `DO Alarm wakes in ${(alarmRemainingMs / 1000).toFixed(1)} s`
        : "DO Alarm is waking the guest"
    )
}

const Actions = (h: H, model: Model, node: WorkbenchNode) => {
  const preset = presets[model.preset]
  const suspended = node.status === "suspended"
  const custom = model.resume !== preset.resume

  return h.div.class("switches").children(
    suspended &&
      control(h, {
        action: "resume",
        label: custom ? "Resume · custom JSON" : preset.actions[0],
        note: custom ? "from the box below" : preset.notes[0],
        disabled: model.busy !== null,
      }),
    control(h, forkControl(model)),
    suspended &&
      model.webhooks[node.id] !== undefined &&
      control(h, {
        action: "webhook",
        label: "Fire signed webhook",
        note: "HMAC-SHA256 → J2",
        disabled: model.busy !== null,
      })
  )
}

const Continuation = (h: H, model: Model) => {
  const node = selected(model)
  const actionable = node !== undefined && node.status !== "aborted" && node.status !== "running"

  if (model.reply === null) {
    return h.p
      .class("cue")
      .children(
        "Run the guest above to freeze a checkpoint in DO SQLite. Resume, Fork and Webhook actions light up here."
      )
  }

  return h.section
    .class("controls")
    .attr("aria-label", "Continue from the checkpoint")
    .children(
      Countdown(h, model),
      actionable && Actions(h, model, node),
      Outcomes(h, model),
      actionable && Advanced(h, model, node.status === "suspended")
    )
}

const Bench = (h: H, model: Model) =>
  h.div.class("guest").children(Scenarios(h, model), Narrator(h, model), Editor(h, model), Continuation(h, model))

const Legend = (h: H, model: Model) => {
  const { storedCount, webhookActive, alarmRemainingMs } = boardState(model)
  const status = executionState(model)
  const waking = alarmRemainingMs > 0

  const parts = [
    {
      ref: "J1",
      name: "R2.ReadBucket",
      job: "Holds the invoices the guest may read",
      reading: model.live ? `${model.keys.length} objects` : "standby",
      lit: model.live,
    },
    {
      ref: "U1",
      name: "ForkScript.Sandbox",
      job: "Runs the guest TypeScript",
      reading: status,
      lit: status !== "idle",
    },
    {
      ref: "U2",
      name: "DO.SQLite",
      job: "Stores each frozen checkpoint",
      reading: `${storedCount} stored`,
      lit: storedCount > 0,
    },
    {
      ref: "Y1",
      name: "DO.Alarm",
      job: "Wakes a sleeping guest",
      reading: waking ? `${(alarmRemainingMs / 1000).toFixed(1)} s` : "standby",
      lit: waking,
    },
    {
      ref: "J2",
      name: "HMAC.Webhook",
      job: "Continues a guest from a signed URL",
      reading: webhookActive ? "armed" : "standby",
      lit: webhookActive,
    },
  ]

  return h.dl.class("parts").children(
    parts.map(({ ref, name, job, reading, lit }) =>
      h.div
        .key(ref)
        .class("part", lit && "lit")
        .children(
          h.dt.children(Ref(h, ref), h.code.children(name)),
          h.dd.children(job),
          h.dd.class("reading").children(reading)
        )
    )
  )
}

const Wiring = (h: H, model: Model) => {
  const lines = wiring.split("\n")
  const marks = new Map(wireMarks.map(([ref, source]) => [lines.findIndex((line) => line.includes(source)), ref]))

  return h.div
    .class("wiring")
    .children(
      h.h2.children("Why Alchemy in Effect?"),
      h.ol
        .class("reasons")
        .children(
          reasons.map(([title, text]) => h.li.key(title).children(h.strong.children(title), h.p.children(text)))
        ),
      h.h2.children("Chips on the 3D board"),
      Legend(h, model),
      h.h2.children("Worker and Durable Object"),
      h.p.children("The stack behind this page, condensed. Gutter tags match the chips above."),
      CodeLines(h, { lines, editable: false, marks }),
      h.h2.children("Read-only capability equivalent"),
      h.p.children(
        "This board passes its bucket through env. In your stack, ReadBucket makes the binding read-only too."
      ),
      CodeLines(h, { lines: readCapability.split("\n"), editable: false })
    )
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
        h.dd.attr("title", node.parentId ?? "none").children(node.parentId?.slice(0, 8) ?? "none"),
        h.dt.children("byteLength"),
        h.dd.children(`${bytes(node.byteLength)} B`),
        h.dt.children("fingerprint"),
        h.dd.attr("title", node.fingerprint).children(node.fingerprint.slice(0, 12))
      ),
      h.h4.children("Input"),
      h.pre.children(JSON.stringify(node.input ?? null, null, 2)),
      h.h4.children(
        node.outcome === undefined ? "Payload" : "Outcome",
        h.span.class("summary").children(verdictOf(node.outcome, node).title)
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
  const origin = tree.find((n) => n.id === right?.parentId) ?? tree[0]
  const depths = new Map<string, number>()

  return h.div.class("tree").children(
    h.div
      .class("section-head")
      .children(
        h.h2.children("Timeline fork tree"),
        node !== undefined && control(h, { ...forkControl(model), label: "Fork", note: undefined }),
        Boolean(model.reply?.rootId) && control(h, { action: "tree", label: "Refresh", disabled: model.busy !== null })
      ),
    tree.length === 0 &&
      h.p.children("Run a guest to capture a checkpoint. Each fork then grows its own timeline from it."),
    origin &&
      h.div
        .class("origin")
        .attr("title", origin.id)
        .children(
          h.strong.children(`Frozen checkpoint · ${origin.id.slice(0, 8)}`),
          h.span.children(`${lineOf(origin)} · ${bytes(origin.byteLength)} B · sha ${origin.fingerprint.slice(0, 12)}`)
        ),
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

const refOf = (kind: string) => {
  const [family = ""] = kind.split(".")

  return boardRefs.get(family) ?? "U1"
}

const Trace = (h: H, model: Model) => {
  const counts = new Map<string, number>()

  const events = model.trace.map((event) => {
    const id = `${event.kind}-${event.atMs}`
    const occurrence = (counts.get(id) ?? 0) + 1
    counts.set(id, occurrence)

    return { event, key: `${id}:${occurrence}`, denied: event.kind === "policy.deny" }
  })

  if (events.length === 0) {
    return h.div
      .class("trace", "quiet")
      .children(h.h2.children("Capability trace"), h.span.children("Host calls appear here after a run"))
  }

  return h.details.class("trace").children(
    h.summary.children(
      h.h2.children("Capability trace"),
      h.span
        .class("total")
        .children(
          model.reply?.elapsedMs === undefined
            ? `${events.length} events`
            : `${events.length} events · ${model.reply.elapsedMs} ms`
        ),
      h.span
        .class("flow")
        .attr("aria-hidden", "true")
        .children(
          events.slice(-4).map(({ event, key, denied }) =>
            h.span
              .key(key)
              .class("hop", denied && "error")
              .children(Ref(h, refOf(event.kind)), event.kind)
          )
        )
    ),
    h.ol.children(
      events.map(({ event, key, denied }) =>
        h.li
          .key(key)
          .class(denied && "error")
          .children(
            Ref(h, refOf(event.kind)),
            h.strong.children(event.kind),
            traceDetail(h, event.detail || event.label)
          )
      )
    )
  )
}

const TabLabel = (h: H, model: Model, value: (typeof tabs)[number]) => {
  const [title, caption] = tabLabels[value]
  const { branchCount } = boardState(model)

  return [
    title,
    value === tabs[2] && branchCount > 0 && h.b.class("count").children(String(branchCount)),
    h.span.children(caption),
  ]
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
            .list(h.nav.class("tabs").attr("aria-label", "Installation guide"))
            .children(
              tabs.map((value) =>
                parts
                  .tab({ element: h.button.key(value).attr("data-tab", value), value })
                  .children(TabLabel(h, model, value))
              )
            ),
          parts
            .panel({ element: h.div.class("panel"), value: model.tab })
            ?.children(
              model.tab === tabs[0] && Bench(h, model),
              model.tab === tabs[1] && Wiring(h, model),
              model.tab === tabs[2] && Tree(h, model)
            ),
          model.error && h.p.class("error", "notice").attr("role", "alert").children(model.error),
          Trace(h, model)
        ),
  })

export const AlchemyDrawer = (h: H, model: Model) =>
  h.aside
    .class("service-bay", model.reply !== null && "has-run", model.busy === "tree" && "polling")
    .attrs({ id: "alchemy-drawer", "aria-label": "Alchemy Installation Guide" })
    .children(Header(h, model), Console(h, model))
