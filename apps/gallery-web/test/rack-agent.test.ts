import { assert, describe, it } from "@effect/vitest"
import { registerWebMcpTools, webMcpInspector } from "@forkscript-website/forkscript-runtime/webmcp"
import type {
  WebMcpToolDefinition,
  WebMcpToolInput,
  WebMcpToolResult,
} from "@forkscript-website/forkscript-runtime/webmcp"
import { Effect, Fiber, Queue, SubscriptionRef } from "effect"
import { TestClock } from "effect/testing"

import { works } from "#domain/catalog"
import { defaultWiring, isRaceFloorClip, isRaceOversell, isRaceSafe, peakTraceOf } from "#domain/patchbay"

import type { AppMessageType } from "../src/app-message.ts"
import { AppMessage } from "../src/app-message.ts"
import type { VersionedRackState } from "../src/components/rack-agent-mount.ts"
import { makeRackAgentPort, settledAfter } from "../src/components/rack-agent-mount.ts"
import type { RackAgentPort, RackAgentState } from "../src/components/rack-agent-tools.ts"
import {
  isExecutionSettled,
  rackAgentTools,
  RackAgentToolNames,
  rackStateOf,
} from "../src/components/rack-agent-tools.ts"
import { PatchVm } from "../src/services/patch-vm.ts"
import { defaultRequest } from "./fixtures.ts"

const baseState: RackAgentState = {
  onRack: true,
  viewportMode: "desktop",
  programId: "maze",
  codeTab: "code",
  hostStyle: "effect",
  guideOpen: false,
  mobileCodeOpen: false,
  audioEnabled: true,
  wiring: defaultWiring,
  budgetLimit: 40,
  samples: 24,
  seed: 42,
  branchMode: "all",
  singleBias: "low",
  traceScope: true,
  pendingCartridge: null,
  run: null,
  failure: null,
  settled: true,
}

interface RecordingPort {
  readonly port: RackAgentPort
  readonly dispatched: AppMessageType[][]
}

const recordingPort = (state: RackAgentState): RecordingPort => {
  const dispatched: AppMessageType[][] = []

  return {
    dispatched,
    port: {
      current: () => state,
      dispatch: (messages) =>
        Effect.sync(() => {
          dispatched.push([...messages])

          return state
        }),
    },
  }
}

const toolNamed = (port: RackAgentPort, name: string): WebMcpToolDefinition => {
  const tool = rackAgentTools(port).find((candidate) => candidate.name === name)

  if (tool === undefined) {
    throw new Error(`missing tool ${name}`)
  }

  return tool
}

const call = (port: RackAgentPort, name: string, input: WebMcpToolInput): Effect.Effect<WebMcpToolResult> =>
  Effect.promise(() =>
    Promise.resolve(toolNamed(port, name).execute(input, { requestUserInteraction: (interaction) => interaction() }))
  )

const textOf = (result: WebMcpToolResult): string => result.content.map((part) => part.text).join("")

