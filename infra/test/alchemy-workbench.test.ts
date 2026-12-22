import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { after, test } from "node:test"

import { CheckpointOutcome, RunOutcome } from "@forkscript/alchemy"
import { Predicate, Schema } from "effect"
import { Miniflare } from "miniflare"

import { presets } from "../../apps/gallery-web/src/alchemy/presets.ts"
import { bundleWorker } from "./bundle.ts"

const { bundle, compatibility } = await bundleWorker()

const script = bundle.files[0].content

assert.ok(Predicate.isString(script))

const runtime = new Miniflare({
  host: "127.0.0.1",
  port: 0,
  cf: false,
  workers: [
    {
      config: {
        name: "forkscript",
        compatibilityDate: compatibility.date,
        compatibilityFlags: compatibility.flags,
        manifest: { mainModule: "worker.js", modules: { "worker.js": { type: "esm", contents: script } } },
        exports: { Workbench: { type: "durable-object", storage: "sqlite" } },
        env: {
          WORKBENCH_DO: { type: "durable-object", worker: "forkscript", exportName: "Workbench" },
          INVOICES: { type: "r2", name: "forkscript-alchemy-invoices" },
          WORKBENCH_KEY: { type: "text", value: "miniflare-demo-signing-key" },
        },
      },
    },
  ],
})

after(() => runtime.dispose())

const api = "https://forkscript.com/alchemy/api/"

const visitor = "visitor_01"

const send = async (path: string, method: string, status: number, body?: Schema.Json, session = visitor) => {
  const headers = new Headers({ "content-type": "application/json" })

  if (session) {
    headers.set("x-alchemy-session", session)
  }

  const response = await runtime.dispatchFetch(new URL(path, api).href, {
    method,
    headers: Object.fromEntries(headers),
    body: body === undefined ? null : JSON.stringify(body),
  })

  const result = await response.json()
  assert.equal(response.status, status, JSON.stringify(result))
  assert.equal(response.headers.get("cache-control"), "no-store")
  assert.equal(response.headers.get("x-content-type-options"), "nosniff")
  assert.equal(response.headers.get("referrer-policy"), "strict-origin-when-cross-origin")

  return { result, allow: response.headers.get("allow") }
}

const decode = Schema.decodeUnknownSync(
  Schema.Struct({
    rootId: Schema.NullOr(Schema.String),
    outcome: Schema.optionalKey(RunOutcome),
    aborted: Schema.optionalKey(Schema.Boolean),
    tree: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        parentId: Schema.optionalKey(Schema.String),
        label: Schema.optionalKey(Schema.String),
        status: Schema.String,
        outcome: Schema.optionalKey(CheckpointOutcome),
        location: Schema.optionalKey(Schema.Struct({ line: Schema.Int })),
        byteLength: Schema.Number,
        fingerprint: Schema.String,
      })
    ),
    trace: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          kind: Schema.String,
          label: Schema.String,
          detail: Schema.String,
          atMs: Schema.Number,
        })
      )
    ),
  })
)

const post = async (path: string, body: Schema.Json) => {
  const { result } = await send(path, "POST", 200, body)

  return decode(result)
}

const completed = (outcome: CheckpointOutcome | undefined, expected: Schema.Json) => {
  assert.equal(outcome?._tag, "Completed")
  assert.ok("value" in outcome)
  assert.deepEqual(outcome.value, expected)
}

const suspend = async (code: string) => {
  const result = await post("run", { code })
  const { outcome } = result
  assert.ok(outcome && "checkpointId" in outcome, JSON.stringify(result))
  assert.equal(outcome._tag, "Suspended")
  assert.equal(result.rootId, outcome.rootId)

  return { ...result, outcome, path: `checkpoints/${outcome.checkpointId}` }
}

void test("health and invoice metadata reflect real seeded R2 objects", async () => {
  const health = await send("health", "GET", 200)
  assert.deepEqual(health.result, {
    ok: true,
    backend: "cloudflare-do-r2",
    package: "@forkscript/alchemy@0.2.0",
    capabilities: ["R2.ReadBucket(Invoices)", "DO.SQLite(CheckpointStore)", "DO.Alarm(WakeScheduler)", "HMAC.Webhook"],
  })
  const { result } = await send("invoices", "GET", 200)

  const invoices = Schema.decodeUnknownSync(
    Schema.Struct({
      bucket: Schema.String,
      objects: Schema.Array(Schema.Struct({ key: Schema.String, sha256: Schema.String, amountUsd: Schema.Number })),
    })
  )(result)

  assert.equal(invoices.bucket, "forkscript-alchemy-invoices")
  assert.deepEqual(
    invoices.objects.map((item) => item.amountUsd),
    [18_400, 2450, 64_900]
  )
  const bucket = await runtime.getR2Bucket("INVOICES", "forkscript")

  await Promise.all(
    invoices.objects.map(async (item) => {
      const object = await bucket.get(item.key)
      assert.ok(object)

      const hash = createHash("sha256")
        .update(new Uint8Array(await object.arrayBuffer()))
        .digest("hex")

      assert.equal(item.sha256, hash.slice(0, 12))
    })
  )
})

