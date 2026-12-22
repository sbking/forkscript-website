import { Router } from "@effect/ui"
import { HtmlPlay } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { assert, it as test } from "@effect/vitest"
import { Effect, Layer } from "effect"

import { presets } from "../src/alchemy/presets.ts"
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

const main: WorkbenchNode = {
  ...root,
  status: "completed",
  input: { rail: "wire-instant" },
  outcome: { etaHours: 1 },
  version: 2,
}

const branch: WorkbenchNode = {
  ...main,
  id: "branch",
  parentId: root.id,
  branchId: "other",
  label: "ach-batch",
  input: { rail: "ach-batch" },
  outcome: { etaHours: 48 },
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

const services = Layer.mergeAll(
  Router.memory({ routes: AppRoute, url: "/alchemy/" }),
  memory,
  PatchVm.layerInline
).pipe(Layer.provideMerge(TestHost.layer()))

const play = HtmlPlay.make(App, Router.props(AppRoute))

const action = (value: string) => Locator.attr("data-action", value)

const tab = (value: string) => Locator.attr("data-tab", value)

const preset = (value: string) => Locator.attr("data-preset", value)

const { className } = Locator

test.layer(services)("Continuation controls", (it) => {
  it.effect("resumes and forks the same frozen checkpoint and inspects both branches", () =>
    Effect.gen(function* run() {
      const p = yield* play
      yield* p.click(preset("retry-alarm"))
      yield* p.expect(preset("retry-alarm")).toHaveAttribute("aria-pressed", "true")
      yield* p.click(preset("speculative-fork"))
      yield* p.click(action("run"))
      assert.strictEqual(p.root.model()?.workbench.reply?.tree[0]?.fingerprint, root.fingerprint)
      yield* p.expect(className("paused")).toHaveText("2")
      yield* p.expect(className("trace")).toHaveText(/vm.suspend.*fa8f9004…00f5ae/su)
      yield* p.type(Locator.attr("id", "resume"), "{")
      yield* p.click(action("resume"))
      yield* p.expect(className("error")).toHaveText(/valid JSON/u)
      yield* p.click(Locator.attr("aria-label", "Use wire-instant for resume"))
      yield* p.click(action("resume"))
      yield* p.expect(className("result")).toHaveText(/etaHours/u)
      yield* p.click(action("fork"))
      assert.lengthOf(p.root.model()?.workbench.reply?.tree ?? [], 2)
      yield* p.click(tab("Fork tree"))
      yield* p.expect(tab("Fork tree")).toHaveAttribute("aria-selected", "true")
      yield* p.expect(className("origin")).toHaveText("Frozen checkpoint · original")
      yield* p.expect(className("inspect")).toHaveCount(2)
      yield* p.expect(action("webhook")).toHaveCount(1)
      yield* p.expect(className("diff")).toHaveText(/MAIN · main.*wire-instant.*ACH-BATCH.*ach-batch/su)
      yield* p.expect(className("trace")).toHaveText(/29 ms.*vm.suspend.*vm.resume.*vm.fork/su)
      yield* p.expect(className("result")).toHaveCount(0)
      yield* p.click(Locator.attr("data-node", "original"))
      yield* p.expect(className("diff")).toHaveText(/MAIN · main.*wire-instant.*ACH-BATCH.*ach-batch/su)
      yield* p.expect(Locator.attr("data-node", "original")).toHaveAttribute("aria-pressed", "true")
      yield* p.click(tab("Alchemy.run.ts"))
      yield* p.press("ArrowLeft")
      yield* p.expect(tab("Guest.ts")).toHaveAttribute("aria-selected", "true")
      yield* p.press("ArrowRight")
      yield* p.expect(className("mirror")).toHaveCount(2)
      yield* p.expect(className("wiring")).toHaveText(/Sandbox.make.*makeDurableObjectRuntimeLayers.*R2.ReadBucket/su)
      yield* p.expect(tab("Alchemy.run.ts")).toHaveAttribute("aria-selected", "true")
    })
  )
})