describe("rack WebMCP tools", () => {
  it("registers all seven tools through the WebMCP inspector", () => {
    const realm = { document: {} }
    const handle = registerWebMcpTools(rackAgentTools(recordingPort(baseState).port), realm)
    const listed = webMcpInspector(realm)?.listTools() ?? []

    assert.deepStrictEqual(
      listed.map((tool) => tool.name),
      [...RackAgentToolNames]
    )
    assert.isTrue(listed.find((tool) => tool.name === "forkscript_rack_get_state")?.annotations?.readOnlyHint)
    assert.isTrue(
      listed
        .filter((tool) => tool.name !== "forkscript_rack_get_state")
        .every((tool) => tool.annotations?.readOnlyHint === false)
    )

    handle.dispose()
    assert.deepStrictEqual(webMcpInspector(realm)?.listTools(), [])
  })

  it.effect("selects a program by dispatching SelectedProgram", () =>
    Effect.gen(function* selectProgram() {
      const { port, dispatched } = recordingPort(baseState)
      const result = yield* call(port, "forkscript_rack_select_program", { programId: "odds" })

      assert.isUndefined(result.isError)
      assert.include(textOf(result), "03 ODDS")
      assert.deepStrictEqual(dispatched, [[AppMessage.SelectedProgram({ programId: "odds" })]])

      const colorResult = yield* call(port, "forkscript_rack_select_program", { programId: "color" })

      assert.isUndefined(colorResult.isError)
      assert.include(textOf(colorResult), "04 COLOR")
      assert.strictEqual(dispatched.length, 2)

      const rejected = yield* call(port, "forkscript_rack_select_program", { programId: "deploy" })

      assert.isTrue(rejected.isError)
      assert.strictEqual(dispatched.length, 2)
    })
  )

  it.effect("repatches cables, keeping omitted parts of the current patch", () =>
    Effect.gen(function* repatch() {
      const { port, dispatched } = recordingPort(baseState)

      yield* call(port, "forkscript_rack_repatch", { handler: "monteCarlo" })
      yield* call(port, "forkscript_rack_repatch", { budgetCap: false })
      yield* call(port, "forkscript_rack_repatch", { handler: "singleRun", budgetCap: false })
      yield* call(port, "forkscript_rack_repatch", { reset: true })

      assert.deepStrictEqual(dispatched, [
        [AppMessage.AppliedAgentPatch({ handler: "monteCarlo", budgetCap: true })],
        [AppMessage.AppliedAgentPatch({ handler: "branchAll", budgetCap: false })],
        [AppMessage.AppliedAgentPatch({ handler: "singleRun", budgetCap: false })],
        [AppMessage.ResetDefaultPatch()],
      ])

      const empty = yield* call(port, "forkscript_rack_repatch", {})
      const mixed = yield* call(port, "forkscript_rack_repatch", { reset: true, handler: "branchAll" })
      const bogus = yield* call(port, "forkscript_rack_repatch", { handler: "quantum" })

      assert.isTrue(empty.isError)
      assert.isTrue(mixed.isError)
      assert.isTrue(bogus.isError)
      assert.strictEqual(dispatched.length, 4)
    })
  )

  it.effect("sets dials in one dispatch and rejects out-of-range values", () =>
    Effect.gen(function* setControls() {
      const { port, dispatched } = recordingPort(baseState)

      yield* call(port, "forkscript_rack_set_controls", {
        budgetLimit: 70,
        samples: 32,
        singleBias: "high",
        reseed: true,
        rerollSingle: true,
        traceScope: false,
      })

      assert.deepStrictEqual(dispatched, [
        [
          AppMessage.ChangedBudgetLimit({ value: 70 }),
          AppMessage.ChangedSamples({ value: 32 }),
          AppMessage.ToggledSingleBias({ bias: "high" }),
          AppMessage.ReseededMonteCarlo(),
          AppMessage.RerolledSingleRun(),
          AppMessage.SetTraceScope({ enabled: false }),
        ],
      ])

      const tooHigh = yield* call(port, "forkscript_rack_set_controls", { budgetLimit: 111 })
      const tooFew = yield* call(port, "forkscript_rack_set_controls", { samples: 4 })
      const nothing = yield* call(port, "forkscript_rack_set_controls", { reseed: false })

      assert.isTrue(tooHigh.isError)
      assert.isTrue(tooFew.isError)
      assert.isTrue(nothing.isError)
      assert.strictEqual(dispatched.length, 1)
    })
  )

  it.effect("selects a branch mode and reports the winning roll without claiming an exhaustive win rate", () =>
    Effect.gen(function* selectBranchMode() {
      const { port, dispatched } = recordingPort(baseState)
      const selected = yield* call(port, "forkscript_rack_set_controls", { branchMode: "astar" })
      const rejected = yield* call(port, "forkscript_rack_set_controls", { branchMode: "random" })
      assert.isUndefined(selected.isError)
      assert.isTrue(rejected.isError)
      assert.deepStrictEqual(dispatched, [[AppMessage.SelectedBranchMode({ mode: "astar" })]])

      const vm = yield* PatchVm
      const request = { ...defaultRequest, branchMode: "astar", programId: "odds", budgetLimit: 8 } as const
      const run = yield* vm.runPatch(request)
      const state = rackStateOf({ ...baseState, programId: "odds", branchMode: "astar", budgetLimit: 8, run })
      assert.strictEqual(state.controls.branchMode, "astar")
      assert.strictEqual(state.execution.branchMode, "astar")
      assert.strictEqual(state.execution.forks, 3)
      assert.strictEqual(state.execution.expansions, 3)
      assert.strictEqual(state.execution.mode, "Best-first · highest rolls")
      assert.isNull(state.execution.oddsWinRate)
      const view = { value: run, waiting: false, failure: null }
      assert.isTrue(isExecutionSettled({ ...view, expected: request }))
      assert.isFalse(isExecutionSettled({ ...view, expected: { ...request, branchMode: "all" } }))
    }).pipe(Effect.provide(PatchVm.layerInline))
  )

  it.effect("shows a code tab and opens the code panel on phone layouts", () =>
    Effect.gen(function* showCodeTab() {
      const desktop = recordingPort(baseState)
      const mobile = recordingPort({ ...baseState, viewportMode: "mobile" })

      yield* call(desktop.port, "forkscript_rack_show_code_tab", { tab: "mc" })
      yield* call(mobile.port, "forkscript_rack_show_code_tab", { tab: "host", hostStyle: "plain" })

      assert.deepStrictEqual(desktop.dispatched, [[AppMessage.SelectedCodeTab({ tab: "mc" })]])
      assert.deepStrictEqual(mobile.dispatched, [
        [
          AppMessage.SelectedCodeTab({ tab: "host" }),
          AppMessage.SelectedHostStyle({ style: "plain" }),
          AppMessage.ToggledMobileCode(),
        ],
      ])
    })
  )

  it.effect("toggles the guide only when its state would change", () =>
    Effect.gen(function* toggleGuide() {
      const { port, dispatched } = recordingPort(baseState)
      const already = yield* call(port, "forkscript_rack_toggle_guide", { open: false })

      assert.include(textOf(already), "already closed")
      assert.strictEqual(dispatched.length, 0)

      yield* call(port, "forkscript_rack_toggle_guide", { open: true })
      yield* call(port, "forkscript_rack_toggle_guide", {})

      assert.deepStrictEqual(dispatched, [[AppMessage.ToggledGuide()], [AppMessage.ToggledGuide()]])
    })
  )

  it.effect("launches every ROM cartridge by id", () =>
    Effect.gen(function* launchCartridges() {
      const { port, dispatched } = recordingPort(baseState)

      for (const work of works) {
        const result = yield* call(port, "forkscript_rack_launch_cartridge", { workId: work.id })

        assert.include(textOf(result), work.path)
      }

      assert.deepStrictEqual(
        dispatched,
        works.map((work) => [AppMessage.RequestedCartridgeLaunch({ workId: work.id })])
      )

      const unknown = yield* call(port, "forkscript_rack_launch_cartridge", { workId: "forkzzz" })

      assert.isTrue(unknown.isError)
    })
  )

  it.effect("summarises the live VM run and lists all ten cartridges", () =>
    Effect.gen(function* summariseRun() {
      const vm = yield* PatchVm
      const run = yield* vm.runPatch({ ...defaultRequest, programId: "race", budgetLimit: 0 })
      const state = rackStateOf({ ...baseState, programId: "race", budgetLimit: 0, run })
      const { execution } = state

      assert.strictEqual(state.program.label, "02 RACE")
      assert.deepStrictEqual(state.patch, {
        status: "patched",
        handler: "branchAll",
        budgetCap: true,
        cables: { orange: "cap-in", cyan: "branch-in" },
      })
      assert.strictEqual(execution.status, "ran")
      assert.strictEqual(execution.settledCount, run.result.settledCount)
      assert.strictEqual(execution.clippedCount, run.result.clippedCount)
      assert.strictEqual(execution.prunedByBudgetCap, run.result.clippedCount)
      assert.strictEqual(execution.raceOversells, run.result.traces.filter(isRaceOversell).length)
      assert.strictEqual(execution.raceFloorClips, run.result.traces.filter(isRaceFloorClip).length)
      assert.strictEqual(execution.raceSafe, run.result.traces.filter(isRaceSafe).length)
      assert.strictEqual(execution.mode, "Every Sched.next interleaving")
      assert.strictEqual(execution.forks, run.result.forks)
      assert.strictEqual(execution.bestBalance, peakTraceOf(run.result.traces)?.balance ?? null)
      assert.deepStrictEqual(
        state.cartridges.map((cartridge) => cartridge.id),
        works.map((work) => work.id)
      )
      assert.strictEqual(state.cartridges.length, 10)
    }).pipe(Effect.provide(PatchVm.layerInline))
  )

  it.effect("separates RACE double-spends below $0 from balance-floor guard aborts", () =>
    Effect.gen(function* raceCounts() {
      const vm = yield* PatchVm
      const raceRequest = { ...defaultRequest, programId: "race" as const }
      const strictFloor = yield* vm.runPatch({ ...raceRequest, budgetLimit: 60 })
      const defaultFloor = yield* vm.runPatch({ ...raceRequest, budgetLimit: 0 })
      const strict = rackStateOf({ ...baseState, programId: "race", budgetLimit: 60, run: strictFloor }).execution
      const loose = rackStateOf({ ...baseState, programId: "race", budgetLimit: 0, run: defaultFloor }).execution

      assert.strictEqual(strict.traces, 20)
      assert.strictEqual(strict.raceOversells, 0)
      assert.strictEqual(strict.raceFloorClips, 20)
      assert.strictEqual(strict.raceSafe, 0)
      assert.isTrue(strictFloor.result.traces.every((trace) => trace.status === "clipped" && trace.balance === 40))

      assert.strictEqual(loose.traces, 20)
      assert.strictEqual(loose.raceOversells, 18)
      assert.strictEqual(loose.raceFloorClips, 0)
      assert.strictEqual(loose.raceSafe, 2)
    }).pipe(Effect.provide(PatchVm.layerInline))
  )

  it.effect("rejects undeclared properties on every tool without dispatching", () =>
    Effect.gen(function* rejectExtraKeys() {
      const { port, dispatched } = recordingPort(baseState)

      const cases: readonly (readonly [string, WebMcpToolInput, string])[] = [
        ["forkscript_rack_get_state", { extra: 1 }, "extra"],
        ["forkscript_rack_select_program", { programId: "odds", extra: true }, "extra"],
        ["forkscript_rack_repatch", { handler: "monteCarlo", extra: true }, "extra"],
        ["forkscript_rack_set_controls", { budgetLimit: 70, extra: true }, "extra"],
        ["forkscript_rack_show_code_tab", { tab: "mc", extra: true }, "extra"],
        ["forkscript_rack_toggle_guide", { opne: true }, "opne"],
        ["forkscript_rack_launch_cartridge", { workId: "forkgame", extra: true }, "extra"],
      ]

      assert.deepStrictEqual(
        cases.map(([name]) => name),
        [...RackAgentToolNames]
      )

      for (const [name, input, key] of cases) {
        const result = yield* call(port, name, input)

        assert.isTrue(result.isError, name)
        assert.include(textOf(result), `Invalid input for ${name}`)
        assert.include(textOf(result), "Expected no excess property")
        assert.include(textOf(result), `["${key}"]`)
      }

      assert.strictEqual(dispatched.length, 0)

      const valid = yield* call(port, "forkscript_rack_get_state", {})

      assert.isUndefined(valid.isError)
    })
  )

  it("reports a run as settled only once it matches the live request", () => {
    assert.isTrue(isExecutionSettled({ expected: undefined, value: null, failure: null, waiting: true }))
    assert.isFalse(isExecutionSettled({ expected: defaultRequest, value: null, failure: null, waiting: true }))
    assert.isTrue(isExecutionSettled({ expected: defaultRequest, value: null, failure: "boom", waiting: false }))
  })
})

