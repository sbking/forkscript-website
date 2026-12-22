import { Schema } from "effect"

export const PresetSchema = Schema.Literals(["invoice-approval", "retry-alarm", "speculative-fork"])

export type Preset = typeof PresetSchema.Type

export const presets = {
  "invoice-approval": {
    title: "Wait for approval",
    brief: "Reads an invoice, then waits for someone to approve or reject it.",
    code: `const invoice = readInvoice("inv-4091.json")
const vote = Alchemy.waitForWebhook(
  "approval",
  { payload: invoice, mode: "fork", ttlMs: 300_000 }
)
if (!vote.approved) {
  return { status: "held", reason: vote.note }
}
return {
  status: "paid", amountUsd: invoice.amountUsd,
  approver: vote.approver,
}`,
    resume: '{"approved": true,\n "approver": "cfo@acme.io"}',
    fork: '{"approved": false,\n "note": "missing PO number"}',
    label: "reject",
    choices: ["Approve", "Reject"],
    actions: ["Approve", "Reject"],
    paused: "Approve or reject the invoice.",
    again: "Go back and reject it",
  },
  "retry-alarm": {
    title: "Sleep and retry",
    brief: "Sleeps 3 seconds between attempts, inside an ordinary for loop.",
    code: `const invoice = readInvoice("inv-4093.json")
const attempts = []
for (let n = 1; n <= 2; n++) {
  attempts.push("attempt " + n + ": gateway 503")
  Alchemy.sleep("3s")
}
return {
  status: "settled", invoice: invoice.id, attempts,
}`,
    resume: "null",
    fork: "null",
    label: "retry",
    choices: ["Wake now", "Retry"],
    actions: ["Wake it now", "Run a second copy"],
    paused: "A timer will wake it.",
    again: "Run it from there again",
  },
  "speculative-fork": {
    title: "Try both answers",
    brief: "Pauses at a choice, so you can run it both ways and compare.",
    code: `const invoice = readInvoice("inv-4092.json")
const route = Alchemy.suspend("payment", {
  options: ["wire-instant", "ach-batch"],
})
const wire = route.rail === "wire-instant"
return {
  rail: route.rail,
  totalUsd: invoice.amountUsd + (wire ? 35 : 0),
  etaHours: wire ? 1 : 48,
}`,
    resume: '{"rail": "wire-instant"}',
    fork: '{"rail": "ach-batch"}',
    label: "ach-batch",
    choices: ["wire-instant", "ach-batch"],
    actions: ["Pay by wire", "Pay by ACH"],
    paused: "Pick how to pay.",
    again: "Go back and pay by ACH",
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
