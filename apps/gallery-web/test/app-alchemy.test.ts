import { Router } from "@effect/ui"
import { HtmlPlay } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { assert, it as test } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"

import { PresetSchema, presets } from "../src/alchemy/presets.ts"
import type { Reply, WorkbenchNode } from "../src/alchemy/protocol.ts"
import { WorkbenchApi } from "../src/alchemy/workbench-api.ts"
import { App } from "../src/app.ts"
import { AppRouteSchema as AppRoute } from "../src/routes.ts"
import { PatchVm } from "../src/services/patch-vm.ts"

const root: WorkbenchNode = {
  id: "original",
  branchId: "main",
  version: 0,
  status: "suspended",
  createdAt: 42,
  byteLength: 2181,
  fingerprint: "12ab34cd56ef",
  effect: "treasury.route",
  location: { line: 2, column: 14 },
}

const CompletedOutcome = Schema.TaggedStruct("Completed", { value: Schema.Json })

const main: WorkbenchNode = {
  ...root,
  status: "completed",
  input: { rail: "wire-instant" },
  outcome: CompletedOutcome.make({ value: { rail: "wire-instant", totalUsd: 2485, etaHours: 1 } }),
  version: 2,
}

const branch: WorkbenchNode = {
  ...main,
  id: "branch",
  parentId: root.id,
  branchId: "other",
  label: "ach-batch",
  input: { rail: "ach-batch" },
  outcome: CompletedOutcome.make({ value: { rail: "ach-batch", totalUsd: 2450, etaHours: 48 } }),
}

const memory = Layer.succeed(WorkbenchApi, {
  health: Effect.succeed(true),
  invoices: Effect.succeed(["inv-4091.json", "inv-4092.json", "inv-4093.json"]),
  request: ({ action, id, body }) =>
    Effect.sync((): Reply => {
      if (action === "run") {
        assert.deepStrictEqual(body, { code: presets["speculative-fork"].code, preset: "speculative-fork" })

        return {
          rootId: "timeline",
          tree: [root],
          outcome: { checkpointId: root.id },
          elapsedMs: 25,
          trace: [{ kind: "vm.suspend", label: "paused", detail: "fa8f9004-86d5-45a0-b34c-38b9fd00f5ae", atMs: 42 }],
        }
      }

      assert.strictEqual(id, root.id)

      if (action === "resume") {
        assert.deepStrictEqual(body, { value: { rail: "wire-instant" } })

        return {
          rootId: "timeline",
          tree: [main],
          elapsedMs: 4,
          trace: [{ kind: "vm.resume", label: "resume", detail: root.id, atMs: 45 }],
        }
      }

      assert.strictEqual(action, "fork")
      assert.deepStrictEqual(body, { value: { rail: "ach-batch" }, label: "ach-batch" })

      return {
        rootId: "timeline",
        tree: [main, branch],
        trace: [{ kind: "vm.fork", label: "fork", detail: root.id, atMs: 47 }],
      }
    }),
})

const webhookUrl = "https://forkscript.test/alchemy/api/webhooks/signed"

const signed = Layer.succeed(WorkbenchApi, {
  health: Effect.succeed(true),
  invoices: Effect.succeed([]),
  request: ({ action, id, body }) =>
    Effect.sync((): Reply => {
      if (action === "run") {
        return { rootId: "timeline", tree: [root], outcome: { checkpointId: root.id, webhookUrl } }
      }

      assert.strictEqual(action, "webhook")
      assert.strictEqual(id, webhookUrl)
      assert.deepStrictEqual(body, { approved: true, approver: "cfo@acme.io" })

      return {
        rootId: "timeline",
        tree: [
          root,
          {
            ...branch,
            outcome: CompletedOutcome.make({ value: { status: "paid", amountUsd: 18_400, approver: "cfo@acme.io" } }),
          },
        ],
      }
    }),
})

const router = Router.memory({ routes: AppRoute, url: "/alchemy/" })

const services = Layer.mergeAll(router, memory, PatchVm.layerInline).pipe(Layer.provideMerge(TestHost.layer()))

const signedServices = Layer.mergeAll(router, signed, PatchVm.layerInline).pipe(Layer.provideMerge(TestHost.layer()))

