import { Schema } from "effect"

export const PresetSchema = Schema.Literals(["invoice-approval", "retry-alarm", "speculative-fork"])

export type Preset = typeof PresetSchema.Type

export const presets = {
  "invoice-approval": {
    title: "Invoice approval",
    brief: "Reads an invoice from R2, then freezes until someone approves or rejects it.",
    code: `const invoice = readInvoice("inv-4091.json")
const vote = Alchemy.waitForWebhook("finance.approval", {
  payload: {
    vendor: invoice.vendor, amountUsd: invoice.amountUsd,
    risk: invoice.risk,
  },
  mode: "fork", ttlMs: 300_000,
})
if (!vote?.approved) {
  const reason = vote?.note ?? "rejected"
  return { status: "held", invoice: invoice.id, reason }
}
return {
  status: "paid", invoice: invoice.id,
  amountUsd: invoice.amountUsd, approver: vote.approver,
}`,
    resume: '{"approved": true,\n "approver": "cfo@acme.io"}',
    fork: '{"approved": false,\n "note": "missing PO number"}',
    label: "reject-branch",
    choices: ["Approve", "Reject"],
    actions: ["Resume · Approve", "Fork · Reject"],
    notes: ["cfo@acme.io", "missing PO number"],
    paused: "Approve it, fire the signed webhook, or fork the rejection from this exact line.",
    again: "with the other answer",
  },
  "retry-alarm": {
    title: "Retry alarm",
    brief: "Backs off for 3 seconds, twice. A Durable Object alarm wakes the same loop.",
    code: `const invoice = readInvoice("inv-4093.json")
const log = []
for (let attempt = 1; attempt <= 2; attempt++) {
  const name = invoice.vendor
  log.push(\`attempt \${attempt}: gateway 503 for \${name}\`)
  Alchemy.sleep("3s", {
    attempt, invoiceId: invoice.id,
    reason: "upstream-503",
  })
}
return {
  status: "settled-after-backoff",
  invoice: invoice.id, attempts: log,
}`,
    resume: "null",
    fork: "null",
    label: "retry",
    choices: ["Wake now", "Retry"],
    actions: ["Wake now", "Fork retry"],
    notes: ["skip the alarm", "same attempt, new timeline"],
    paused: "Wait for the DO alarm, wake it now, or fork the retry from this exact line.",
    again: "on a new timeline",
  },
  "speculative-fork": {
    title: "Speculative fork",
    brief: "Freezes at one routing choice. Resume one payment rail, fork the other, compare.",
    code: `const invoice = readInvoice("inv-4092.json")
const route = Alchemy.suspend("treasury.route", {
  vendor: invoice.vendor,
  amountUsd: invoice.amountUsd,
  options: ["wire-instant", "ach-batch"],
})
const feeUsd = route?.rail === "wire-instant" ? 35 : 0
const etaHours = route?.rail === "wire-instant" ? 1 : 48
return {
  invoice: invoice.id, rail: route?.rail ?? "ach-batch",
  totalUsd: invoice.amountUsd + feeUsd, etaHours,
}`,
    resume: '{"rail": "wire-instant"}',
    fork: '{"rail": "ach-batch"}',
    label: "ach-batch",
    choices: ["wire-instant", "ach-batch"],
    actions: ["Resume · wire-instant", "Fork · ach-batch"],
    notes: ["$35 fee, 1 hour", "no fee, 48 hours"],
    paused: "Resume with one payment rail, then fork the other from this exact line.",
    again: "with the other rail",
  },
} as const

export const wiring = `import * as Cloudflare from "@alchemy.run/cloudflare"
import { Sandbox } from "@forkscript/alchemy"
import {
  makeDurableObjectRuntimeLayers,
} from "@forkscript/alchemy/cloudflare"
import { Effect, Layer } from "effect"

const invoices = yield* Cloudflare.R2.Bucket("Invoices")
const worker = yield* Cloudflare.Worker("Website", {
  ...workerProps(stage),
  env: {
    INVOICES: invoices,
    WORKBENCH_DO: Cloudflare.DurableObject(
      "Workbench", { storage: "sqlite" }
    ),
    WORKBENCH_KEY: signingKey,
  },
})

const setup = Effect.gen(function* setupWorkbench() {
  const sandbox = yield* Sandbox.make("workbench", {
    continuationKey: "continuation:" + secret,
    webhook: {
      key: "webhook:" + secret, baseUrl,
      allowFork: true, maxTtlMs: 300_000,
    },
    limits: {
      timeoutMs: 2_000, maxLiveObjects: 10_000,
      maxOutputBytes: 32_768,
    },
    init: Effect.succeed({
      globals: {
        readInvoice: readInvoiceFrom(env.INVOICES),
      },
    }),
  })
  return Layer.merge(
    Layer.succeed(WorkbenchSandbox, sandbox),
    makeDurableObjectRuntimeLayers(sandbox)
  )
})`

export const readCapability = `const bucket = yield* Cloudflare.R2.ReadBucket(invoices)`
