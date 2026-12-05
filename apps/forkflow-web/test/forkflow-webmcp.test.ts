import { Command, Router } from "@effect/ui"
import { Story } from "@effect/ui/testing"
import { assert, describe, layer } from "@effect/vitest"
import { webMcpInspector } from "@forkscript-website/forkscript-runtime/webmcp"
import type { WebMcpRealm, WebMcpToolInput } from "@forkscript-website/forkscript-runtime/webmcp"
import { Effect, Option, Predicate, Schema, SubscriptionRef } from "effect"
import type { Layer } from "effect"

import { ExplainTopic } from "#components/Explain"
import { ForkflowWebMcpState, serveForkflowWebMcp } from "#components/forkflow-webmcp"

import {
  AppNoDeps,
  AuditSession,
  ClearSaveLink,
  CloseSession,
  OpenSession,
  ReadSaveLink,
  SealNode,
  StepChoice,
  WakeSave,
  WalkPaths,
  webMcpStateAt,
} from "../src/App.ts"
import { AppMessage } from "../src/AppMessage.ts"
import { AppRoute, saveTokenOf, searchOfRoute } from "../src/routes.ts"
import { initialOf, routeAt, settle, TestServices } from "./fixtures.ts"

const workCommands = [
  OpenSession,
  AuditSession,
  StepChoice,
  WalkPaths,
  SealNode,
  WakeSave,
  CloseSession,
  ReadSaveLink,
  ClearSaveLink,
] as const

const Reply = Schema.Struct({ settled: Schema.Boolean, state: ForkflowWebMcpState })

const StateReply = Schema.Struct({
  state: ForkflowWebMcpState,
  teaching: Schema.Struct({
    workflow: Schema.String,
    concept: Schema.Struct({ topic: ExplainTopic, title: Schema.String, howForkScriptDoesIt: Schema.String }),
  }),
  workflows: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String })),
  source: Schema.NullOr(Schema.String),
})

const FreezeReply = Schema.Struct({
  settled: Schema.Boolean,
  link: Schema.Struct({ nodeId: Schema.Int, hashLink: Schema.String, previewLink: Schema.String, bytes: Schema.Int }),
  state: ForkflowWebMcpState,
})

const GuideReply = Schema.Struct({
  settled: Schema.Boolean,
  guideOn: Schema.Boolean,
  guide: Schema.Array(Schema.Struct({ topic: ExplainTopic, short: Schema.String })),
})

const TopicReply = Schema.Struct({
  settled: Schema.Boolean,
  open: Schema.Boolean,
  mode: Schema.String,
  content: Schema.Struct({ topic: ExplainTopic, title: Schema.String, tryThis: Schema.String }),
  explain: Schema.Struct({ guideOn: Schema.Boolean, topic: Schema.NullOr(ExplainTopic) }),
})

const isRoute = Schema.is(AppRoute)

const queryKey = (route: AppRoute) => {
  const search = searchOfRoute(route)

  return `${search.wf}|${search.mode === "audit"}|${saveTokenOf(route) ?? ""}`
}

const openDesk = Effect.fn("WebMcpTest.openDesk")(function* openDesk(url: string) {
  const route = routeAt(url)
  const search = searchOfRoute(route)
  const s = yield* Story.make(AppNoDeps, { route })
  const loadedKey = { current: queryKey(route) }

  const pushedRoute = () => {
    const args = s.pending.find((entry) => entry.command.name === Command.nameOf(Router.Push))?.command.args

    return Predicate.hasProperty(args, "route") && isRoute(args.route) ? Option.some(args.route) : Option.none()
  }

  s.loaded("initial", yield* initialOf(search.wf, search.mode === "audit"))

  const pump = Effect.fn("WebMcpTest.pump")(function* pump() {
    for (let guard = 0; guard < 80; guard += 1) {
      const running = s.pending.find(
        (entry) =>
          entry.status === "running" && workCommands.some((command) => Command.nameOf(command) === entry.command.name)
      )

      const definition = workCommands.find((command) => Command.nameOf(command) === running?.command.name)

      if (definition !== undefined) {
        yield* settle(s, definition)
        continue
      }

      const pushed = pushedRoute()

      if (Option.isSome(pushed)) {
        s.resolve(Router.Push, "navigated")
        s.send(AppMessage.ChangedRoute({ route: pushed.value }))
        continue
      }

      const key = queryKey(s.model.route)

      if (key === loadedKey.current) {
        return
      }

      const next = searchOfRoute(s.model.route)

      loadedKey.current = key
      s.loaded(
        "initial",
        yield* initialOf(next.wf, next.mode === "audit", Option.fromNullishOr(saveTokenOf(s.model.route)))
      )
    }
  })

  yield* pump()

  const views = yield* SubscriptionRef.make(webMcpStateAt(s.model, s.queries.initial))
  const services = yield* Effect.context<Layer.Success<typeof TestServices>>()

  const deliver = (message: AppMessage) =>
    Effect.gen(function* deliverMessage() {
      s.send(message)
      yield* pump()
      yield* SubscriptionRef.set(views, webMcpStateAt(s.model, s.queries.initial))
    }).pipe(Effect.provide(services))

  const realm: WebMcpRealm = { document: {} }

  yield* serveForkflowWebMcp(yield* SubscriptionRef.get(views), SubscriptionRef.changes(views), deliver, realm)

  const inspector = webMcpInspector(realm)

  assert.isDefined(inspector)

  const call = (name: string, input: WebMcpToolInput = {}) => Effect.promise(() => inspector.callTool(name, input))

  const decoded =
    <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) =>
    (name: string, input: WebMcpToolInput = {}) =>
      Effect.gen(function* callDecoded() {
        const result = yield* call(name, input)

        assert.isUndefined(result.isError, JSON.stringify(result.content))

        return yield* Schema.decodeUnknownEffect(schema)(result.structuredContent)
      })

  const refused = (name: string, input: WebMcpToolInput) =>
    Effect.gen(function* callRefused() {
      const result = yield* call(name, input)

      assert.isTrue(result.isError)

      return result.content.map((content) => content.text).join("")
    })

  return { s, inspector, act: decoded(Reply), decoded, refused }
})