const play = HtmlPlay.make(App, Router.props(AppRoute))

const action = (value: string) => Locator.attr("data-action", value)

const tab = (value: string) => Locator.attr("data-tab", value)

const preset = (value: string) => Locator.attr("data-preset", value)

const byId = (value: string) => Locator.attr("id", value)

const { className } = Locator

test.layer(services, { buildPerTest: true })("Alchemy Installation Guide", (it) => {
  it.effect("explains Alchemy, shows the install command and describes every scenario", () =>
    Effect.gen(function* identify() {
      const p = yield* play
      yield* p.expect(byId("alchemy-drawer")).toHaveAttribute("aria-label", "Alchemy Installation Guide")
      yield* p.expect(Locator.attr("aria-label", "Alchemy")).toHaveAttribute("role", "img")
      yield* p.expect(byId("chassis-back")).toHaveText(/← Front panel/u)
      yield* p.expect(className("plate")).toHaveText(/\+ ForkScript/u)
      yield* p
        .expect(className("about"))
        .toHaveText(/Pause a function and resume it later.*TypeScript sandbox for Alchemy apps/su)
      yield* p.expect(className("command")).toHaveText("pnpm add @forkscript/alchemy forkscript effect alchemy")
      yield* p.expect(className("adapters")).toHaveText(/\/cloudflare.*\/aws.*\/sql.*\/ai/su)

      for (const href of [
        "https://www.npmjs.com/package/@forkscript/alchemy",
        "https://github.com/sbking/forkscript/tree/main/packages/alchemy",
        "https://alchemy.run",
      ]) {
        yield* p.expect(Locator.attr("href", href)).toHaveAttribute("rel", "noopener noreferrer")
      }

      for (const id of PresetSchema.literals) {
        yield* p.click(preset(id))
        yield* p.expect(className("brief")).toHaveText(presets[id].brief)
      }
    })
  )

  it.effect("offers only the run action until a checkpoint exists", () =>
    Effect.gen(function* idle() {
      const p = yield* play
      yield* p.expect(className("narrator")).toHaveCount(0)
      yield* p.expect(action("run")).toHaveText("Run it ▶")
      yield* p.expect(className("pauses")).toHaveCount(1)
      yield* p.expect(className("tag")).toHaveText("pauses here")

      for (const name of ["resume", "fork", "webhook", "fail", "abort"]) {
        yield* p.expect(action(name)).toHaveCount(0)
      }

      yield* p.expect(byId("resume")).toHaveCount(0)
      yield* p.expect(className("count")).toHaveCount(0)
      yield* p.expect(className("trace")).toHaveCount(0)
    })
  )

  it.effect("resumes and forks the same frozen checkpoint and inspects both branches", () =>
    Effect.gen(function* run() {
      const p = yield* play
      yield* p.click(preset("retry-alarm"))
      yield* p.expect(preset("retry-alarm")).toHaveAttribute("aria-pressed", "true")
      yield* p.click(preset("speculative-fork"))
      yield* p.click(action("run"))
      assert.strictEqual(p.root.model()?.workbench.reply?.tree[0]?.fingerprint, root.fingerprint)
      yield* p.expect(className("paused")).toHaveText("2")
      yield* p.expect(className("held")).toHaveText("Paused at line 2")
      yield* p.expect(className("narrator")).toHaveText(/Stopped at line 2.*Pick how to pay/su)
      yield* p.expect(className("tag")).toHaveText("waiting here")
      yield* p.expect(className("ahead")).toHaveCount(8)
      yield* p.expect(action("fork")).toHaveText(/Pay by ACH/u)
      yield* p.expect(className("count")).toHaveText("1")
      yield* p.expect(className("trace")).toHaveText(/U1.*vm.suspend.*fa8f9004…00f5ae/su)
      yield* p.expect(action("webhook")).toHaveCount(0)
      yield* p.expect(className("card")).toHaveCount(0)
      yield* p.type(byId("resume"), "{")
      yield* p.expect(action("resume")).toHaveText(/custom JSON/u)
      yield* p.click(action("resume"))
      yield* p.expect(className("notice")).toHaveText(/valid JSON/u)
      yield* p.click(Locator.attr("aria-label", "Use wire-instant for resume"))
      yield* p.expect(action("resume")).toHaveText(/Pay by wire/u)
      yield* p.click(action("resume"))
      yield* p.expect(className("notice")).toHaveCount(0)
      yield* p.expect(className("narrator")).toHaveText(/Finished from line 2.*pause is still saved/su)
      yield* p.expect(className("ahead")).toHaveCount(0)
      yield* p.expect(action("fork")).toHaveText(/Go back and pay by ACH/u)
      yield* p.expect(className("held")).toHaveText("Checkpoint at line 2")
      yield* p.expect(className("cards")).toHaveText(/MAIN.*wire-instant.*\$2,485 · arrives in 1 h/su)
      yield* p.expect(action("resume")).toHaveCount(0)
      yield* p.click(action("fork"))
      assert.lengthOf(p.root.model()?.workbench.reply?.tree ?? [], 2)
      yield* p.expect(className("narrator")).toHaveText(/2 results from one pause.*Each one continued from line 2/su)
      yield* p.expect(className("card")).toHaveCount(2)
      yield* p.expect(className("cards")).toHaveText(/MAIN.*ACH-BATCH.*\$2,450 · arrives in 48 h/su)
      yield* p.expect(className("trace")).toHaveText(/29 ms.*vm.suspend.*vm.resume.*vm.fork/su)
      yield* p.click(className("to-tree"))
      yield* p.expect(tab("Fork tree")).toHaveAttribute("aria-selected", "true")
      yield* p.expect(className("origin")).toHaveText(/Frozen checkpoint · original.*line 2 · 2,181 B/su)
      yield* p.expect(className("inspect")).toHaveCount(2)
      yield* p.expect(action("fork")).toHaveCount(1)
      yield* p.expect(className("diff")).toHaveText(/MAIN · main.*wire-instant.*ACH-BATCH.*ach-batch/su)
      yield* p.click(Locator.attr("data-node", "original"))
      yield* p.expect(className("diff")).toHaveText(/MAIN · main.*wire-instant.*ACH-BATCH.*ach-batch/su)
      yield* p.expect(Locator.attr("data-node", "original")).toHaveAttribute("aria-pressed", "true")
      yield* p.click(tab("Alchemy.run.ts"))
      yield* p.press("ArrowLeft")
      yield* p.expect(tab("Guest.ts")).toHaveAttribute("aria-selected", "true")
      yield* p.press("ArrowRight")
      yield* p.expect(tab("Alchemy.run.ts")).toHaveAttribute("aria-selected", "true")
      yield* p.expect(className("reasons")).toHaveText(/Effect.*CapabilityGraph.*DO SQLite/su)
      yield* p
        .expect(className("parts"))
        .toHaveText(
          /J1.*R2\.ReadBucket.*U1.*ForkScript\.Sandbox.*U2.*DO\.SQLite.*2 stored.*Y1.*DO\.Alarm.*J2.*HMAC\.Webhook/su
        )
      yield* p.expect(className("mark")).toHaveCount(5)
      yield* p.expect(className("mirror")).toHaveCount(2)
      yield* p.expect(className("wiring")).toHaveText(/Sandbox.make.*makeDurableObjectRuntimeLayers.*R2.ReadBucket/su)
    })
  )
})

test.layer(signedServices, { buildPerTest: true })("Alchemy signed webhook", (it) => {
  it.effect("forks through the webhook and leads back to the frozen original", () =>
    Effect.gen(function* fireWebhook() {
      const p = yield* play
      yield* p.click(action("run"))
      yield* p.expect(action("webhook")).toHaveText(/Fire signed webhook/u)
      yield* p.click(action("webhook"))
      yield* p.expect(className("cards")).toHaveText(/Frozen.*line 2 · 2,181 B.*paid.*\$18,400 · cfo@acme\.io/su)
      yield* p.expect(className("narrator")).toHaveText(/MAIN is still waiting at line 2/u)
      yield* p.expect(action("resume")).toHaveCount(0)
      yield* p.click(Locator.and(Locator.tag("button"), Locator.text("Continue this one")))
      assert.strictEqual(p.root.model()?.workbench.selected, root.id)
      yield* p.expect(action("resume")).toHaveText(/Approve/u)
    })
  )
})
