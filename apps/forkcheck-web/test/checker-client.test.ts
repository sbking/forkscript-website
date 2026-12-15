import { assert, it } from "@effect/vitest"
import { ForkCheckBrowserLayer, SourceCheckEngine } from "@forkscript-website/forkcheck-core"
import { Effect, Layer, Schema } from "effect"

import {
  bundledSource,
  defaultOptions,
  keyOf,
  openingSelection,
  scenarioNames,
  StudioRun,
  traceOf,
  watchedFields,
} from "#domain/studio-state"
import { CheckerClient } from "#services/checker-client"

import { buggyLock, fixedLock, message, present } from "./fixtures.ts"

const checks = Layer.merge(CheckerClient.layerInline, ForkCheckBrowserLayer)

const variants = [
  ["fencing-lock", 14],
  ["token-refresh", 4],
  ["optimistic-ui", 46],
  ["cache-stampede", 10],
  ["webhook-saga", 367],
  ["outbox-relay", 606],
  ["child-cancel", 33],
  ["bank-transfer", 24],
] as const

it.layer(checks, { excludeTestServices: true })("SourceCheckEngine and CheckerClient", (test) => {
  test.effect("preserves the first stale-token assertion and its exact witness", () =>
    Effect.gen(function* firstWitness() {
      const client = yield* CheckerClient
      const engine = yield* SourceCheckEngine
      const vm = yield* engine.checkSource(buggyLock, defaultOptions)
      const run = yield* client.checkSource(buggyLock, defaultOptions)
      assert.strictEqual(client.kind, "inline")
      assert.strictEqual(run.result.status, "COUNTEREXAMPLE")
      assert.strictEqual(run.result.metrics.branches, 13)
      assert.strictEqual(run.result.counterexamples.length, 1)
      assert.deepStrictEqual(run.result.counterexamples, vm.counterexamples)
      const first = present(run.result.counterexamples[0], "first failing path")
      assert.strictEqual(first.message, message)
      assert.strictEqual(first.depth, 5)
      assert.deepStrictEqual(first.branchPath.map(Number), [0, 1, 0, 1, 1])
      const trace = traceOf(run, openingSelection)
      assert.strictEqual(trace.line, 23)
      assert.strictEqual(trace.index, 11)
      assert.strictEqual(trace.event?.kind, "assert")
      assert.strictEqual(trace.activeKey, keyOf(first.branchPath))
      assert.strictEqual(trace.spine?.terminal.message, message)
      assert.deepStrictEqual(
        watchedFields(trace).filter((field) => field.changed),
        [
          { key: "storageFence", changed: true, before: "2", after: "1" },
          { key: "writes", changed: true, before: "[2]", after: "[2, 1]" },
        ]
      )
      const encoded = yield* Schema.encodeEffect(StudioRun)(run)
      assert.deepStrictEqual(yield* Schema.decodeEffect(StudioRun)(encoded), run)
    })
  )

  test.effect("replays the full race against the fence and preserves token 2", () =>
    Effect.gen(function* replayFix() {
      const client = yield* CheckerClient
      const run = yield* client.checkSource(fixedLock, defaultOptions)
      const trace = traceOf(run, openingSelection)
      assert.strictEqual(run.result.status, "PASS")
      assert.deepStrictEqual(run.result.counterexamples, [])
      assert.strictEqual(run.result.metrics.completed, 14)
      assert.strictEqual(trace.spine?.terminal.kind, "pass")
      assert.strictEqual(trace.activeKey, "0,1,0,1,1")
      assert.notDeepEqual(trace.spine?.terminal.branchPath, run.result.firstPassBranchPath)
      assert.strictEqual(watchedFields(trace).find((field) => field.key === "storageFence")?.after, "2")
      assert.strictEqual(watchedFields(trace).find((field) => field.key === "writes")?.after, "[2]")
    })
  )

  test.effect("inspects, expands, and probes an alternate prefix through the VM", () =>
    Effect.gen(function* alternatePrefix() {
      const client = yield* CheckerClient
      const nodes = yield* client.expandPrefix(buggyLock, [1], 48, 32)
      assert.isTrue(nodes.some((node) => node.kind === "pass"))
      assert.isTrue(nodes.every((node) => node.branchPath[0] === 1))

      const path = present(
        nodes.find((node) => node.kind === "pass"),
        "passing leaf"
      ).branchPath

      const inspected = yield* client.inspectPath(buggyLock, path, 48)
      assert.deepStrictEqual(inspected.terminal.branchPath, path)
      assert.strictEqual(inspected.terminal.kind, "pass")
      const probed = yield* client.probePrefix(buggyLock, [0, 1], 48, 96)
      assert.deepStrictEqual(probed.prefix.map(Number), [0, 1])
      assert.strictEqual(probed.status, "COUNTEREXAMPLE")
      assert.strictEqual(probed.counterexamples[0]?.message, message)
      assert.isAbove(probed.prefixStats["0,1"]?.fail ?? 0, 0)
    })
  )

  test.effect("honors edited source, DFS, and syntax diagnostics", () =>
    Effect.gen(function* editedSource() {
      const client = yield* CheckerClient
      const patched = buggyLock.replace("const accepted = true", "const accepted = token >= storageFence")
      const run = yield* client.checkSource(patched, { ...defaultOptions, strategy: "dfs" })
      assert.strictEqual(run.source, patched)
      assert.strictEqual(run.result.status, "PASS")
      assert.strictEqual(run.result.metrics.completed, 14)

      const issue = yield* Effect.flip(
        client.checkSource("export default function test(check: CheckAPI) {\n  const = 42\n}", defaultOptions)
      )

      assert.strictEqual(issue._tag, "CheckFailed")
      assert.isNotEmpty(issue.message)
      assert.strictEqual(issue.line, 2)
    })
  )

  for (const [id, count] of variants) {
    test.effect(`checks both ${id} variants, including every fixed path`, () =>
      Effect.gen(function* modelVariants() {
        const client = yield* CheckerClient
        assert.lengthOf(scenarioNames, variants.length)
        const buggy = yield* client.checkSource(bundledSource(id, "buggy"), defaultOptions)
        assert.strictEqual(buggy.result.status, "COUNTEREXAMPLE")
        assert.strictEqual(buggy.spine?.terminal.kind, "fail")
        assert.deepStrictEqual(buggy.spine?.terminal.branchPath, buggy.result.counterexamples[0]?.branchPath)
        const fixed = yield* client.checkSource(bundledSource(id, "fixed"), defaultOptions)
        assert.strictEqual(fixed.result.status, "PASS")
        assert.strictEqual(fixed.result.metrics.completed, count)
        assert.strictEqual(fixed.spine?.terminal.kind, "pass")
        assert.strictEqual(fixed.result.truncated, false)
      })
    )
  }
})
