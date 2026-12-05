import { assert, describe, it } from "@effect/vitest"
import { registerWebMcpToolsScoped, webMcpInspector } from "@forkscript-website/forkscript-runtime/webmcp"
import type { WebMcpInspector, WebMcpRealm, WebMcpToolInput } from "@forkscript-website/forkscript-runtime/webmcp"
import { Deferred, Effect, Fiber, Queue, Schema, Stream, SubscriptionRef } from "effect"
import { TestClock } from "effect/testing"

import type { BoardState } from "#domain/GameState"
import { BuiltinLevels } from "#domain/Level"

import { AppMessage } from "../src/AppMessage.ts"
import { forkgameToolStream, settleAfter } from "../src/components/web-mcp-bridge.ts"
import { boardRows, forkgameTools } from "../src/webmcp/forkgame-tools.ts"
import type { AgentSnapshot } from "../src/webmcp/forkgame-tools.ts"
import { bridgeBurn, opening } from "./agent-view.ts"

const ToolState = Schema.Struct({
  level: Schema.Struct({ id: Schema.String, objective: Schema.String }),
  status: Schema.Struct({ turn: Schema.Int, won: Schema.Boolean, lost: Schema.Boolean, softlocked: Schema.Boolean }),
  board: Schema.Struct({ rows: Schema.Array(Schema.String) }),
  timeline: Schema.Struct({
    nodeCount: Schema.Int,
    branchCount: Schema.Int,
    forkCount: Schema.Int,
    canUndo: Schema.Boolean,
    path: Schema.Array(Schema.String),
  }),
  foresight: Schema.Struct({ verdict: Schema.String, solution: Schema.NullOr(Schema.Array(Schema.String)) }),
  powers: Schema.Struct({ ghostSwarm: Schema.Boolean, showPath: Schema.Boolean }),
  levels: Schema.Array(Schema.Struct({ id: Schema.String, current: Schema.Boolean })),
})

const ActionResult = Schema.Struct({
  action: Schema.String,
  changed: Schema.Boolean,
  refused: Schema.Boolean,
  state: ToolState,
})

const decodeState = Schema.decodeUnknownSync(ToolState)

const decodeAction = Schema.decodeUnknownSync(ActionResult)

const call = (inspector: WebMcpInspector, name: string, input: WebMcpToolInput = {}) =>
  Effect.promise(() => inspector.callTool(name, input))

const harness = (
  answer: (view: AgentSnapshot, message: AppMessage) => AgentSnapshot,
  initial: AgentSnapshot = opening
) =>
  Effect.gen(function* buildHarness() {
    const views = yield* SubscriptionRef.make(initial)
    const deliveries = yield* Queue.unbounded<AppMessage>()
    const sent: AppMessage[] = []
    const realm: WebMcpRealm = { document: {} }

    const deliver = (message: AppMessage) =>
      Effect.flatMap(SubscriptionRef.get(views), (view) => {
        sent.push(message)

        return SubscriptionRef.set(views, answer(view, message)).pipe(Effect.andThen(Queue.offer(deliveries, message)))
      })

    yield* registerWebMcpToolsScoped(
      forkgameTools({
        current: SubscriptionRef.get(views),
        send: (message, done) =>
          Effect.flatMap(SubscriptionRef.get(views), (before) => settleAfter(views, before, deliver(message), done)),
      }),
      realm
    )

    const inspector = webMcpInspector(realm)

    assert.isDefined(inspector)

    return { deliveries, inspector, sent, views }
  })

const refuse = (view: AgentSnapshot): AgentSnapshot => ({ ...view, refusals: view.refusals + 1 })

const board: BoardState = {
  grid: ["#######", "#.@.DG#", "#.B.S.#", "#>....#", "#######"],
  width: 7,
  player: 9,
  crates: [16],
  pits: [],
  doorsOpen: false,
  beams: [23, 24],
  sentinels: [19],
  phases: [0],
  turn: 0,
  turnsLeft: 12,
}

