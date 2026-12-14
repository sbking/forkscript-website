import { Command, Router } from "@effect/ui"
import { Story } from "@effect/ui/testing"
import { assert, describe, layer } from "@effect/vitest"
import { registerWebMcpToolsScoped, webMcpInspector } from "@forkscript-website/forkscript-runtime/webmcp"
import type { WebMcpRealm, WebMcpToolInput, WebMcpToolResult } from "@forkscript-website/forkscript-runtime/webmcp"
import { Effect, Fiber, Option, Predicate, Queue, SubscriptionRef } from "effect"
import { constFalse, constVoid } from "effect/Function"
import { AsyncResult } from "effect/reactivity"

import { XRAY_REGIONS } from "#domain/explain-content"
import { defaultConstraints, defaultSeed } from "#domain/sheet"
import type { SheetId } from "#domain/sheet"

import { studioRoute } from "../src/routes.ts"
import { SolverClient } from "../src/services/solver-client.ts"
import { generatorCode } from "../src/services/solver-engine.ts"
import { SheetWorkspaceMessage } from "../src/sheet-workspace-message.ts"
import {
  defaultViewPrefs,
  SheetWorkspaceEvents,
  SheetWorkspaceNoDeps,
  workspaceSnapshot,
} from "../src/sheet-workspace.ts"
import type { SheetWorkspaceProps } from "../src/sheet-workspace.ts"
import type { ForkgenState } from "../src/webmcp/forkgen-snapshot.ts"
import { ForkgenWebMcpHub, forkgenTools, hubBridge } from "../src/webmcp/forkgen-webmcp.ts"
import type { CodePopoverDom, ForkgenBridge } from "../src/webmcp/forkgen-webmcp.ts"
import { defaultRequest, initialReport, TestServices, workspaceProps } from "./fixtures.ts"

type WorkspaceMessage = typeof SheetWorkspaceMessage.Type

const client = { requestUserInteraction: <A>(interaction: () => Promise<A>) => interaction() }

const textOf = (result: WebMcpToolResult) => result.content.map((part) => part.text).join("")

const solvedWorkspace = (
  sheet: SheetId = "dungeon",
  seed = defaultSeed,
  overrides: Partial<SheetWorkspaceProps> = {}
) =>
  Effect.gen(function* solveWorkspace() {
    const props = workspaceProps(sheet, seed, overrides)
    const solver = yield* SolverClient

    const report = yield* Effect.orDie(
      solver.solve({ ...defaultRequest(sheet, seed), constraints: props.initialConstraints, code: props.code })
    )

    const s = yield* Story.make(SheetWorkspaceNoDeps, props)

    s.loaded("initial", report).expectNone()

    return { report, state: workspaceSnapshot(s.model, props, AsyncResult.success(report)) }
  })

interface Recording {
  readonly bridge: ForkgenBridge
  readonly sent: (readonly WorkspaceMessage[])[]
  readonly pressed: boolean[]
}

const recording = (state: ForkgenState, codeExplainOpen = false): Recording => {
  const sent: (readonly WorkspaceMessage[])[] = []
  const pressed: boolean[] = []

  const bridge: ForkgenBridge = {
    read: Effect.sync(() => state),
    send: (messages) =>
      Effect.sync(() => {
        sent.push(messages)

        return { settled: true, state }
      }),
    codeExplainOpen: Effect.succeed(codeExplainOpen),
    pressCodeExplain: (open) =>
      Effect.sync(() => {
        pressed.push(open)

        return open
      }),
  }

  return { bridge, sent, pressed }
}

const call = (bridge: ForkgenBridge, name: string, input: WebMcpToolInput = {}) =>
  Effect.gen(function* callTool() {
    const tool = forkgenTools(bridge).find((entry) => entry.name === name)

    if (tool === undefined) {
      return assert.fail(`no tool ${name}`)
    }

    return yield* tool.executeEffect(input, client)
  })

const closedPopover: CodePopoverDom = { shown: constFalse, press: constVoid, watch: () => constVoid }

