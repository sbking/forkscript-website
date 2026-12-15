import { Command, Router } from "@effect/ui"
import type { Component } from "@effect/ui"
import { Dialog, Tabs, ToggleGroup } from "@effect/ui-kit"
import { HtmlPlay } from "@effect/ui/html/testing"
import { Locator, Story } from "@effect/ui/testing"
import { assert, describe, it as test, layer } from "@effect/vitest"
import { Effect, Option, Predicate } from "effect"

import { restoreFailed, restoreKept, restoreNoticeOf } from "#components/desk"
import { SealDialog } from "#components/seal-dialog"
import { askLine } from "#components/workflow-source"
import { askAt, choiceAt, extremesOf } from "#domain/catalog"
import { SessionIdSchema } from "#domain/flow"
import type { SessionId, WorkflowId } from "#domain/flow"
import { sealInfo } from "#domain/seal-token"
import { pathTo } from "#domain/timeline"

import {
  AuditSession,
  ClearSaveLink,
  CloseSession,
  OpenSession,
  ReadSaveLink,
  SealNode,
  StepChoice,
  WakeSave,
  WalkPaths,
} from "../src/app-commands.ts"
import { AppMessage } from "../src/app-message.ts"
import { workspaceCueOf } from "../src/app-webmcp.ts"
import { App, AppNoDeps } from "../src/app.ts"
import { AppRoute, searchOfRoute, sessionKeyOf } from "../src/routes.ts"
import { FlowVm } from "../src/services/flow-vm.ts"
import {
  required,
  appAt,
  frameOf,
  initialOf,
  nodeId,
  restoredModel,
  pushedRoute,
  summaryOf,
  routeAt,
  settle,
  TestServices,
} from "./fixtures.ts"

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

const start = (url: string) =>
  Effect.gen(function* runStart() {
    const route = routeAt(url)
    const search = searchOfRoute(route)
    const s = yield* Story.make(AppNoDeps, { route })
    const initial = yield* initialOf(search.wf, search.mode === "audit")
    s.loaded("initial", initial).expectExact(
      OpenSession.make({ workflowId: search.wf, token: null, request: 0 }),
      ReadSaveLink.make()
    )
    yield* settle(s, OpenSession)
    yield* settle(s, ReadSaveLink)
    const { session } = s.model
    assert.isNotNull(session)

    if (search.mode === "audit") {
      s.expectNone()
      assert.deepStrictEqual(s.model.liveAudit?.report, initial.audit)
      assert.strictEqual(s.model.liveAudit?.sessionId, session.sessionId)
    }

    return { s, initial, sessionId: session.sessionId }
  })

type AppStory = Effect.Success<ReturnType<typeof start>>["s"]

const drain = (s: AppStory) =>
  Effect.gen(function* runDrain() {
    for (let guard = 0; guard < 40; guard += 1) {
      const running = s.pending.find(
        (entry) =>
          entry.status === "running" && workCommands.some((command) => Command.nameOf(command) === entry.command.name)
      )

      if (running === undefined) {
        return
      }

      const definition = required(workCommands.find((command) => Command.nameOf(command) === running.command.name))
      yield* settle(s, definition)
    }
  })

const workflowOf = (s: AppStory) => s.model.session?.workflowId

const sealOf = (s: AppStory) => s.model.seal

const sealingOf = (s: AppStory) => s.model.sealing

const runNode = (s: AppStory) => required(required(s.model.session).nodes.find((node) => node.id === s.model.runId))

const laneNode = (s: AppStory, lane: "a" | "b") =>
  required(required(s.model.session).nodes.find((node) => node.id === required(s.model.split)[lane]))

const tokenAt = (sessionId: SessionId) =>
  Effect.gen(function* runTokenAt() {
    const vm = yield* FlowVm

    return yield* Effect.orDie(vm.seal(sessionId, nodeId(0)))
  })

const wokeClean = (s: AppStory, sessionId: SessionId) => {
  assert.isTrue(required(s.model.session).woken)
  assert.notStrictEqual(required(s.model.session).sessionId, sessionId)
  assert.isNull(s.model.sealing)
  assert.isNull(s.model.seal)
  assert.isNull(s.model.waking)
  assert.isFalse(s.model.sealOpen)
}

