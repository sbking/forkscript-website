import { assert, it } from "@effect/vitest"
import { webMcpInspector } from "@forkscript-website/forkscript-runtime/webmcp"
import type { WebMcpToolInput, WebMcpToolResult } from "@forkscript-website/forkscript-runtime/webmcp"
import { Effect } from "effect"

import { adopted } from "./adoption.ts"
import { appAt, fixedLock, message, present } from "./fixtures.ts"

const textOf = (result: WebMcpToolResult) => result.content.map(({ text }) => text).join("")

const tools = Effect.gen(function* inspectTools() {
  const container = yield* adopted
  const inspector = present(webMcpInspector(), "mounted WebMCP tools")

  const call = (name: string, input: WebMcpToolInput = {}) =>
    Effect.promise(() => inspector.callTool(`forkcheck_${name}`, input))

  return { container, inspector, call }
})

it.layer(appAt("/"), { buildPerTest: true, excludeTestServices: true })("ForkCheck WebMCP", (test) => {
  test.effect("registers the live tools and rejects unknown scenarios and invalid inputs", () =>
    Effect.gen(function* schemas() {
      const { inspector, call } = yield* tools
      assert.deepStrictEqual(
        inspector.listTools().map(({ name }) => name),
        [
          "forkcheck_get_state",
          "forkcheck_select_scenario",
          "forkcheck_set_variant",
          "forkcheck_set_view",
          "forkcheck_toggle_find_all",
          "forkcheck_edit_code",
          "forkcheck_reset_code",
          "forkcheck_toggle_explain",
        ]
      )
      assert.isTrue(inspector.listTools()[0]?.annotations?.readOnlyHint)
      const state = textOf(yield* call("get_state"))
      assert.include(state, message)
      assert.include(state, '"selectedStep":11')
      assert.include(state, '"branchesExplored":13')
      assert.isTrue((yield* call("select_scenario", { id: "missing" })).isError)
      assert.isTrue((yield* call("set_view", { tab: "missing" })).isError)
      assert.isTrue((yield* call("set_variant", { variant: "missing" })).isError)
      assert.isTrue((yield* call("edit_code", { source: "" })).isError)
    })
  )
  test.effect("reports only the surviving prefix when the fixed branch ends earlier", () =>
    Effect.gen(function* shorterReplay() {
      const { container, call } = yield* tools

      const source = `export default function model(check: CheckAPI) {
        check.maybe("one")
        check.maybe("two")
        check.maybe("three")
        check.maybe("four")
        check.assert(false, "extra decision")
      }`

      yield* call("edit_code", { source })

      const current = '.node[aria-current="step"]'

      assert.strictEqual(container.querySelector<HTMLElement>(current)?.dataset.node, "0,0,0,0")
      yield* call("set_variant", { variant: "fixed" })
      assert.strictEqual(container.querySelector<HTMLElement>(current)?.dataset.node, "0,0,0")
      assert.strictEqual(
        container.querySelector("h1")?.textContent,
        "Replayed prefix [0,0,0] — fix eliminated the failing branch."
      )
    })
  )
  test.effect("acts through the mounted studio, waits for verdicts and reports the selected trace", () =>
    Effect.gen(function* actions() {
      const { container, call } = yield* tools
      const code = yield* call("set_view", { tab: "code" })
      assert.include(textOf(code), '"code":true')
      assert.isNotNull(container.querySelector(".source-input"))
      assert.include(textOf(yield* call("edit_code", { source: fixedLock })), '"status":"PASS"')
      assert.strictEqual(container.querySelector<HTMLElement>(".studio")?.dataset.variant, "buggy")
      assert.include(textOf(yield* call("reset_code")), message)
      assert.include(textOf(yield* call("toggle_find_all", { findAll: true })), '"findAll":true')
      assert.include(textOf(yield* call("set_variant", { variant: "fixed" })), '"completedPaths":14')
      assert.include(textOf(yield* call("select_scenario", { id: "token-refresh" })), '"id":"token-refresh"')
      assert.strictEqual(container.querySelector<HTMLElement>(".studio")?.dataset.variant, "buggy")
      assert.include(textOf(yield* call("toggle_explain", { open: true })), '"guide":true')
      assert.include(textOf(yield* call("toggle_explain", { open: false })), '"guide":false')
    })
  )
})