describe("Forkgame WebMCP tools", () => {
  it("draws the board as text rows with the player, crates, beams and sentinels over the terrain", () => {
    assert.deepStrictEqual(boardRows(board), ["#######", "#.@.DG#", "#.B.SM#", "#>**..#", "#######"])
    assert.deepStrictEqual(boardRows({ ...board, doorsOpen: true, player: 10 })[1], "#..@dG#")
  })

  it.effect("registers six tools and reads the board, timeline and Foresight verdict without sending anything", () =>
    Effect.gen(function* readsState() {
      const { inspector, sent } = yield* harness(refuse)
      const tools = inspector.listTools()

      assert.deepStrictEqual(
        tools.map((tool) => tool.name),
        [
          "forkgame_get_state",
          "forkgame_select_level",
          "forkgame_move",
          "forkgame_jump_timeline",
          "forkgame_toggle_powers",
          "forkgame_toggle_explain",
        ]
      )
      assert.isTrue(tools[0]?.annotations?.readOnlyHint)

      const result = yield* call(inspector, "forkgame_get_state")
      const state = decodeState(result.structuredContent)

      assert.isUndefined(result.isError)
      assert.strictEqual(state.level.objective, "Push the crate south. Reach the goal (G) within 12 turns. Par is 5.")
      assert.deepStrictEqual(state.status, { turn: 1, won: false, lost: false, softlocked: false })
      assert.deepStrictEqual(state.board.rows, opening.rows)
      assert.deepStrictEqual(state.timeline, {
        nodeCount: 3,
        branchCount: 2,
        forkCount: 1,
        canUndo: true,
        path: ["right"],
      })
      assert.deepStrictEqual(state.foresight, { verdict: "winnable", solution: ["right", "right"] })
      assert.deepStrictEqual(state.levels, [
        { id: "first-step", current: true },
        { id: "bridge-burn", current: false },
      ])
      assert.deepStrictEqual(sent, [])
    }).pipe(Effect.scoped)
  )

  it.effect("sends each move and timeline step as the key it stands for, and reports a refused move", () =>
    Effect.gen(function* sendsMoves() {
      const { inspector, sent } = yield* harness(refuse)

      for (const move of ["up", "down", "left", "right", "wait", "undo", "redo", "restart"]) {
        const result = decodeAction((yield* call(inspector, "forkgame_move", { move })).structuredContent)

        assert.strictEqual(result.action, move)
        assert.isTrue(result.changed)
        assert.isTrue(result.refused)
      }

      assert.deepStrictEqual(sent, [
        AppMessage.RequestedMove({ move: "N" }),
        AppMessage.RequestedMove({ move: "S" }),
        AppMessage.RequestedMove({ move: "W" }),
        AppMessage.RequestedMove({ move: "E" }),
        AppMessage.RequestedMove({ move: "WAIT" }),
        AppMessage.RequestedUndo(),
        AppMessage.RequestedRedo(),
        AppMessage.RequestedRestart(),
      ])
    }).pipe(Effect.scoped)
  )

  it.effect("rejects input its Schema does not decode, without sending a message", () =>
    Effect.gen(function* rejectsInput() {
      const { inspector, sent } = yield* harness(refuse)

      for (const [name, input] of [
        ["forkgame_move", { move: "north" }],
        ["forkgame_move", {}],
        ["forkgame_select_level", { levelId: "no-such-level" }],
        ["forkgame_toggle_powers", { power: "x-ray" }],
        ["forkgame_toggle_powers", { power: "ghosts", enabled: "yes" }],
        ["forkgame_toggle_explain", { target: "seal" }],
        ["forkgame_jump_timeline", { nodeId: 1.5 }],
      ] as const) {
        const result = yield* call(inspector, name, input)

        assert.isTrue(result.isError, name)
        assert.match(result.content[0]?.text ?? "", /^Invalid input: /u)
      }

      assert.deepStrictEqual(sent, [])
    }).pipe(Effect.scoped)
  )

  it.effect("toggles the powers, and leaves a power already in the state asked for alone", () =>
    Effect.gen(function* togglesPowers() {
      const { inspector, sent } = yield* harness((view, message) =>
        AppMessage.matchOrElse(
          message,
          {
            ToggledGhosts: () => ({ ...view, ghosts: !view.ghosts }),
            RequestedForesight: () => ({ ...view, showPath: !view.showPath }),
            RequestedOpenCodeModal: () => ({ ...view, codeModal: true }),
            RequestedCloseCodeModal: () => ({ ...view, codeModal: false }),
            RequestedHint: () => ({ ...view, turn: view.turn + 1 }),
          },
          () => view
        )
      )

      const ghostsOff = decodeAction(
        (yield* call(inspector, "forkgame_toggle_powers", { power: "ghosts", enabled: false })).structuredContent
      )

      assert.isFalse(ghostsOff.changed)

      const ghostsOn = decodeAction(
        (yield* call(inspector, "forkgame_toggle_powers", { power: "ghosts" })).structuredContent
      )

      assert.isTrue(ghostsOn.state.powers.ghostSwarm)

      const path = decodeAction(
        (yield* call(inspector, "forkgame_toggle_powers", { power: "foresight", enabled: true })).structuredContent
      )

      assert.isTrue(path.state.powers.showPath)

      const hint = decodeAction(
        (yield* call(inspector, "forkgame_toggle_powers", { power: "stepHint" })).structuredContent
      )

      assert.strictEqual(hint.state.status.turn, 2)

      yield* call(inspector, "forkgame_toggle_powers", { power: "codeModal" })
      yield* call(inspector, "forkgame_toggle_powers", { power: "codeModal", enabled: true })
      yield* call(inspector, "forkgame_toggle_powers", { power: "codeModal", enabled: false })

      assert.deepStrictEqual(sent, [
        AppMessage.ToggledGhosts(),
        AppMessage.RequestedForesight(),
        AppMessage.RequestedHint(),
        AppMessage.RequestedOpenCodeModal(),
        AppMessage.RequestedCloseCodeModal(),
      ])
    }).pipe(Effect.scoped)
  )

  it.effect("opens the explain guide, a pane's explainer, or the Code dialog for code", () =>
    Effect.gen(function* opensExplainers() {
      const { inspector, sent } = yield* harness((view, message) =>
        AppMessage.matchOrElse(
          message,
          {
            ToggledExplainGuide: () => ({ ...view, explainGuide: !view.explainGuide }),
            ToggledExplainTopic: ({ topic }) => ({ ...view, explainTopic: view.explainTopic === topic ? null : topic }),
            RequestedOpenCodeModal: () => ({ ...view, codeModal: true }),
          },
          () => view
        )
      )

      yield* call(inspector, "forkgame_toggle_explain", { target: "guide" })
      yield* call(inspector, "forkgame_toggle_explain", { target: "timeline", open: true })
      yield* call(inspector, "forkgame_toggle_explain", { target: "timeline", open: true })
      yield* call(inspector, "forkgame_toggle_explain", { target: "board", open: false })
      yield* call(inspector, "forkgame_toggle_explain", { target: "code" })

      assert.deepStrictEqual(sent, [
        AppMessage.ToggledExplainGuide(),
        AppMessage.ToggledExplainTopic({ topic: "timeline" }),
        AppMessage.RequestedOpenCodeModal(),
      ])
    }).pipe(Effect.scoped)
  )

  it.effect("jumps to a timeline node it knows, and names the range for one it does not", () =>
    Effect.gen(function* jumpsTimeline() {
      const { inspector, sent } = yield* harness((view, message) =>
        AppMessage.matchOrElse(
          message,
          {
            PickedTimelineNode: ({ id }) => ({ ...view, activeId: id }),
          },
          () => view
        )
      )

      const missing = yield* call(inspector, "forkgame_jump_timeline", { nodeId: 9 })

      assert.isTrue(missing.isError)
      assert.strictEqual(missing.content[0]?.text, "No timeline node 9: the timeline has nodes 0 to 2.")

      const jumped = decodeAction((yield* call(inspector, "forkgame_jump_timeline", { nodeId: 2 })).structuredContent)

      assert.deepStrictEqual(jumped.state.timeline.path, ["down"])
      assert.strictEqual(sent.length, 1)
    }).pipe(Effect.scoped)
  )

  it.effect("selects a built-in level by id and answers once that level is live", () =>
    Effect.gen(function* selectsLevel() {
      const { deliveries, inspector, sent, views } = yield* harness((view, message) =>
        AppMessage.matchOrElse(
          message,
          {
            RequestedLevel: () => ({ ...view, live: false, activity: "opening" as const }),
          },
          () => view
        )
      )

      const selected = yield* Effect.forkChild(call(inspector, "forkgame_select_level", { levelId: "bridge-burn" }))

      yield* Queue.take(deliveries)

      yield* SubscriptionRef.update(views, (view): AgentSnapshot => ({ ...view, activity: "idle" }))
      yield* SubscriptionRef.update(views, (view) => ({ ...view, live: true, level: bridgeBurn }))

      const result = decodeAction((yield* Fiber.join(selected)).structuredContent)

      assert.strictEqual(result.state.level.id, "bridge-burn")
      assert.deepStrictEqual(sent, [
        AppMessage.RequestedLevel({ index: BuiltinLevels.findIndex((level) => level.id === "bridge-burn") }),
      ])
    }).pipe(Effect.scoped)
  )

  it.effect("answers with the unchanged view when the game does not react within the first-change window", () =>
    Effect.gen(function* settlesUnchanged() {
      const views = yield* SubscriptionRef.make(opening)
      const settled = yield* Effect.forkChild(settleAfter(views, opening, Effect.void, () => true))

      yield* Effect.yieldNow

      yield* TestClock.adjust("1 second")

      assert.strictEqual(yield* Fiber.join(settled), opening)
    })
  )

  it.effect(
    "the mount's stream registers the tools, relays each request to the app, and unregisters when it ends",
    () =>
      Effect.gen(function* exposesTools() {
        const realm: WebMcpRealm = { document: {} }
        const renders = yield* Queue.unbounded<AgentSnapshot>()
        const started = yield* Deferred.make<boolean>()
        const relayed: AppMessage[] = []

        yield* Queue.offer(renders, opening)

        const changes = Stream.fromQueue(renders).pipe(Stream.tap(() => Deferred.succeed(started, true)))

        const app = forkgameToolStream(opening, changes, realm).pipe(
          Stream.runForEach((message) => {
            relayed.push(message)

            return Queue.offer(renders, { ...opening, turn: opening.turn + relayed.length })
          })
        )

        const running = yield* Effect.forkChild(app)

        yield* Deferred.await(started)

        const inspector = webMcpInspector(realm)

        assert.isDefined(inspector)
        assert.strictEqual(inspector.listTools().length, 6)

        const moved = decodeAction((yield* call(inspector, "forkgame_move", { move: "up" })).structuredContent)

        assert.strictEqual(moved.state.status.turn, 2)
        assert.isTrue(moved.changed)
        assert.deepStrictEqual(relayed, [AppMessage.RequestedMove({ move: "N" })])

        yield* Fiber.interrupt(running)

        assert.deepStrictEqual(inspector.listTools(), [])
      })
  )
})