void test("invoice approval resumes, forks and accepts a signed webhook without replaying R2", async () => {
  const { outcome, path, tree, trace } = await suspend(presets["invoice-approval"].code)
  const [parent] = tree
  assert.ok(parent && parent.byteLength > 0)
  assert.match(parent.fingerprint, /^[0-9a-f]{12}$/u)
  assert.equal(parent.location?.line, 2)
  assert.deepEqual(
    trace?.map((event) => event.kind),
    ["vm.exec", "r2.get", "vm.suspend", "do.checkpoint", "webhook.mint"]
  )
  const { webhookUrl } = outcome
  assert.ok(webhookUrl !== undefined)
  assert.ok(webhookUrl.startsWith(`${api}webhooks/${visitor}/webhooks/`))
  await send(`${path}/resume`, "POST", 404, {}, "visitor_02")
  await send(`roots/${outcome.rootId}/tree`, "GET", 404, undefined, "visitor_02")
  await send(`${webhookUrl}x`, "POST", 401, {}, "")

  await runtime.unsafeEvictDurableObject("forkscript", "Workbench", { name: visitor })

  const approved = await post(`${path}/resume`, { value: { approved: true, approver: "cfo@acme.io" } })
  completed(approved.outcome, { status: "paid", invoice: "inv-4091", amountUsd: 18_400, approver: "cfo@acme.io" })
  const rejected = await post(`${path}/fork`, { value: { approved: false }, label: "reject" })
  completed(rejected.outcome, { status: "held", invoice: "inv-4091", reason: "rejected" })
  assert.deepEqual(
    rejected.tree.map((node) => node.outcome),
    [approved.outcome, rejected.outcome]
  )
  assert.equal(rejected.tree[1]?.parentId, parent.id)
  assert.equal(rejected.tree[1]?.fingerprint, parent.fingerprint)
  assert.equal(rejected.tree[1]?.label, "reject")
  assert.deepEqual(
    rejected.trace?.map((event) => event.kind),
    ["vm.fork"]
  )
  const webhook = await send(webhookUrl, "POST", 202, { approved: false }, "")
  assert.equal(JSON.stringify(webhook.result), '{"_tag":"Completed"}')
})

void test("a chained webhook returns only the new outcome tag on the short route", async () => {
  const { outcome } = await suspend(
    'Alchemy.waitForWebhook("first"); Alchemy.waitForWebhook("second", { payload: "private" })'
  )

  const { webhookUrl } = outcome
  assert.ok(webhookUrl !== undefined)
  const token = webhookUrl.split("/").at(-1)
  const webhook = await send(`webhooks/${visitor}/${token}`, "POST", 202, { approved: true }, "")
  assert.equal(JSON.stringify(webhook.result), '{"_tag":"Suspended"}')
})

void test("an aborted continuation cannot be forked", async () => {
  const { path } = await suspend('Alchemy.suspend("hold")')
  const aborted = await post(`${path}/abort`, { reason: "cancelled" })
  assert.equal(aborted.aborted, true)
  assert.equal(aborted.tree[0]?.status, "aborted")
  await send(`${path}/fork`, "POST", 409, {})
})

void test("the DO alarm wakes a sleeping VM without a client resume", async (context) => {
  const { rootId, trace } = await suspend('Alchemy.sleep("100ms"); return "awake"')
  assert.equal(
    trace?.some((event) => event.kind === "alarm.schedule"),
    true
  )
  await context.waitFor(async () => {
    const { result } = await send(`roots/${rootId}/tree`, "GET", 200)
    completed(decode(result).tree[0]?.outcome, "awake")
  })
})

for (const session of ["", "short", "invalid session", "a".repeat(65)]) {
  void test(`rejects the missing or malformed session ${JSON.stringify(session)}`, async () => {
    await send("run", "POST", 400, { code: "return 1" }, session)
  })
}

void test("method, payload and capability checks reject invalid requests", async () => {
  const run = await send("run", "GET", 405)
  const invoices = await send("invoices", "POST", 405)
  assert.equal(run.allow, "POST")
  assert.equal(invoices.allow, "GET")
  await send("run", "POST", 400, { code: "" })
  await send("run", "POST", 400, { code: "x".repeat(8193) })
  await send("run", "POST", 403, { code: 'return readInvoice("private.json")' })
  const { path } = await suspend('try { Alchemy.suspend("hold") } catch { return "caught" }')
  await send(`${path}/fail`, "POST", 400, {})
  const failed = await post(`${path}/fail`, { error: "denied" })
  completed(failed.outcome, "caught")
})