layer(TestServices, { timeout: "180 seconds", excludeTestServices: true })("App story", (it) => {
  describe("Ledger Run", () => {
    it.effect("opens the URL's workflow paused at its first flow.ask, with intake run once", () =>
      Effect.gen(function* scenario() {
        const { s } = yield* start("/")
        assert.strictEqual(s.model.workflowId, "tax-return")
        assert.strictEqual(s.model.opening, null)
        const frame = frameOf(runNode(s))
        assert.strictEqual(frame.askId, "filing-status")
        assert.strictEqual(frame.intakeRuns, 1)
        s.expectNone()
      })
    )

    it.effect("a choice resumes the VM; a crumb rewinds without replay; the same choice again is a jump", () =>
      Effect.gen(function* scenario() {
        const { s, sessionId } = yield* start("/")
        s.send(AppMessage.PickedChoice({ lane: "run", choice: "joint" })).expectExact(
          StepChoice.make({ sessionId, from: nodeId(0), choice: "joint", lane: "run" })
        )
        assert.strictEqual(s.model.stepping, 1)
        yield* settle(s, StepChoice)
        assert.strictEqual(frameOf(runNode(s)).askId, "deduction")
        s.send(AppMessage.PickedCrumb({ lane: "run", id: nodeId(0) })).expectNone()
        assert.strictEqual(s.model.runId, 0)
        assert.strictEqual(s.model.trailEnd, 1, "the trail past a rewind stays clickable")
        s.send(AppMessage.PickedChoice({ lane: "run", choice: "joint" })).expectNone()
        assert.strictEqual(s.model.runId, 1)
        s.send(AppMessage.PickedChoice({ lane: "run", choice: "nonsense" })).expectNone()
      })
    )

    it.effect("a stale step result for a closed session changes nothing", () =>
      Effect.gen(function* scenario() {
        const { s } = yield* start("/")
        const before = s.model
        s.send(
          AppMessage.SucceededStepChoice({ sessionId: SessionIdSchema.make("flow-old"), lane: "run", node: runNode(s) })
        )
        assert.deepStrictEqual(s.model, before)
      })
    )
  })

  describe("What-If Split", () => {
    it.effect("forks at the paused decision, auto-diverges A and B from one continuation, and steps each alone", () =>
      Effect.gen(function* scenario() {
        const { s, sessionId } = yield* start("/")
        s.send(AppMessage.ClickedForkWhatIf()).expectExact(Router.Push)
        assert.deepStrictEqual(s.model.split, { forkId: 0, a: 0, b: 0 })
        s.resolve(Router.Push, "navigated")
        s.send(AppMessage.ChangedRoute({ route: routeAt("/?mode=split") })).expectNone()
        assert.strictEqual(s.model.mode, "split")
        assert.strictEqual(s.model.session?.sessionId, sessionId, "a new mode keeps the session")
        s.send(AppMessage.ClickedAutoDiverge()).expectExact(
          StepChoice.make({ sessionId, from: nodeId(0), choice: "joint", lane: "a" }),
          StepChoice.make({ sessionId, from: nodeId(0), choice: "separate", lane: "b" })
        )
        yield* drain(s)
        assert.strictEqual(laneNode(s, "a").choice, "joint")
        assert.strictEqual(laneNode(s, "b").choice, "separate")

        assert.strictEqual(frameOf(laneNode(s, "a")).intakeRuns, 1)
        assert.strictEqual(frameOf(laneNode(s, "b")).intakeRuns, 1)
        s.send(AppMessage.PickedChoice({ lane: "b", choice: "itemized" })).expectExact(
          StepChoice.make({ sessionId, from: required(s.model.split).b, choice: "itemized", lane: "b" })
        )
        yield* settle(s, StepChoice)
        assert.strictEqual(frameOf(laneNode(s, "b")).askId, "shelter")
        assert.strictEqual(frameOf(laneNode(s, "a")).askId, "deduction", "A didn't move")

        assert.notDeepEqual(frameOf(laneNode(s, "a")).ledger, frameOf(laneNode(s, "b")).ledger)

        s.send(AppMessage.ChangedRoute({ route: routeAt("/") })).expectNone()
        assert.strictEqual(s.model.mode, "run")
        assert.strictEqual(s.model.runId, required(s.model.split).forkId)
        assert.strictEqual(
          workspaceCueOf(s.model, s.model.session ?? undefined),
          `Pick a choice to resume line ${askLine("tax-return", "filing-status")} · Fork & Compare to reopen your split · Verify Rules to prove every path`
        )
      })
    )

    it.effect("Compare Best vs. Worst walks the audit's extremes into the two scenarios", () =>
      Effect.gen(function* scenario() {
        const { initial, s, sessionId } = yield* start("/?wf=dunning-recovery&mode=audit")
        const extremes = required(extremesOf("dunning-recovery", required(initial.audit)))
        s.send(AppMessage.ClickedCompareExtremes()).expectExact(
          WalkPaths.make({
            sessionId,
            from: nodeId(0),
            paths: [
              extremes.best.choices.map((step) => step.choice),
              extremes.worst.choices.map((step) => step.choice),
            ],
            target: "compare",
          })
        )
        yield* settle(s, WalkPaths)
        s.expectExact(Router.Push).resolve(Router.Push, "navigated")
        assert.isFalse(s.model.walking)
        const a = laneNode(s, "a")
        const b = laneNode(s, "b")
        assert.strictEqual(summaryOf(a).outcome, "recovered")
        assert.strictEqual(summaryOf(b).outcome, "churned")
        const { forkId } = required(s.model.split)
        assert.isTrue(pathTo(required(s.model.session), a.id).some((node) => node.id === forkId))
        assert.isTrue(pathTo(required(s.model.session), b.id).some((node) => node.id === forkId))

        s.send(AppMessage.ChangedRoute({ route: routeAt("/?wf=dunning-recovery&mode=split") }))
        assert.strictEqual(s.model.mode, "split")
        assert.isNotNull(s.model.split)
        const cue = workspaceCueOf(s.model, s.model.session ?? undefined)
        assert.strictEqual(
          cue,
          "Both branches finished · Rewind either trail to the fork · Verify Rules to prove every path"
        )
        assert.notInclude(cue ?? "", "Freeze either side")

        s.send(AppMessage.PickedCrumb({ lane: "b", id: forkId }))
        assert.strictEqual(
          workspaceCueOf(s.model, s.model.session ?? undefined),
          "Step the paused branch · Freeze it to a URL · Rewind to the fork to try another path"
        )
        yield* drain(s)
      })
    )
  })

  describe("Seal and wake", () => {
    it.effect("seals the paused decision into FRKSEAL1, and waking the link opens a fresh session at that frame", () =>
      Effect.gen(function* scenario() {
        const { s, sessionId } = yield* start("/?wf=spend-approval")
        s.send(AppMessage.RequestedSeal({ lane: "run" })).expectExact(
          SealNode.make({
            sessionId,
            request: 1,
            nodeId: nodeId(0),
            workflowId: "spend-approval",
            askId: "scope",
            step: 1,
            line: askLine("spend-approval", "scope"),
            origin: "Run",
          })
        )
        assert.isTrue(s.model.sealOpen)
        assert.strictEqual(s.model.sealing, 1)
        yield* settle(s, SealNode)
        const seal = required(s.model.seal)
        assert.strictEqual(sealInfo(seal.token).magic, "FRKSEAL1")
        assert.isNull(s.model.sealing)

        assert.match(seal.token, /^RlJLU0VBTD/u)
        assert.match(seal.hashLink, /^http:\/\/localhost\/forkflow\/#save=[A-Za-z0-9_-]+&wf=spend-approval$/u)
        assert.match(seal.previewLink, /^http:\/\/localhost\/forkflow\/\?wf=spend-approval&save=/u)
        s.send(AppMessage.RequestedWakeSealDialog({ text: seal.hashLink })).expectExact(
          WakeSave.make({ text: seal.hashLink, request: 2 })
        )
        yield* settle(s, WakeSave)
        s.expectHas(CloseSession.make({ sessionId }))
        s.expectHas(Router.Push)
        yield* settle(s, CloseSession)
        s.resolve(Router.Push, "navigated")
        assert.isTrue(required(s.model.session).woken)
        assert.notStrictEqual(required(s.model.session).sessionId, sessionId)
        assert.isFalse(s.model.sealOpen)
        assert.strictEqual(s.model.wakes, 1)
        assert.strictEqual(frameOf(runNode(s)).askId, "scope")
        assert.strictEqual(frameOf(runNode(s)).intakeRuns, 1, "waking resumes, it doesn't re-run intake")
        assert.strictEqual(s.model.notice, "Restored saved state at Step 1 · intake was not replayed")

        s.send(AppMessage.ChangedRoute({ route: routeAt("/?wf=spend-approval") })).expectNone()
        assert.isTrue(required(s.model.session).woken)
      })
    )

    it.effect("a malformed #save= link is refused out loud and cleared; the fresh session stays open", () =>
      Effect.gen(function* scenario() {
        const { s, sessionId } = yield* start("/")
        s.send(AppMessage.CompletedReadSaveLink({ hash: "#save=garbage&wf=tax-return" })).expectExact(
          ClearSaveLink.make()
        )
        assert.strictEqual(s.model.brokenSave, "fresh")
        assert.strictEqual(restoreNoticeOf(s.model), restoreFailed)
        assert.isNull(s.model.waking, "nothing malformed ever reaches the VM")
        assert.strictEqual(s.model.session?.sessionId, sessionId)
        yield* settle(s, ClearSaveLink)

        s.send(AppMessage.ChangedSaveHash({ hash: "#workflow-source" })).expectNone()

        s.send(AppMessage.ChangedSaveHash({ hash: "#save=still-garbage" })).expectExact(ClearSaveLink.make())
        yield* settle(s, ClearSaveLink)
        assert.strictEqual(s.model.brokenSave, "kept")

        s.send(AppMessage.ChangedRoute({ route: routeAt("/?wf=spend-approval") }))
        assert.isNull(s.model.brokenSave)
        assert.isUndefined(restoreNoticeOf(s.model))
        yield* drain(s)
      })
    )

    it.effect("a malformed #save= pasted at Step 2 keeps that step, and the alert says the workflow was kept", () =>
      Effect.gen(function* scenario() {
        const { s, sessionId } = yield* start("/")
        s.send(AppMessage.PickedChoice({ lane: "run", choice: "joint" }))
        yield* settle(s, StepChoice)
        const step2 = s.model.runId
        assert.strictEqual(frameOf(runNode(s)).askId, "deduction")
        assert.strictEqual(frameOf(runNode(s)).step, 2)
        s.send(AppMessage.ChangedSaveHash({ hash: "#save=garbage" })).expectExact(ClearSaveLink.make())
        yield* settle(s, ClearSaveLink)

        assert.strictEqual(s.model.session?.sessionId, sessionId)
        assert.strictEqual(s.model.runId, step2)
        assert.strictEqual(s.model.trailEnd, step2)
        assert.strictEqual(frameOf(runNode(s)).askId, "deduction")
        assert.isNull(s.model.waking)
        assert.strictEqual(s.model.brokenSave, "kept")
        assert.strictEqual(
          restoreNoticeOf(s.model),
          "That saved link couldn't be restored — keeping your current workflow."
        )
        assert.strictEqual(restoreKept, "That saved link couldn't be restored — keeping your current workflow.")
      })
    )

    it.effect("in Compare, Freeze URL freezes the scenario the A/B toggle shows", () =>
      Effect.gen(function* scenario() {
        const { s, sessionId } = yield* start("/")
        s.send(AppMessage.ClickedForkWhatIf()).expectExact(Router.Push)
        s.resolve(Router.Push, "navigated")
        s.send(AppMessage.ChangedRoute({ route: routeAt("/?mode=split") }))
        s.send(AppMessage.ClickedAutoDiverge())
        yield* drain(s)
        s.send(AppMessage.ToggledScenarioGroup({ value: ["b"] }))
        assert.strictEqual(s.model.scenario, "b")
        const b = laneNode(s, "b")
        s.send(AppMessage.RequestedSeal({ lane: s.model.scenario })).expectExact(
          SealNode.make({
            sessionId,
            request: 1,
            nodeId: b.id,
            workflowId: "tax-return",
            askId: "deduction",
            step: 2,
            line: askLine("tax-return", "deduction"),
            origin: "Scenario B",
          })
        )
        yield* settle(s, SealNode)
        assert.strictEqual(s.model.seal?.origin, "Scenario B")
      })
    )

    it.effect("a pasted non-token fails to wake with the Schema's reason, and the dialog stays open", () =>
      Effect.gen(function* scenario() {
        const { s } = yield* start("/")
        s.send(AppMessage.ClickedWakeSave())
          .expectNone()
          .send(AppMessage.RequestedWakeSealDialog({ text: "#save=not-a-real-token" }))
          .expectExact(WakeSave.make({ text: "#save=not-a-real-token", request: 1 }))
        yield* settle(s, WakeSave)
        assert.isNull(s.model.waking)
        assert.isNull(s.model.notice, "the dialog shows the reason; the page doesn't")
        assert.isTrue(s.model.sealOpen)
        assert.match(s.model.dialogNotice?.text ?? "", /^Couldn't restore: /u)
        assert.strictEqual(s.model.dialogNotice?.tone, "error")
      })
    )
  })

  describe("stale wakes and seals across navigation", () => {
    it.effect("a wake held across a workflow switch closes its session on arrival and never navigates back", () =>
      Effect.gen(function* scenario() {
        const { s, sessionId } = yield* start("/")
        const text = `#save=${yield* tokenAt(sessionId)}&wf=tax-return`
        s.send(AppMessage.ClickedWakeSave())
          .expectNone()
          .send(AppMessage.RequestedWakeSealDialog({ text }))
          .expectExact(WakeSave.make({ text, request: 1 }))
        assert.strictEqual(s.model.waking, 1)

        s.send(AppMessage.ChangedRoute({ route: routeAt("/?wf=dunning-recovery") }))
          .expectHas(CloseSession.make({ sessionId }))
          .expectHas(OpenSession.make({ workflowId: "dunning-recovery", token: null, request: 3 }))
        assert.isNull(s.model.waking)
        assert.isFalse(s.model.sealOpen)
        yield* settle(s, CloseSession)
        yield* settle(s, OpenSession)
        const dunning = required(s.model.session).sessionId
        assert.strictEqual(workflowOf(s), "dunning-recovery")

        yield* settle(s, WakeSave)
        s.expectHas(CloseSession)
        assert.isFalse(s.pending.some((entry) => entry.command.name === Command.nameOf(Router.Push)))
        assert.strictEqual(required(s.model.session).sessionId, dunning)
        assert.isFalse(required(s.model.session).woken)
        assert.strictEqual(s.model.workflowId, "dunning-recovery")
        assert.strictEqual(s.model.wakes, 0)
        assert.isNull(s.model.waking)
        assert.isFalse(s.model.sealOpen)
        yield* drain(s)
        assert.strictEqual(required(s.model.session).sessionId, dunning)
      })
    )

    it.effect("a wake held across a 404 closes its session on arrival and leaves the 404 alone", () =>
      Effect.gen(function* scenario() {
        const { s, sessionId } = yield* start("/")
        const token = yield* tokenAt(sessionId)
        s.send(AppMessage.RequestedWakeSealDialog({ text: token })).expectExact(
          WakeSave.make({ text: token, request: 1 })
        )
        s.send(AppMessage.ChangedRoute({ route: routeAt("/nowhere") })).expectHas(CloseSession.make({ sessionId }))
        assert.isNull(s.model.waking)
        yield* settle(s, CloseSession)
        yield* settle(s, WakeSave)
        s.expectHas(CloseSession)
        assert.isFalse(s.pending.some((entry) => entry.command.name === Command.nameOf(Router.Push)))
        assert.strictEqual(s.model.route._tag, "NotFound")
        assert.isNull(s.model.session)
        assert.strictEqual(s.model.wakes, 0)
        yield* drain(s)
      })
    )

    it.effect("a seal held across a workflow switch never leaves the new workflow sealing", () =>
      Effect.gen(function* scenario() {
        const { s, sessionId } = yield* start("/?wf=spend-approval")
        s.send(AppMessage.RequestedSeal({ lane: "run" })).expectHas(SealNode)
        assert.strictEqual(s.model.sealing, 1)
        s.send(AppMessage.ChangedRoute({ route: routeAt("/") }))
          .expectHas(CloseSession.make({ sessionId }))
          .expectHas(OpenSession.make({ workflowId: "tax-return", token: null, request: 3 }))
        assert.isNull(s.model.sealing)
        assert.isFalse(s.model.sealOpen)

        yield* settle(s, SealNode)
        assert.isNull(s.model.sealing)
        assert.isNull(s.model.seal)
        assert.isFalse(s.model.sealOpen)
        yield* settle(s, CloseSession)
        yield* settle(s, OpenSession)

        s.send(AppMessage.RequestedSeal({ lane: "run" })).expectHas(SealNode)
        const request = s.model.sealing
        assert.isNotNull(request)
        s.send(AppMessage.FailedSealNode({ sessionId, request: 1, message: "late" }))
        assert.strictEqual(s.model.sealing, request)
        assert.isNull(s.model.dialogNotice)
        yield* settle(s, SealNode)
        assert.isNull(sealingOf(s))
        assert.strictEqual(sealOf(s)?.workflowId, "tax-return")
      })
    )

    it.effect("a seal held across a 404 lands stale and leaves nothing sealing", () =>
      Effect.gen(function* scenario() {
        const { s, sessionId } = yield* start("/?wf=dunning-recovery")
        s.send(AppMessage.RequestedSeal({ lane: "run" })).expectHas(SealNode)
        s.send(AppMessage.ChangedRoute({ route: routeAt("/nowhere") })).expectHas(CloseSession.make({ sessionId }))
        assert.isNull(s.model.sealing)
        assert.isFalse(s.model.sealOpen)
        yield* settle(s, SealNode)
        assert.isNull(s.model.sealing)
        assert.isNull(s.model.seal)
        yield* settle(s, CloseSession)
        s.send(AppMessage.FailedSealNode({ sessionId, request: 1, message: "late" })).expectNone()
        assert.isNull(s.model.dialogNotice)
      })
    )

    it.effect(
      "a wake held across a mode change in the same workflow lands stale and never pulls the page back to Run",
      () =>
        Effect.gen(function* scenario() {
          const { s, sessionId } = yield* start("/")
          const text = `#save=${yield* tokenAt(sessionId)}&wf=tax-return`
          s.send(AppMessage.ClickedWakeSave())
            .expectNone()
            .send(AppMessage.RequestedWakeSealDialog({ text }))
            .expectExact(WakeSave.make({ text, request: 1 }))

          s.send(AppMessage.ChangedRoute({ route: routeAt("/?mode=split") }))
          assert.strictEqual(s.model.mode, "split")
          assert.isNull(s.model.waking)
          assert.strictEqual(s.model.requestSeq, 2)
          assert.strictEqual(required(s.model.session).sessionId, sessionId)

          yield* settle(s, WakeSave)
          s.expectHas(CloseSession)
          assert.isFalse(s.pending.some((entry) => entry.command.name === Command.nameOf(Router.Push)))
          assert.strictEqual(s.model.mode, "split")
          assert.isNotNull(s.model.split)
          assert.strictEqual(required(s.model.session).sessionId, sessionId)
          assert.isFalse(required(s.model.session).woken)
          assert.strictEqual(s.model.wakes, 0)
          yield* drain(s)
          assert.strictEqual(required(s.model.session).sessionId, sessionId)
        })
    )

    const sealThenWake = Effect.gen(function* runSealThenWake() {
      const { s, sessionId } = yield* start("/?wf=spend-approval")
      const text = `#save=${yield* tokenAt(sessionId)}&wf=spend-approval`
      s.send(AppMessage.RequestedSeal({ lane: "run" })).expectHas(SealNode)
      s.send(AppMessage.RequestedWakeSealDialog({ text })).expectHas(WakeSave.make({ text, request: 2 }))
      assert.strictEqual(s.model.sealing, 1)
      assert.strictEqual(s.model.waking, 2)

      return { s, sessionId }
    })

    it.effect("a wake that replaces the session before an older seal lands leaves nothing sealing", () =>
      Effect.gen(function* scenario() {
        const { s, sessionId } = yield* sealThenWake
        yield* settle(s, WakeSave)
        s.expectHas(CloseSession.make({ sessionId }))
        s.resolve(Router.Push, "navigated")
        wokeClean(s, sessionId)

        yield* settle(s, SealNode)
        wokeClean(s, sessionId)
        yield* drain(s)
        wokeClean(s, sessionId)
      })
    )

    it.effect("a seal that lands before a wake replaces the session leaves no card behind on the woken one", () =>
      Effect.gen(function* scenario() {
        const { s, sessionId } = yield* sealThenWake
        yield* settle(s, SealNode)
        assert.strictEqual(sealInfo(required(sealOf(s)).token).magic, "FRKSEAL1")
        assert.isNull(sealingOf(s))
        yield* settle(s, WakeSave)
        s.expectHas(CloseSession.make({ sessionId }))
        s.resolve(Router.Push, "navigated")
        wokeClean(s, sessionId)
        yield* drain(s)
        wokeClean(s, sessionId)
      })
    )
  })

  describe("Start fresh", () => {
    it.effect("after a restored Step 2 fails its audit, Start fresh audits a brand-new session from Step 1", () =>
      Effect.gen(function* scenario() {
        const { s, sessionId: first } = yield* start("/")
        const fromStep1 = yield* initialOf("tax-return", true)
        s.send(AppMessage.PickedChoice({ lane: "run", choice: "joint" }))
        yield* settle(s, StepChoice)
        assert.strictEqual(frameOf(runNode(s)).step, 2)
        const vm = yield* FlowVm
        const token = yield* Effect.orDie(vm.seal(first, s.model.runId))

        const hash = `#save=${token}&wf=tax-return`
        s.send(AppMessage.ChangedSaveHash({ hash })).expectHas(WakeSave).expectHas(ClearSaveLink)
        yield* settle(s, ClearSaveLink)
        yield* settle(s, WakeSave)
        s.expectHas(CloseSession.make({ sessionId: first })).expectHas(Router.Push)
        yield* settle(s, CloseSession)
        s.resolve(Router.Push, "navigated")
        s.send(AppMessage.ChangedRoute({ route: routeAt("/") })).expectNone()
        const restored = required(s.model.session).sessionId
        assert.notStrictEqual(restored, first)
        assert.isTrue(required(s.model.session).woken)
        assert.isTrue(s.model.pastedRoot)
        assert.strictEqual(frameOf(runNode(s)).step, 2)

        s.send(AppMessage.ToggledModeGroup({ value: ["audit"] })).expectExact(Router.Push)
        assert.deepStrictEqual(pushedRoute(s), routeAt("/?mode=audit"))
        s.resolve(Router.Push, "navigated")
        s.send(AppMessage.ChangedRoute({ route: routeAt("/?mode=audit") })).expectExact(
          AuditSession.make({ sessionId: restored })
        )
        s.resolve(
          AuditSession,
          AppMessage.FailedAuditSession({ sessionId: restored, message: "the audit ran out of time" })
        )
        assert.strictEqual(s.model.notice, "Couldn't verify this workflow: the audit ran out of time")

        assert.strictEqual(sessionKeyOf(s.model.route), s.model.sessionKey)
        assert.strictEqual(required(s.model.session).sessionId, restored)

        const request = s.model.requestSeq + 2
        s.send(AppMessage.ClickedStartFresh()).expectExact(
          CloseSession.make({ sessionId: restored }),
          OpenSession.make({ workflowId: "tax-return", token: null, request }),
          Router.Push
        )
        assert.deepStrictEqual(pushedRoute(s), routeAt("/?mode=audit"))
        const { session: whileOpening } = s.model
        assert.isNull(whileOpening)
        assert.isFalse(s.model.pastedRoot)
        assert.isNull(s.model.notice)
        assert.isNull(s.model.brokenSave)
        assert.strictEqual(s.model.opening, request)
        assert.strictEqual(s.model.sessionKey, "tax-return|")
        s.resolve(Router.Push, "navigated").keepPending(CloseSession).keepPending(OpenSession)

        s.send(AppMessage.ChangedRoute({ route: routeAt("/?mode=audit") })).expectExact(
          CloseSession.make({ sessionId: restored }),
          OpenSession.make({ workflowId: "tax-return", token: null, request })
        )
        assert.strictEqual(s.model.opening, request)
        yield* settle(s, CloseSession)
        yield* settle(s, OpenSession)

        const renewed = required(s.model.session)
        assert.notStrictEqual(renewed.sessionId, restored)
        assert.notStrictEqual(renewed.sessionId, first)
        assert.isFalse(renewed.woken)
        assert.strictEqual(frameOf(required(renewed.nodes[0])).step, 1)
        assert.strictEqual(frameOf(required(renewed.nodes[0])).askId, "filing-status")
        s.expectExact(AuditSession.make({ sessionId: renewed.sessionId }))
        yield* settle(s, AuditSession)
        assert.isFalse(s.model.auditing)
        assert.isNull(s.model.notice)
        assert.strictEqual(s.model.liveAudit?.sessionId, renewed.sessionId)
        assert.strictEqual(required(s.model.liveAudit).report.paths.length, 34)
        assert.strictEqual(required(s.model.liveAudit).report.paths.length, required(fromStep1.audit).paths.length)
        s.expectNone()
      })
    )
  })

  describe("copy that tracks the live frame", () => {
    it.effect("Dunning: a hard decline on the final retry never promises another one", () =>
      Effect.gen(function* scenario() {
        const { s } = yield* start("/?wf=dunning-recovery")
        s.send(AppMessage.PickedChoice({ lane: "run", choice: "retry-only" }))
        yield* settle(s, StepChoice)
        const first = frameOf(runNode(s))
        assert.strictEqual(first.askId, "gateway")
        assert.strictEqual(first.locals.attempt, 1)
        assert.strictEqual(choiceAt(first, "hard-decline").impact, "Outreach, or retry 2")
        assert.include(choiceAt(first, "hard-decline").rationale, "once more")
        s.send(AppMessage.PickedChoice({ lane: "run", choice: "hard-decline" }))
        yield* settle(s, StepChoice)
        const last = frameOf(runNode(s))
        assert.strictEqual(last.askId, "gateway")
        assert.strictEqual(last.locals.attempt, 2)
        const hard = choiceAt(last, "hard-decline")
        assert.strictEqual(
          hard.rationale,
          "Final retry failed as expired or blocked; grace and downgrade plans start outreach, while retry-only ends in churn."
        )
        assert.strictEqual(hard.impact, "Outreach, or churns")
        assert.notInclude(hard.rationale, "once more")
        assert.notInclude(choiceAt(last, "soft-decline").impact, "Retry")
        assert.include(askAt(last).context, "final retry")

        s.send(AppMessage.PickedChoice({ lane: "run", choice: "hard-decline" }))
        yield* settle(s, StepChoice)
        const end = runNode(s)
        assert.strictEqual(summaryOf(end).outcome, "churned")
      })
    )

    it.effect("Spend Approval: after Pilot → Request Scope Revision, the scope question names the $8,500 hold", () =>
      Effect.gen(function* scenario() {
        const { s } = yield* start("/?wf=spend-approval")
        assert.strictEqual(
          askAt(frameOf(runNode(s))).context,
          "Current budget hold is $42,000; pick a scope to resume and update the hold."
        )
        s.send(AppMessage.PickedChoice({ lane: "run", choice: "pilot" }))
        yield* settle(s, StepChoice)
        assert.strictEqual(frameOf(runNode(s)).askId, "manager-review")
        s.send(AppMessage.PickedChoice({ lane: "run", choice: "revise" }))
        yield* settle(s, StepChoice)
        const scope = frameOf(runNode(s))
        assert.strictEqual(scope.askId, "scope")
        assert.strictEqual(scope.locals.hold, 8500)
        const { context } = askAt(scope)
        assert.strictEqual(context, "Current budget hold is $8,500; pick a scope to resume and update the hold.")
        assert.notInclude(context, "$42,000")
      })
    )

    it.effect(
      "Tax Return: separate filing caps capital loss at $1,500 and 90% withholding skips the deferral charge",
      () =>
        Effect.gen(function* scenario() {
          const { s } = yield* start("/")

          s.send(AppMessage.PickedChoice({ lane: "run", choice: "separate" }))
          yield* settle(s, StepChoice)
          s.send(AppMessage.PickedChoice({ lane: "run", choice: "standard" }))
          yield* settle(s, StepChoice)
          s.send(AppMessage.PickedChoice({ lane: "run", choice: "none" }))
          yield* settle(s, StepChoice)
          const mfsOffset = frameOf(runNode(s))
          assert.strictEqual(mfsOffset.askId, "estimated-offset")
          assert.strictEqual(mfsOffset.locals.lossCap, 1500)
          assert.strictEqual(mfsOffset.locals.underpaid, true)
          assert.include(choiceAt(mfsOffset, "harvest-loss").label, "$1,500")
          assert.notInclude(choiceAt(mfsOffset, "pay-estimate").rationale, "safe harbor")
          s.send(AppMessage.PickedChoice({ lane: "run", choice: "harvest-loss" }))
          yield* settle(s, StepChoice)
          const mfsDone = runNode(s)
          assert.strictEqual(mfsDone.view._tag, "Finished")

          const lossRow = Predicate.isTagged(mfsDone.view, "Finished")
            ? mfsDone.view.summary.ledger.find((row) => row.entry === "Harvested capital loss")
            : undefined

          assert.strictEqual(lossRow?.amount, -1500)

          s.send(AppMessage.PickedCrumb({ lane: "run", id: nodeId(0) }))
          s.send(AppMessage.PickedChoice({ lane: "run", choice: "joint" }))
          yield* settle(s, StepChoice)
          s.send(AppMessage.PickedChoice({ lane: "run", choice: "standard" }))
          yield* settle(s, StepChoice)
          s.send(AppMessage.PickedChoice({ lane: "run", choice: "match" }))
          yield* settle(s, StepChoice)
          const safeOffset = frameOf(runNode(s))
          assert.strictEqual(safeOffset.askId, "estimated-offset")
          assert.strictEqual(safeOffset.locals.lossCap, 3000)
          assert.strictEqual(safeOffset.locals.underpaid, false)
          assert.include(choiceAt(safeOffset, "defer").impact, "$0 charge")
          s.send(AppMessage.PickedChoice({ lane: "run", choice: "defer" }))
          yield* settle(s, StepChoice)
          const safeDone = runNode(s)
          assert.strictEqual(safeDone.view._tag, "Finished")

          if (Predicate.isTagged(safeDone.view, "Finished")) {
            assert.strictEqual(safeDone.view.summary.facts.penalty, 0)
          }
        })
    )
  })

  describe("routes and history", () => {
    it.effect("a 404 opens nothing; a new workflow closes the old session and opens its own", () =>
      Effect.gen(function* scenario() {
        const s = yield* Story.make(AppNoDeps, { route: routeAt("/nowhere") })
        assert.strictEqual(s.model.opening, null)
        s.expectExact(ReadSaveLink.make())
        yield* settle(s, ReadSaveLink)
        s.expectNone()
        const { s: page, sessionId } = yield* start("/")
        page.send(AppMessage.ChangedRoute({ route: routeAt("/?wf=dunning-recovery") })).expectExact(
          CloseSession.make({ sessionId }),

          OpenSession.make({ workflowId: "dunning-recovery", token: null, request: 2 })
        )
        assert.isNull(page.model.session)
        yield* drain(page)
        assert.strictEqual(workflowOf(page), "dunning-recovery")
        assert.strictEqual(frameOf(runNode(page)).askId, "strategy")

        const stale = SessionIdSchema.make("flow-stale")
        page
          .send(
            AppMessage.SucceededOpenSession({
              request: 0,
              session: { sessionId: stale, workflowId: "tax-return", woken: false, root: runNode(page) },
            })
          )
          .expectExact(CloseSession.make({ sessionId: stale }))
        yield* settle(page, CloseSession)
        assert.strictEqual(workflowOf(page), "dunning-recovery")
      })
    )

    it.effect("history restores choices, never the VM's state, the dialog or a decision in flight", () =>
      Effect.gen(function* scenario() {
        const { s } = yield* start("/")
        s.send(AppMessage.PickedChoice({ lane: "run", choice: "joint" }))
          .send(AppMessage.ClickedWakeSave())
          .send(AppMessage.ToggledAuditFilter({ value: ["risk"] }))
        const saved = restoredModel(s.model, { route: s.model.route })
        assert.isNull(saved.session)
        assert.strictEqual(saved.stepping, 0)
        assert.isFalse(saved.sealOpen)
        assert.strictEqual(saved.opening, 0)
        assert.strictEqual(saved.auditFilter, "risk")
        assert.strictEqual(restoredModel(saved, { route: routeAt("/nowhere") }).opening, null)
        yield* settle(s, StepChoice)
      })
    )
  })
})

const play = HtmlPlay.make(App, Router.props(AppRoute))

const warmSession = (workflowId: WorkflowId) =>
  Effect.gen(function* runWarmSession() {
    const vm = yield* FlowVm
    yield* vm.initial(workflowId, false, Option.none())
    const { root, sessionId } = yield* vm.openSession(workflowId, Option.none())
    yield* vm.step(sessionId, root.id, "joint")
    yield* vm.seal(sessionId, root.id)
  })

test.layer(appAt("/", warmSession("tax-return")), { buildPerTest: true })("App, replayed", (it) => {
  it.effect("replays every instance's messages from the log to the same Models, Commands and events", () =>
    Effect.gen(function* scenario() {
      const p = yield* play
      yield* p.click(Locator.attr("data-choice", "joint"))
      yield* p.expect(Locator.className("prompt-question")).toHaveText("Which deduction strategy?")
      yield* p.click(Locator.attr("data-node", "0"))
      yield* p.click(Locator.className("seal-btn"))
      yield* p.expect(Locator.className("seal-magic")).toHaveText("Encrypted ForkScript continuation")
      yield* p.click(Locator.attr("aria-label", "Close save and restore dialog"))
      const log = p.root.log()
      const mounted = log.filter((entry) => Predicate.isTagged(entry, "Mounted"))

      const pathsOf = (component: Component.Any | Component.Headless.Any) =>
        mounted.filter((entry) => entry.component === component).map((entry) => entry.path)

      const replays = [
        ...pathsOf(App).map((path) => Story.fromLog(App, log, { path })),
        ...pathsOf(SealDialog).map((path) => Story.fromLog(SealDialog, log, { path })),
        ...pathsOf(Tabs).map((path) => Story.fromLog(Tabs, log, { path })),
        ...pathsOf(ToggleGroup).map((path) => Story.fromLog(ToggleGroup, log, { path })),
        ...pathsOf(Dialog).map((path) => Story.fromLog(Dialog, log, { path })),
      ]

      assert.sameMembers(
        replays.map((replay) => replay.path),
        mounted.map((entry) => entry.path)
      )
      assert.include(
        replays.map((replay) => replay.path),
        "/App"
      )

      for (const replay of replays) {
        assert.isUndefined(replay.divergence, replay.path)
      }
    })
  )
})