describe("rack WebMCP port", () => {
  it.effect("dispatches messages and resolves with the next settled state", () =>
    Effect.gen(function* dispatchAndSettle() {
      const ref = yield* SubscriptionRef.make<VersionedRackState>({ version: 0, state: baseState })
      const offered = yield* Queue.unbounded<AppMessageType>()

      const port = makeRackAgentPort(ref, (message) => {
        Queue.offerUnsafe(offered, message)
      })

      const pending = yield* port.dispatch([AppMessage.SelectedProgram({ programId: "odds" })]).pipe(Effect.forkChild)

      const message = yield* Queue.take(offered)

      assert.deepStrictEqual(message, AppMessage.SelectedProgram({ programId: "odds" }))

      const running: VersionedRackState = { version: 1, state: { ...baseState, programId: "odds", settled: false } }
      const finished: VersionedRackState = { version: 2, state: { ...baseState, programId: "odds", budgetLimit: 30 } }

      yield* SubscriptionRef.set(ref, running)
      yield* SubscriptionRef.set(ref, finished)

      const settled = yield* Fiber.join(pending)

      assert.strictEqual(settled.programId, "odds")
      assert.strictEqual(settled.budgetLimit, 30)
      assert.strictEqual(port.current().budgetLimit, 30)
    })
  )

  it.effect("falls back to the latest state when nothing settles within the budget", () =>
    Effect.gen(function* settleTimeout() {
      const ref = yield* SubscriptionRef.make<VersionedRackState>({ version: 3, state: baseState })
      const waiting = yield* settledAfter(ref, 3).pipe(Effect.forkChild)

      yield* Effect.yieldNow

      const unsettled: VersionedRackState = { version: 4, state: { ...baseState, guideOpen: true, settled: false } }

      yield* SubscriptionRef.set(ref, unsettled)
      yield* TestClock.adjust("2 seconds")

      const latest = yield* Fiber.join(waiting)

      assert.isTrue(latest.guideOpen)
      assert.isFalse(latest.settled)
    })
  )
})