layer(TestServices, { timeout: "180 seconds", excludeTestServices: true })("ForkFlow WebMCP tools", (it) => {
  describe("registration", () => {
    it.effect("registers six forkflow tools with only the state reader marked read-only", () =>
      Effect.scoped(
        Effect.gen(function* registration() {
          const { inspector } = yield* openDesk("/")
          const tools = inspector.listTools()

          assert.deepStrictEqual(
            tools.map((tool) => tool.name),
            [
              "forkflow_get_state",
              "forkflow_select_workflow",
              "forkflow_set_mode",
              "forkflow_submit_decision",
              "forkflow_freeze_url",
              "forkflow_toggle_explain",
            ]
          )
          assert.deepStrictEqual(
            tools.filter((tool) => tool.annotations?.readOnlyHint === true).map((tool) => tool.name),
            ["forkflow_get_state"]
          )
        })
      )
    )
  })

  describe("the Ledger Run", () => {
    it.effect("reads the paused frame, its decisions, locals and teaching notes", () =>
      Effect.scoped(
        Effect.gen(function* read() {
          const { decoded } = yield* openDesk("/")
          const first = yield* decoded(StateReply)("forkflow_get_state", { includeSource: true })

          assert.strictEqual(first.state.workflow.id, "tax-return")
          assert.strictEqual(first.state.mode, "run")
          assert.isTrue(first.state.live)
          assert.strictEqual(first.state.run?.status, "paused")
          assert.strictEqual(first.state.run?.askId, "filing-status")
          assert.include(first.state.run?.code ?? "", "flow.ask(")
          assert.include(first.state.run?.decisions.map((decision) => decision.value) ?? [], "joint")
          assert.strictEqual(first.state.run?.intakeRuns, 1)
          assert.strictEqual(first.teaching.concept.topic, "decision-prompt")
          assert.include(first.source ?? "", "taxReturn")
          assert.lengthOf(first.workflows, 3)
        })
      )
    )

    it.effect("answers the pause, refuses a bad choice, and rewinds without replay", () =>
      Effect.scoped(
        Effect.gen(function* answer() {
          const { act, refused } = yield* openDesk("/")
          const refusal = yield* refused("forkflow_submit_decision", { choice: "bogus" })

          assert.include(refusal, "joint")

          const joint = yield* act("forkflow_submit_decision", { choice: "joint" })

          assert.isTrue(joint.settled)
          assert.notStrictEqual(joint.state.run?.askId, "filing-status")
          assert.lengthOf(joint.state.run?.trail ?? [], 2)
          assert.strictEqual(joint.state.run?.trail[1]?.choice, "joint")
          assert.strictEqual(joint.state.run?.intakeRuns, 1)

          const back = yield* act("forkflow_submit_decision", { action: "rewind", nodeId: 0 })

          assert.isTrue(back.settled)
          assert.strictEqual(back.state.run?.nodeId, 0)
          assert.strictEqual(back.state.run?.askId, "filing-status")
          assert.lengthOf(back.state.run?.trail ?? [], 2)
          assert.isTrue(back.state.run?.decisions.find((decision) => decision.value === "joint")?.explored)

          const invalid = yield* refused("forkflow_set_mode", { mode: "sideways" })

          assert.isNotEmpty(invalid)
        })
      )
    )
  })

  describe("Fork & Compare and freezing", () => {
    it.effect("forks, diverges both scenarios, freezes scenario A to a link, and restores it", () =>
      Effect.scoped(
        Effect.gen(function* compare() {
          const { act, decoded } = yield* openDesk("/")
          const forked = yield* act("forkflow_set_mode", { mode: "compare" })

          assert.isTrue(forked.settled)
          assert.strictEqual(forked.state.mode, "compare")
          assert.strictEqual(forked.state.compare?.a?.nodeId, forked.state.compare?.b?.nodeId)

          const split = yield* act("forkflow_submit_decision", { action: "diverge" })

          assert.isTrue(split.settled)
          assert.notStrictEqual(split.state.compare?.a?.nodeId, split.state.compare?.b?.nodeId)
          assert.strictEqual(split.state.compare?.a?.intakeRuns, 1)
          assert.strictEqual(split.state.compare?.b?.intakeRuns, 1)

          const frozen = yield* decoded(FreezeReply)("forkflow_freeze_url", { lane: "a" })

          assert.isTrue(frozen.settled)
          assert.strictEqual(frozen.link.nodeId, split.state.compare?.a?.nodeId)
          assert.include(frozen.link.hashLink, "#save=")
          assert.include(frozen.link.previewLink, "save=")
          assert.isAbove(frozen.link.bytes, 0)
          assert.isTrue(frozen.state.freeze.dialogOpen)

          const closed = yield* act("forkflow_freeze_url", { action: "close" })

          assert.isFalse(closed.state.freeze.dialogOpen)

          const restored = yield* act("forkflow_freeze_url", { action: "restore", link: frozen.link.hashLink })

          assert.isTrue(restored.settled)
          assert.notStrictEqual(restored.state.sessionId, closed.state.sessionId)
          assert.isTrue(restored.state.restored)
          assert.strictEqual(restored.state.mode, "run")
          assert.strictEqual(restored.state.run?.askId, split.state.compare?.a?.askId)
          assert.strictEqual(restored.state.run?.intakeRuns, 1)

          const source = yield* act("forkflow_freeze_url", { action: "source", fullSource: true })

          assert.isTrue(source.state.freeze.fullSource)
        })
      )
    )
  })

  describe("Verify Rules", () => {
    it.effect("verifies every rule, opens a verified path in the Run, and compares best against worst", () =>
      Effect.scoped(
        Effect.gen(function* audit() {
          const { act } = yield* openDesk("/?wf=spend-approval")
          const verified = yield* act("forkflow_set_mode", { mode: "audit" })

          assert.isTrue(verified.settled)
          assert.strictEqual(verified.state.mode, "audit")
          assert.strictEqual(verified.state.audit?.verdict, "all-rules-proved")
          assert.isNotEmpty(verified.state.audit?.rules ?? [])
          assert.isTrue(verified.state.audit?.rules.every((rule) => rule.verdict === "proved"))
          assert.isAbove(verified.state.audit?.reachablePaths ?? 0, 1)
          assert.strictEqual(verified.state.audit?.intakeRuns, 1)

          const path = verified.state.audit?.paths[0]

          assert.isDefined(path)

          const opened = yield* act("forkflow_set_mode", { mode: "run", auditPath: 0 })

          assert.isTrue(opened.settled)
          assert.strictEqual(opened.state.mode, "run")
          assert.strictEqual(opened.state.run?.status, "finished")
          assert.strictEqual(opened.state.run?.outcome, path?.outcome)

          const extremes = yield* act("forkflow_set_mode", { mode: "compare", bestVsWorst: true })

          assert.isTrue(extremes.settled)
          assert.strictEqual(extremes.state.mode, "compare")
          assert.strictEqual(extremes.state.compare?.a?.status, "finished")
          assert.strictEqual(extremes.state.compare?.b?.status, "finished")
        })
      )
    )
  })

  describe("workflows and explanations", () => {
    it.effect("switches and restarts workflows, and drives the explain guide and inline topics", () =>
      Effect.scoped(
        Effect.gen(function* teach() {
          const { act, decoded } = yield* openDesk("/")
          const guide = yield* decoded(GuideReply)("forkflow_toggle_explain", {})

          assert.isTrue(guide.settled)
          assert.isTrue(guide.guideOn)
          assert.include(
            guide.guide.map((entry) => entry.topic),
            "decision-prompt"
          )

          const off = yield* decoded(GuideReply)("forkflow_toggle_explain", { open: false })

          assert.isFalse(off.guideOn)

          const topic = yield* decoded(TopicReply)("forkflow_toggle_explain", { topic: "reachable-paths" })

          assert.isTrue(topic.settled)
          assert.strictEqual(topic.mode, "audit")
          assert.strictEqual(topic.explain.topic, "reachable-paths")
          assert.isNotEmpty(topic.content.tryThis)

          const closed = yield* decoded(TopicReply)("forkflow_toggle_explain", {
            topic: "reachable-paths",
            open: false,
          })

          assert.isNull(closed.explain.topic)

          const spend = yield* act("forkflow_select_workflow", { workflowId: "spend-approval" })

          assert.isTrue(spend.settled)
          assert.strictEqual(spend.state.workflow.id, "spend-approval")
          assert.strictEqual(spend.state.mode, "audit")
          assert.isNotNull(spend.state.audit)

          const again = yield* act("forkflow_select_workflow", { workflowId: "spend-approval" })

          assert.isTrue(again.settled)
          assert.notStrictEqual(again.state.sessionId, spend.state.sessionId)

          const restart = yield* act("forkflow_submit_decision", { action: "restart" })

          assert.isTrue(restart.settled)
          assert.notStrictEqual(restart.state.sessionId, again.state.sessionId)
        })
      )
    )
  })
})