const togglingPopover = () => {
  const state = { open: false, watchers: new Set<() => void>(), presses: 0 }

  const dom: CodePopoverDom = {
    shown: () => state.open,
    press: () => {
      state.presses += 1
      queueMicrotask(() => {
        state.open = !state.open

        for (const watcher of state.watchers) {
          watcher()
        }
      })
    },
    watch: (onChange) => {
      state.watchers.add(onChange)

      return () => {
        state.watchers.delete(onChange)
      }
    },
  }

  return { dom, state }
}

const leftDungeon = SheetWorkspaceEvents.Left({ constraints: defaultConstraints("dungeon"), view: defaultViewPrefs })

layer(TestServices, { timeout: "180 seconds", excludeTestServices: true })("Forkgen WebMCP", (it) => {
  describe("the snapshot", () => {
    it.effect("reads the verified dungeon plate, its search, its switches and its live code", () =>
      Effect.gen(function* readsVerifiedDungeon() {
        const { report, state } = yield* solvedWorkspace()

        assert.strictEqual(state.sheet, "dungeon")
        assert.strictEqual(state.seed, defaultSeed)
        assert.strictEqual(state.verdict, "verified")
        assert.strictEqual(state.badge, "VERIFIED")
        assert.isFalse(state.busy)
        assert.strictEqual(state.search?.branches, report.forks)
        assert.strictEqual(state.search?.rewinds, 169)
        assert.strictEqual(state.search?.conflicts, 95)
        assert.strictEqual(
          state.conflictReasons.reduce((sum, reason) => sum + reason.count, 0),
          95
        )
        assert.deepStrictEqual(
          state.constraints.map((entry) => [entry.key, entry.enabled, entry.impossible]),
          [
            ["keyBeforeGate", true, false],
            ["minPath", true, false],
            ["vaultDetour", true, false],
            ["sealCorridors", false, true],
          ]
        )
        assert.isFalse(state.impossibleMode)
        assert.isTrue(state.replay?.atEnd)
        assert.deepStrictEqual(state.overlays, { heatmap: true, ghosts: true, speed: "1x", playing: false })
        assert.strictEqual(state.code.source, generatorCode("dungeon"))
        assert.isFalse(state.code.edited)
        assert.deepStrictEqual(state.explain, { guide: false, topic: null })
      })
    )

    it.effect("proves the sealed dungeon impossible", () =>
      Effect.gen(function* provesSealedDungeon() {
        const { state } = yield* solvedWorkspace("dungeon", defaultSeed, {
          initialConstraints: { ...defaultConstraints("dungeon"), sealCorridors: true },
        })

        assert.strictEqual(state.verdict, "impossible")
        assert.isTrue(state.impossibleMode)
        assert.notStrictEqual(state.search?.proof, "none")
      })
    )

    it.effect("calls the wfc sheet pipes and says it is solving before its plate loads", () =>
      Effect.sync(() => {
        const props = workspaceProps("wfc", 12)

        const state = workspaceSnapshot(
          Story.start(SheetWorkspaceNoDeps, props).model,
          props,
          AsyncResult.initial(true)
        )

        assert.strictEqual(state.sheet, "pipes")
        assert.strictEqual(state.verdict, "solving")
        assert.isTrue(state.busy)
        assert.isNull(state.search)
        assert.isNull(state.replay)
      })
    )
  })

  describe("the tools", () => {
    it.effect("register six tools, with only forkgen_get_state read-only", () =>
      Effect.gen(function* registersSixTools() {
        const { state } = yield* solvedWorkspace()
        const realm: WebMcpRealm = { document: {} }

        const inspector = yield* Effect.scoped(
          Effect.gen(function* registerTools() {
            yield* registerWebMcpToolsScoped(forkgenTools(recording(state).bridge), realm)
            const mounted = webMcpInspector(realm) ?? assert.fail("no inspector")
            const tools = mounted.listTools()

            assert.deepStrictEqual(
              tools.map((tool) => tool.name),
              [
                "forkgen_get_state",
                "forkgen_select_sheet",
                "forkgen_set_seed",
                "forkgen_toggle_constraints",
                "forkgen_edit_generator",
                "forkgen_toggle_explain",
              ]
            )
            assert.deepStrictEqual(
              tools.filter((tool) => tool.annotations?.readOnlyHint === true).map((tool) => tool.name),
              ["forkgen_get_state"]
            )

            const result = yield* Effect.promise(() => mounted.callTool("forkgen_get_state"))

            assert.isUndefined(result.isError)
            assert.match(textOf(result), /"verdict":"verified"/u)
            assert.match(textOf(result), /"sheet":"pipes"/u)
            const seed = tools.find((tool) => tool.name === "forkgen_set_seed")
            assert.strictEqual(seed?.inputSchema.properties?.seed?.minimum, 1)
            assert.strictEqual(seed?.inputSchema.properties?.seed?.maximum, 9999)
            assert.strictEqual(seed?.inputSchema.additionalProperties, false)

            const invalid = yield* Effect.promise(() =>
              mounted.callTool("forkgen_set_seed", { seed: 10_000, surprise: true })
            )

            assert.isTrue(invalid.isError)
            assert.include(textOf(invalid), "WebMcpInputError")

            return mounted
          })
        )

        assert.lengthOf(inspector.listTools(), 0)
      })
    )

    it.effect("switch sheets and seeds in one navigation, and refuse seeds off the dial", () =>
      Effect.gen(function* switchesSheetsAndSeeds() {
        const { state } = yield* solvedWorkspace()
        const { bridge, sent } = recording(state)
        const pipes = yield* call(bridge, "forkgen_select_sheet", { sheet: "pipes", seed: 12 })

        assert.isUndefined(pipes.isError)

        const same = yield* call(bridge, "forkgen_select_sheet", { sheet: "dungeon" })

        assert.match(textOf(same), /"changed":false/u)

        const off = yield* call(bridge, "forkgen_select_sheet", { sheet: "pcb", seed: 0 })

        assert.isTrue(off.isError)

        const unknown = yield* call(bridge, "forkgen_select_sheet", { sheet: "circuit" })

        assert.match(textOf(unknown), /Invalid input/u)
        yield* call(bridge, "forkgen_set_seed", { step: "next" })
        yield* call(bridge, "forkgen_set_seed", { step: "random" })
        yield* call(bridge, "forkgen_set_seed", { seed: 777 })

        const kept = yield* call(bridge, "forkgen_set_seed", { seed: defaultSeed })

        assert.match(textOf(kept), /"changed":false/u)

        const both = yield* call(bridge, "forkgen_set_seed", { seed: 3, step: "next" })

        assert.isTrue(both.isError)
        assert.deepStrictEqual(sent, [
          [SheetWorkspaceMessage.RequestedSheetWebMcp({ sheet: "wfc", seed: 12 })],
          [SheetWorkspaceMessage.RequestedSheetWebMcp({ sheet: "dungeon", seed: defaultSeed + 1 })],
          [SheetWorkspaceMessage.ClickedRandomSeed()],
          [SheetWorkspaceMessage.RequestedSheetWebMcp({ sheet: "dungeon", seed: 777 })],
        ])
      })
    )

    it.effect("step the dial off its first seed onto its last", () =>
      Effect.gen(function* wrapsTheDial() {
        const { state } = yield* solvedWorkspace()
        const { bridge, sent } = recording({ ...state, seed: 1 })

        yield* call(bridge, "forkgen_set_seed", { step: "previous" })
        assert.deepStrictEqual(sent, [[SheetWorkspaceMessage.RequestedSheetWebMcp({ sheet: "dungeon", seed: 9999 })]])
      })
    )

    it.effect("flip impossible mode, constraints by label, overlays and the replay", () =>
      Effect.gen(function* flipsSwitches() {
        const { state } = yield* solvedWorkspace()
        const { bridge, sent } = recording(state)
        const impossible = yield* call(bridge, "forkgen_toggle_constraints", { impossible: true })

        assert.isUndefined(impossible.isError)
        yield* call(bridge, "forkgen_toggle_constraints", { constraint: "min path" })
        yield* call(bridge, "forkgen_toggle_constraints", { heatmap: false, ghosts: false, speed: "2x" })
        yield* call(bridge, "forkgen_toggle_constraints", { step: "first", play: true })

        const atEnd = yield* call(bridge, "forkgen_toggle_constraints", { step: "final" })

        assert.isUndefined(atEnd.isError)

        const unknown = yield* call(bridge, "forkgen_toggle_constraints", { constraint: "gravity" })

        assert.match(textOf(unknown), /No constraint on Lock-and-Key Dungeon matches "gravity"/u)

        const nothing = yield* call(bridge, "forkgen_toggle_constraints", {})

        assert.isTrue(nothing.isError)
        assert.deepStrictEqual(sent, [
          [SheetWorkspaceMessage.ToggledConstraintSwitch({ key: "sealCorridors", checked: true })],
          [SheetWorkspaceMessage.ToggledConstraintSwitch({ key: "minPath", checked: false })],
          [
            SheetWorkspaceMessage.ToggledHeatmapSwitch({ checked: false }),
            SheetWorkspaceMessage.ToggledGhostsSwitch({ checked: false }),
            SheetWorkspaceMessage.ToggledSpeedGroup({ value: ["2x"] }),
          ],
          [SheetWorkspaceMessage.ScrubbedReplay({ index: 0 })],
          [SheetWorkspaceMessage.ClickedTogglePlay()],
        ])
      })
    )

    it.effect("edit, run and reset the live generator", () =>
      Effect.gen(function* editsTheGenerator() {
        const { state } = yield* solvedWorkspace()
        const { bridge, sent } = recording(state)
        const source = `${generatorCode("dungeon")}\n`
        const ran = yield* call(bridge, "forkgen_edit_generator", { source })

        assert.isUndefined(ran.isError)
        yield* call(bridge, "forkgen_edit_generator", { source, run: false, showCode: false })
        yield* call(bridge, "forkgen_edit_generator", { reset: true })

        const neither = yield* call(bridge, "forkgen_edit_generator", {})

        assert.isTrue(neither.isError)

        const blank = yield* call(bridge, "forkgen_edit_generator", { source: "  " })

        assert.match(textOf(blank), /empty/u)
        assert.deepStrictEqual(sent, [
          [
            SheetWorkspaceMessage.EditedCodeEditor({ source }),
            SheetWorkspaceMessage.SelectedInspectorTabs({ value: "code" }),
          ],
          [SheetWorkspaceMessage.RequestedRunCodeEditor()],
          [SheetWorkspaceMessage.EditedCodeEditor({ source })],
          [
            SheetWorkspaceMessage.RequestedResetCodeEditor(),
            SheetWorkspaceMessage.SelectedInspectorTabs({ value: "code" }),
          ],
        ])
      })
    )

    it.effect("open the guide, inline topics and the code popover, and return their text", () =>
      Effect.gen(function* opensExplainers() {
        const { state } = yield* solvedWorkspace()
        const guided = recording({ ...state, explain: { guide: true, topic: null } })
        const guide = yield* call(guided.bridge, "forkgen_toggle_explain", { open: true })

        assert.match(textOf(guide), /"open":true/u)
        assert.lengthOf(guided.sent, 0)

        for (const region of XRAY_REGIONS) {
          assert.include(textOf(guide), region.title)
        }

        const onCode = recording({ ...state, tab: "code" })

        yield* call(onCode.bridge, "forkgen_toggle_explain")

        const constraints = yield* call(onCode.bridge, "forkgen_toggle_explain", { topic: "constraints", open: true })

        assert.match(textOf(constraints), /"title":/u)

        const code = yield* call(onCode.bridge, "forkgen_toggle_explain", { topic: "code" })

        assert.match(textOf(code), /"open":true/u)
        assert.deepStrictEqual(onCode.sent, [
          [SheetWorkspaceMessage.ToggledExplainOverlay()],
          [SheetWorkspaceMessage.SelectedInspectorTabs({ value: "spec" })],
          [SheetWorkspaceMessage.OpenedExplainTopic({ topic: "constraints" })],
        ])
        assert.deepStrictEqual(onCode.pressed, [true])

        const onPlate = recording({ ...state, tab: "code", explain: { guide: false, topic: "plate" } }, true)

        yield* call(onPlate.bridge, "forkgen_toggle_explain", { topic: "plate", open: false })
        yield* call(onPlate.bridge, "forkgen_toggle_explain", { topic: "code", open: true })
        assert.deepStrictEqual(onPlate.sent, [[SheetWorkspaceMessage.ClosedExplainTopic({ topic: "plate" })]])
        assert.deepStrictEqual(onPlate.pressed, [])
      })
    )
  })

  describe("the hub", () => {
    it.effect("queues the tool's messages and answers once a matching plate settles", () =>
      Effect.gen(function* settlesThroughTheHub() {
        const { state } = yield* solvedWorkspace()
        const hub = yield* ForkgenWebMcpHub
        const bridge = hubBridge(hub, state, closedPopover)

        assert.strictEqual((yield* bridge.read).seed, defaultSeed)

        const sending = yield* Effect.forkChild(
          bridge.send([SheetWorkspaceMessage.ClickedNextSeed()], (next) => next.seed === defaultSeed + 1)
        )

        assert.deepStrictEqual(yield* Queue.take(hub.outbox), SheetWorkspaceMessage.ClickedNextSeed())
        yield* SubscriptionRef.set(hub.latest, Option.some({ ...state, seed: defaultSeed + 1, busy: true }))
        yield* SubscriptionRef.set(hub.latest, Option.some({ ...state, seed: defaultSeed + 1 }))

        const settled = yield* Fiber.join(sending)

        assert.isTrue(settled.settled)
        assert.strictEqual(settled.state.seed, defaultSeed + 1)
        assert.isFalse(settled.state.busy)
      }).pipe(Effect.provide(ForkgenWebMcpHub.layer))
    )

    it.effect("presses the code popover's trigger and waits for the popover to show, then hide", () =>
      Effect.gen(function* pressesCodePopover() {
        const { state } = yield* solvedWorkspace()
        const hub = yield* ForkgenWebMcpHub
        const popover = togglingPopover()
        const bridge = hubBridge(hub, state, popover.dom)

        assert.isFalse(yield* bridge.codeExplainOpen)
        assert.isTrue(yield* bridge.pressCodeExplain(true))
        assert.isTrue(yield* bridge.codeExplainOpen)
        assert.isFalse(yield* bridge.pressCodeExplain(false))
        assert.strictEqual(popover.state.presses, 2)
        assert.strictEqual(popover.state.watchers.size, 0)
      }).pipe(Effect.provide(ForkgenWebMcpHub.layer))
    )
  })

  describe("the workspace", () => {
    it.effect("goes to another sheet and seed in one push, or steps its own dial", () =>
      Effect.gen(function* navigatesForTheAgent() {
        const s = yield* Story.make(SheetWorkspaceNoDeps, workspaceProps("dungeon"))

        s.loaded("initial", yield* initialReport("dungeon")).expectNone()
        s.send(SheetWorkspaceMessage.RequestedSheetWebMcp({ sheet: "wfc", seed: 12 }))
          .expectExact(Router.Push)
          .emitted(leftDungeon)
        assert.deepStrictEqual(
          s.pending
            .filter((pending) => pending.command.name === Command.nameOf(Router.Push))
            .map((pending) => {
              const args: unknown = pending.command.args

              return Predicate.hasProperty(args, "route") ? args.route : args
            }),
          [studioRoute({ sheet: "wfc", seed: 12, tab: "spec" })]
        )
        s.resolve(Router.Push, "navigated")
        s.send(SheetWorkspaceMessage.RequestedSheetWebMcp({ sheet: "dungeon", seed: 77 }))
          .expectExact(Router.Push)
          .emitted(leftDungeon)
        assert.strictEqual(s.model.pendingSeed, 77)
        s.resolve(Router.Push, "navigated")
      })
    )
  })
})
