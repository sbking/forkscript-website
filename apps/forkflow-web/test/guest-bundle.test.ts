import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import {
  compileGuestBundle,
  stripGuestSource,
  syncGuestBundle,
} from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Effect, FileSystem, Layer, Option, Path } from "effect"

import { askCount, askLine, sourceLines } from "#components/workflow-source"
import { WorkflowIds } from "#domain/flow"

import { bundleUrl, guestBundleOptions, guestUrl, workflowExcerpt, workflowFunctions } from "../scripts/guest-bundle.ts"
import {
  driverGuestSource,
  driverProgram,
  dunningRecoveryTypeScript,
  spendApprovalTypeScript,
  taxReturnTypeScript,
  unitGuestSource,
  workflowUnitProgram,
} from "../src/guest/workflow.guest.bundle.ts"
import { FlowVm } from "../src/services/flow-vm.ts"
import { required } from "./fixtures.ts"

const readSource = (url: URL) =>
  Effect.gen(function* runReadSource() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    return yield* fs.readFileString(yield* path.fromFileUrl(url))
  })

layer(Layer.mergeAll(NodeServices.layer, FlowVm.layerInline), { timeout: "120 seconds" })("guest bundle", (it) => {
  it.effect("is exactly what workflow.guest.ts compiles to (run `build:guest` after editing the guest)", () =>
    Effect.gen(function* scenario() {
      const options = yield* guestBundleOptions
      assert.strictEqual(yield* readSource(bundleUrl), yield* compileGuestBundle(options))
      assert.strictEqual(yield* syncGuestBundle({ ...options, bundle: bundleUrl, check: true }), "up to date")
    })
  )

  it.effect("keeps each program line for line with the source, and the seal carries only the workflow unit", () =>
    Effect.gen(function* scenario() {
      const source = yield* readSource(guestUrl)
      const stripped = yield* stripGuestSource(source, "workflow.guest.ts")
      const lines = stripped.split("\n")
      assert.strictEqual(unitGuestSource.split("\n").length, source.split("\n").length)
      assert.strictEqual(driverGuestSource.split("\n").length, source.split("\n").length)
      const unitAt = lines.findIndex((line) => line.startsWith("function workflowUnit("))
      const driverAt = lines.findIndex((line) => line.startsWith("async function driveSession("))
      assert.isAtLeast(unitAt, 0)
      assert.isAtLeast(driverAt, 0)
      assert.strictEqual(unitGuestSource.split("\n")[unitAt], lines[unitAt])

      assert.notInclude(unitGuestSource, "driveSession")
      assert.notInclude(unitGuestSource, "exchange(")
      assert.notInclude(driverGuestSource, "function taxReturn(")

      assert.include(unitGuestSource, 'const Flow = Fx.define("Flow")')
      assert.notMatch(unitGuestSource, /\bdefineEffect\b|\breturns\(|\bEffect\.|\bHandlers\./u)
      assert.notMatch(driverGuestSource, /\bdefineEffect\b|\breturns\(|\bEffect\.|\bHandlers\./u)
      assert.include(unitGuestSource, "Fx.handler(")
      assert.include(unitGuestSource, "Fx.use(")
      assert.notInclude(unitGuestSource, "Fx.perform(")
      assert.notInclude(unitGuestSource, "Fx.handle(")
      assert.include(driverGuestSource, "Continuation.fromBytes(")
      assert.notInclude(driverGuestSource, "Fx.deserialize(")
      assert.match(workflowUnitProgram, /\nreturn workflowUnit\(workflowId\)$/u)
      assert.match(driverProgram, /\nawait driveSession\(workflowId, token\);\nreturn null$/u)
    })
  )

  it.effect("ships each straight-line workflow's TypeScript for the source panel, with no state machine", () =>
    Effect.gen(function* scenario() {
      const source = yield* readSource(guestUrl)

      const shipped = {
        taxReturn: taxReturnTypeScript,
        spendApproval: spendApprovalTypeScript,
        dunningRecovery: dunningRecoveryTypeScript,
      }

      for (const { name } of workflowFunctions) {
        assert.strictEqual(shipped[name], workflowExcerpt(source, name))
        assert.match(shipped[name], new RegExp(`^function ${name}\\(flow: Workflow\\): void \\{`, "u"))
        assert.include(shipped[name], "flow.intake(")
        assert.include(shipped[name], "} finally {")
        assert.notInclude(shipped[name], "switch (state")

        for (const line of shipped[name].split("\n")) {
          assert.isAtMost(line.length, 54, `${name}: ${line}`)
        }
      }

      assert.include(spendApprovalTypeScript, "while (true)")
      assert.include(dunningRecoveryTypeScript, "while (attempt <= 2)")
    })
  )

  it.effect("every line the VM reports for a pause points at that flow.ask( call in the shown source", () =>
    Effect.gen(function* scenario() {
      const vm = yield* FlowVm

      for (const workflowId of WorkflowIds) {
        const lines = sourceLines(workflowId)
        const { root, sessionId } = yield* vm.openSession(workflowId, Option.none())

        const audit = yield* vm.audit(sessionId, root.id)
        const asked = new Set(audit.paths.flatMap((path) => path.choices.map((step) => step.askId)))
        assert.strictEqual(asked.size, askCount(workflowId), `${workflowId} reaches every flow.ask in its source`)

        for (const askId of asked) {
          const line = askLine(workflowId, askId)
          assert.isAbove(line, 0, `${workflowId} has a line for ${askId}`)
          const text = required(lines[line - 1])
          assert.include(text, "flow.ask(", `${workflowId} L${line}`)
          assert.include(text, `"${askId}"`, `${workflowId} L${line}`)
        }

        yield* vm.closeSession(sessionId)
      }
    })
  )
})
