import { request as httpRequest } from "node:http"

/**
 * The guest in the real ForkScript VM: the three workflows' numbers, the session's branching continuations, copy-on-
 * write isolation between forks, the exhaustive policy audit, and portable FRKSEAL1 seals, with properties that tie
 * them together over generated decision paths.
 */
import { NodeHttpServer } from "@effect/platform-node"
import { assert, describe, it, layer } from "@effect/vitest"
import { makeGuestRuntime } from "@forkscript-website/forkscript-runtime"
import { Context, Effect, Exit, Fiber, Layer, Option, Result, Schema } from "effect"
import { Base64Url } from "effect/encoding"
import { HttpRouter, HttpServer } from "effect/http"

import { categoryOf, extremesOf, invariantInfo, Workflows } from "#domain/Catalog"
import {
  type FlowFailure,
  type FlowNode,
  type FlowSummary,
  FlowVmError,
  InitialState,
  NodeId,
  type WorkflowId,
  WorkflowIds,
} from "#domain/Flow"
import { parseSaveLink, saveHash, saveSearch, SealToken, sealInfo } from "#domain/SealToken"

import { serverPages } from "../src/ServerPages.ts"
import { createPageServer, pageRoute } from "../src/ServerRoutes.ts"
import { FlowVm } from "../src/services/FlowVm.ts"
import { ContinuationKey } from "../src/services/InlineFlowVm.ts"
import {
  boundedReplyLine,
  limitExceededLine,
  MinPreviewReplyBytes,
  PreviewReplyJson,
} from "../src/services/PreviewProtocol.ts"
import { DefaultPreviewLimits, layerServerWith, makeServerFlowVm } from "../src/services/ServerFlowVm.ts"
import { installNativeMemoryBudget, liveNativeBytes, NativeMemoryLimitError } from "../src/worker/NativeMemoryBudget.ts"
import { FakePreview, frameOf, initialOf, stepAll, watchedSpawn } from "./fixtures.ts"

const summaryOf = (node: FlowNode): FlowSummary => {
  if (node.view._tag !== "Finished") throw new Error(`Node ${node.id} is still paused`)
  return node.view.summary
}

/** Follows `picks` (each an option string or an index into the options, wrapped) from the root until the workflow finishes. */
const runPicks = (workflowId: WorkflowId, picks: ReadonlyArray<number | string>) =>
  Effect.gen(function* () {
    const vm = yield* FlowVm
    const { root, sessionId } = yield* vm.openSession(workflowId, Option.none())
    const trail: Array<FlowNode> = [root]
    let node = root
    for (const pick of picks) {
      if (node.view._tag !== "Paused") break
      const options = node.view.frame.options
      const choice = typeof pick === "string" ? pick : options[pick % options.length]!
      node = yield* vm.step(sessionId, node.id, choice)
      trail.push(node)
    }
    return { sessionId, root, trail, last: node }
  })

const Picks = Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }))).check(
  Schema.isBetweenLength(0, 9)
)
const AnyWorkflow = Schema.Literals(["tax-return", "spend-approval", "dunning-recovery"])

layer(FlowVm.layerInline, { timeout: "180 seconds", excludeTestServices: true })("FlowVm", (it) => {
  it.effect("Tax Return: intake runs once, the household's figures come out of the straight-line code", () =>
    Effect.gen(function* () {
      const { root } = yield* initialOf("tax-return")
      const frame = frameOf(root)
      assert.strictEqual(frame.askId, "filing-status")
      assert.strictEqual(frame.step, 1)
      assert.strictEqual(frame.intakeRuns, 1)
      assert.deepStrictEqual(frame.options, ["joint", "separate"])
      assert.strictEqual(frame.locals["gross"], 218000)
      assert.strictEqual(frame.locals["seTax"], 6500)
      assert.deepStrictEqual(
        frame.ledger.map((row) => row.amount),
        [172000, 46000, -6500, 27400, 4000]
      )
      const { last } = yield* runPicks("tax-return", [0, 1, 0, 0])
      const summary = summaryOf(last)
      assert.strictEqual(summary.outcome, "refund")
      assert.strictEqual(summary.metrics.primary, 25033)
      assert.isAtMost(Number(summary.facts["effectiveRate"]), 0.37)
      assert.strictEqual(summary.intakeRuns, 1)
    })
  )

  it.effect("Spend Approval: the revision loop returns to scope, and finally releases every unspent hold", () =>
    Effect.gen(function* () {
      const vm = yield* FlowVm
      const { root, sessionId } = yield* vm.openSession("spend-approval", Option.none())
      const [pilot, revise, again] = yield* stepAll(sessionId, root, ["pilot", "revise", "full"])
      assert.strictEqual(frameOf(pilot!).askId, "manager-review")
      assert.strictEqual(frameOf(revise!).askId, "scope", "a revision loops back to scope")
      assert.strictEqual(frameOf(revise!).locals["revisions"], 1)
      assert.deepStrictEqual(frameOf(again!).options, ["approve", "reject"], "only one revision is offered")
      const [rejected] = yield* stepAll(sessionId, again!, ["reject"])
      const summary = summaryOf(rejected!)
      assert.strictEqual(summary.outcome, "rejected")
      assert.isTrue(summary.facts["holdReleased"])
      assert.strictEqual(summary.facts["hold"], 0)
      assert.include(
        summary.ledger.map((row) => row.entry),
        "Budget hold released in finally"
      )
      // The pilot plus remediation crosses the VP threshold: the gate appears in the same straight-line code.
      const [, , remediated] = yield* stepAll(sessionId, pilot!, ["approve", "remediate"]).pipe(
        Effect.map((nodes) => [pilot, ...nodes])
      )
      assert.strictEqual(frameOf(remediated!).askId, "vp-signoff")
      assert.strictEqual(frameOf(remediated!).locals["amount"], 10900)
    })
  )

  it.effect("Dunning Recovery: grace retries a first soft decline instead of churning", () =>
    Effect.gen(function* () {
      const { trail } = yield* runPicks("dunning-recovery", [0, 1])
      const afterSoft = trail[2]!
      assert.strictEqual(frameOf(afterSoft).askId, "gateway")
      assert.strictEqual(frameOf(afterSoft).locals["attempt"], 2)
      assert.include(
        frameOf(afterSoft).ledger.map((row) => row.entry),
        "14-day grace · smart retry scheduled"
      )
    })
  )

  it.effect("Dunning Recovery: under grace a first soft decline churns only after a second failed attempt", () =>
    Effect.gen(function* () {
      // The invariant's copy says exactly what the guest proves.
      assert.strictEqual(
        invariantInfo("no-premature-churn").statement,
        "After a first soft decline under grace, churn requires a second failed attempt"
      )
      const vm = yield* FlowVm
      const { root, sessionId } = yield* vm.openSession("dunning-recovery", Option.none())
      const [grace, retry, outreach, churned] = yield* stepAll(sessionId, root, [
        "grace",
        "soft-decline",
        "soft-decline",
        "no-response",
      ])
      assert.strictEqual(frameOf(grace!).askId, "gateway")
      // The first soft decline under grace is retried, not sent to outreach.
      assert.strictEqual(frameOf(retry!).askId, "gateway")
      assert.strictEqual(frameOf(retry!).locals["attempt"], 2)
      assert.strictEqual(frameOf(retry!).locals["declines"], 1)
      // The second decline is the failed attempt that opens the way to churn.
      assert.strictEqual(frameOf(outreach!).askId, "outreach")
      assert.strictEqual(frameOf(outreach!).locals["declines"], 2)
      assert.strictEqual(frameOf(outreach!).metrics.secondary, 2)
      assert.strictEqual(frameOf(outreach!).metrics.status, "Customer outreach")
      const summary = summaryOf(churned!)
      assert.strictEqual(summary.outcome, "churned")
      assert.strictEqual(summary.headline, "Churned · $24,000 plan")
      assert.strictEqual(summary.facts["strategy"], "grace")
      assert.strictEqual(summary.facts["firstDecline"], "soft")
      assert.strictEqual(summary.facts["declines"], 2)
      assert.strictEqual(summary.facts["churned"], 24000)
      assert.strictEqual(summary.metrics.secondary, 2)
      yield* vm.closeSession(sessionId)
    })
  )

  it.effect("Dunning Recovery: terminal headlines are title-cased", () =>
    Effect.gen(function* () {
      const { last } = yield* runPicks("dunning-recovery", [0, 0])
      assert.strictEqual(summaryOf(last).headline, "Recovered · $24,000 plan")
    })
  )

  it.effect("Dunning Recovery: downgrade followed by churn reconciles ARR ledger entries to zero", () =>
    Effect.gen(function* () {
      const { last } = yield* runPicks("dunning-recovery", [
        "downgrade-offer",
        "soft-decline",
        "no-response",
        "soft-decline",
        "no-response",
      ])
      const summary = summaryOf(last)
      assert.strictEqual(summary.outcome, "churned")
      const arrSum = summary.ledger
        .filter((row) => row.kind === "income" || row.kind === "contraction" || row.kind === "churn")
        .reduce((total, row) => total + row.amount, 0)
      assert.strictEqual(arrSum, 0)
    })
  )

  it.effect("Spend Approval: resizing up from Pilot to Full posts kind hold rather than release", () =>
    Effect.gen(function* () {
      const { last } = yield* runPicks("spend-approval", ["pilot", "revise", "full"])
      const resized = frameOf(last).ledger.find((row) => row.entry === "Hold resized to full")
      assert.isDefined(resized)
      assert.strictEqual(resized!.amount, -33500)
      assert.strictEqual(resized!.kind, "hold")
    })
  )

  it.effect(
    "Tax Return: the filing status alone moves the estimate, so Joint and Separate differ right at Step 2",
    () =>
      Effect.gen(function* () {
        const vm = yield* FlowVm
        const { root, sessionId } = yield* vm.openSession("tax-return", Option.none())
        const joint = frameOf(yield* vm.step(sessionId, root.id, "joint"))
        const separate = frameOf(yield* vm.step(sessionId, root.id, "separate"))
        assert.strictEqual(joint.askId, "deduction")
        assert.strictEqual(separate.askId, "deduction")
        // Each status's own brackets and standard deduction, before Step 2 picks standard or itemized.
        assert.strictEqual(joint.metrics.primary, 32227)
        assert.closeTo(separate.metrics.primary, 36465, 1)
        assert.closeTo(joint.metrics.secondary, 32227 / 218000, 1e-9)
        assert.closeTo(separate.metrics.secondary, separate.metrics.primary / 218000, 1e-9)
        assert.isAbove(separate.metrics.secondary - joint.metrics.secondary, 0.015)
        assert.strictEqual(joint.metrics.status, "Filing status set")
        assert.strictEqual(separate.metrics.status, "Filing status set")
        // The ledgers beside those figures: only the joint return keeps the dependent-care credit.
        assert.include(
          joint.ledger.map((row) => row.entry),
          "Dependent care credit · joint only"
        )
        assert.notInclude(
          separate.ledger.map((row) => row.entry),
          "Dependent care credit · joint only"
        )
        assert.strictEqual(separate.ledger.length, joint.ledger.length - 1)
        assert.strictEqual(joint.locals["agi"], separate.locals["agi"])
        yield* vm.closeSession(sessionId)
      })
  )

  it.effect(
    "Tax Return: the running balance reads as a refund or a balance due by its sign, never as a bare balance",
    () =>
      Effect.gen(function* () {
        const vm = yield* FlowVm
        const { root, sessionId } = yield* vm.openSession("tax-return", Option.none())
        const dollars = (value: number) => `$${Math.round(Math.abs(value)).toLocaleString("en-US")}`
        const seen = new Set<string>()
        for (const status of ["joint", "separate"]) {
          for (const deduction of ["standard", "itemized"]) {
            for (const shelter of ["max", "match", "none"]) {
              const [, , after] = yield* stepAll(sessionId, root, [status, deduction, shelter])
              const frame = frameOf(after!)
              if (frame.askId === "estimated-offset") {
                assert.strictEqual(frame.metrics.status, `Balance due ${dollars(Number(frame.locals["balance"]))}`)
                seen.add("due")
              } else {
                assert.strictEqual(frame.askId, "gain-harvest")
                assert.strictEqual(frame.metrics.status, `Refund ${dollars(Number(frame.locals["refund"]))}`)
                seen.add("refund")
              }
              assert.notMatch(frame.metrics.status, /^Balance \$/)
            }
          }
        }
        assert.deepStrictEqual([...seen].sort(), ["due", "refund"])
        yield* vm.closeSession(sessionId)
      })
  )

  it.effect("a session rewinds without replay: the same choice from a node returns the node it made", () =>
    Effect.gen(function* () {
      const vm = yield* FlowVm
      const { root, sessionId } = yield* vm.openSession("tax-return", Option.none())
      const joint = yield* vm.step(sessionId, root.id, "joint")
      const again = yield* vm.step(sessionId, root.id, "joint")
      assert.strictEqual(again.id, joint.id)
      const separate = yield* vm.step(sessionId, root.id, "separate")
      assert.notStrictEqual(separate.id, joint.id)
      // The sibling's world is untouched: the joint branch kept its credit row, the separate one never had it.
      assert.include(
        frameOf(joint).ledger.map((row) => row.entry),
        "Dependent care credit · joint only"
      )
      assert.notInclude(
        frameOf(separate).ledger.map((row) => row.entry),
        "Dependent care credit · joint only"
      )
      const bad = yield* Effect.flip(vm.step(sessionId, root.id, "married"))
      assert.strictEqual(bad._tag, "FlowVmError")
      yield* vm.closeSession(sessionId)
      const closed = yield* Effect.flip(vm.step(sessionId, root.id, "joint"))
      assert.match(closed.message, /closed/)
    })
  )

  it.effect("the audit proves every invariant over every reachable path, with exact bounds", () =>
    Effect.gen(function* () {
      const expected: Record<WorkflowId, { readonly paths: number; readonly min: number; readonly max: number }> = {
        "tax-return": { paths: 34, min: 25033, max: 36828 },
        "spend-approval": { paths: 30, min: 0, max: 44400 },
        "dunning-recovery": { paths: 37, min: 0, max: 24000 },
      }
      for (const workflowId of WorkflowIds) {
        const { audit } = yield* initialOf(workflowId, true)
        assert.isNotNull(audit)
        const report = audit!
        assert.strictEqual(report.stats.reachablePaths, expected[workflowId].paths, workflowId)
        assert.isFalse(report.stats.interrupted)
        assert.strictEqual(report.intakeRuns, 1)
        assert.isTrue(report.invariants.length >= 3)
        for (const invariant of report.invariants) {
          assert.strictEqual(invariant.violations, 0, `${workflowId} ${invariant.id}`)
          assert.strictEqual(invariant.checked, report.paths.length)
        }
        assert.strictEqual(report.paths[report.minIndex]!.metrics.primary, expected[workflowId].min, workflowId)
        assert.strictEqual(report.paths[report.maxIndex]!.metrics.primary, expected[workflowId].max, workflowId)
        // Every paused branch the search opened was aborted once checked.
        assert.strictEqual(report.stats.aborted, report.stats.resumes - report.paths.length)
        const extremes = extremesOf(workflowId, report)!
        assert.notDeepEqual(extremes.best.choices, extremes.worst.choices)
        assert.isTrue(report.paths.some((path) => categoryOf(workflowId, path, report) === "optimal"))
        assert.strictEqual(Workflows[workflowId].id, workflowId)
      }
    })
  )

  it.effect("interrupting an audit stops it inside the VM and leaves the live session healthy", () =>
    Effect.gen(function* () {
      const vm = yield* FlowVm
      const { root, sessionId } = yield* vm.openSession("dunning-recovery", Option.none())
      // Cancelled almost at once: the guest sees `cancelled()` and stops resuming siblings.
      const cut = yield* Effect.timeoutOption(vm.audit(sessionId, root.id), "1 millis")
      assert.isTrue(Option.isNone(cut))
      // An interrupt mid-flight, too, from another fiber.
      const fiber = yield* Effect.forkChild(vm.audit(sessionId, root.id))
      yield* Effect.yieldNow
      yield* Fiber.interrupt(fiber)
      // The session still answers: a step, and then a full audit with every path and every branch aborted.
      const [step] = yield* stepAll(sessionId, root, ["grace"])
      assert.strictEqual(frameOf(step!).askId, "gateway")
      const report = yield* vm.audit(sessionId, root.id)
      assert.isFalse(report.stats.interrupted)
      assert.strictEqual(report.stats.reachablePaths, 37)
      assert.strictEqual(report.stats.aborted, report.stats.resumes - report.paths.length)
      yield* vm.closeSession(sessionId)
    })
  )

  it.effect("a cold preview interrupted by its deadline stops cleanly, and the next one completes", () =>
    Effect.gen(function* () {
      const vm = yield* FlowVm
      const cut = yield* Effect.timeoutOption(vm.initial("spend-approval", true, Option.none()), "1 millis")
      assert.isTrue(Option.isNone(cut))
      const { audit, root } = yield* vm.initial("spend-approval", true, Option.none())
      assert.strictEqual(frameOf(root).askId, "scope")
      assert.strictEqual(audit?.stats.reachablePaths, 30)
      assert.isFalse(audit?.stats.interrupted)
    })
  )

  it.effect("a seal is a real FRKSEAL1 envelope that wakes mid-workflow in a fresh session, with no replay", () =>
    Effect.gen(function* () {
      const vm = yield* FlowVm
      const { root, sessionId } = yield* vm.openSession("spend-approval", Option.none())
      const [review] = yield* stepAll(sessionId, root, ["full"])
      const token = yield* vm.seal(sessionId, review!.id)
      const info = sealInfo(token)
      assert.strictEqual(info.magic, "FRKSEAL1")
      assert.isAbove(info.bytes, 1000)
      const woken = yield* vm.wake(token, Option.none())
      assert.strictEqual(woken.workflowId, "spend-approval")
      assert.isTrue(woken.woken)
      assert.deepStrictEqual(woken.root.view, review!.view)
      assert.strictEqual(frameOf(woken.root).intakeRuns, 1)
      const [done] = yield* stepAll(sessionId, review!, ["reject"])
      const finished = yield* Effect.flip(vm.seal(sessionId, done!.id))
      assert.match(finished.message, /paused/)
      // A token sealed in one workflow doesn't wake as another.
      const wrong = yield* Effect.flip(vm.openSession("tax-return", Option.some(token)))
      assert.strictEqual(wrong._tag, "InvalidSaveTokenError")
    })
  )

  it.effect("a tampered envelope is rejected by the VM's MAC", () =>
    Effect.gen(function* () {
      const vm = yield* FlowVm
      const { root, sessionId } = yield* vm.openSession("tax-return", Option.none())
      const token = yield* vm.seal(sessionId, root.id)
      const bytes = Result.getOrThrow(Base64Url.decode(token))
      bytes[bytes.length - 3] = bytes[bytes.length - 3]! ^ 0x5a
      const tampered = Schema.decodeSync(SealToken)(Base64Url.encode(bytes))
      const error = yield* Effect.flip(vm.wake(tampered, Option.some("tax-return")))
      assert.strictEqual(error._tag, "InvalidSaveTokenError")
    })
  )

  it.effect.prop(
    "any decision path keeps intakeRuns at 1, holds every policy invariant, and never touches a sibling's world",
    { workflowId: AnyWorkflow, picks: Picks, other: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })) },
    ({ other, picks, workflowId }) =>
      Effect.gen(function* () {
        const vm = yield* FlowVm
        const { last, sessionId, trail } = yield* runPicks(workflowId, picks)
        for (const node of trail) {
          const runs = node.view._tag === "Paused" ? node.view.frame.intakeRuns : node.view.summary.intakeRuns
          assert.strictEqual(runs, 1)
        }
        if (last.view._tag === "Finished") {
          const facts = last.view.summary.facts
          if (workflowId === "spend-approval") {
            if (facts["disbursed"] === true && Number(facts["amount"]) >= 10000) assert.isTrue(facts["vpSignedOff"])
            if (facts["disbursed"] === true && Number(facts["amount"]) > 5000) assert.isTrue(facts["securityCleared"])
            if (facts["disbursed"] !== true) assert.isTrue(facts["holdReleased"])
          } else if (workflowId === "dunning-recovery") {
            const total =
              Number(facts["recovered"]) +
              Number(facts["retained"]) +
              Number(facts["contracted"]) +
              Number(facts["churned"])
            assert.strictEqual(total, 24000)
          } else {
            assert.isAtLeast(Number(facts["taxOwed"]), 0)
            assert.isAtMost(Number(facts["effectiveRate"]), 0.37)
          }
        }
        // Copy-on-write: resume a sibling from a paused node of the trail. The sibling starts from that node's ledger,
        // and the node's own continuation is untouched: sealed and woken afterwards, it shows the very same frame.
        const forkAt = trail.findLast((node) => node.view._tag === "Paused")
        if (forkAt !== undefined && forkAt.view._tag === "Paused") {
          const { frame } = forkAt.view
          const sibling = yield* vm.step(sessionId, forkAt.id, frame.options[other % frame.options.length]!)
          const siblingLedger = sibling.view._tag === "Paused" ? sibling.view.frame.ledger : sibling.view.summary.ledger
          assert.deepStrictEqual(siblingLedger.slice(0, frame.ledger.length), frame.ledger)
          const woken = yield* vm.wake(yield* vm.seal(sessionId, forkAt.id), Option.some(workflowId))
          assert.deepStrictEqual(woken.root.view, forkAt.view)
          yield* vm.closeSession(woken.sessionId)
        }
        yield* vm.closeSession(sessionId)
      }),
    { arbitrary: { runs: 30 } }
  )

  it.effect.prop(
    "a seal round-trips: waking it shows the very frame that was sealed, in the same workflow",
    { workflowId: AnyWorkflow, picks: Picks.check(Schema.isBetweenLength(0, 3)) },
    ({ picks, workflowId }) =>
      Effect.gen(function* () {
        const vm = yield* FlowVm
        const { sessionId, trail } = yield* runPicks(workflowId, picks)
        const paused = trail.findLast((node) => node.view._tag === "Paused")!
        const token = yield* vm.seal(sessionId, paused.id)
        const link = Option.getOrThrow(parseSaveLink(saveHash(token, workflowId)))
        assert.strictEqual(link.token, token)
        assert.deepStrictEqual(link.workflowId, Option.some(workflowId))
        assert.strictEqual(
          Option.getOrThrow(parseSaveLink(`https://example.test/forkflow/${saveSearch(token, workflowId)}`)).token,
          token
        )
        const woken = yield* vm.wake(token, Option.none())
        assert.strictEqual(woken.workflowId, workflowId)
        assert.deepStrictEqual(woken.root.view, paused.view)
        yield* vm.closeSession(woken.sessionId)
        yield* vm.closeSession(sessionId)
      }),
    { arbitrary: { runs: 12 } }
  )
})

describe("SealToken", () => {
  it.prop("rejects any text that isn't a base64url FRKSEAL1 envelope", [Schema.String], ([text]) => {
    assert.isTrue(Option.isNone(Schema.decodeOption(SealToken)(text)))
    assert.doesNotThrow(() => parseSaveLink(text))
  })

  it.prop(
    "rejects a well-formed base64url envelope whose magic isn't FRKSEAL1",
    {
      octets: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }))).check(
        Schema.isBetweenLength(64, 160)
      ),
    },
    ({ octets }) => {
      const body = new Uint8Array(octets)
      const token = Base64Url.encode(body)
      const magicOk = new TextDecoder().decode(body.subarray(0, 8)) === "FRKSEAL1"
      assert.strictEqual(Option.isSome(Schema.decodeOption(SealToken)(token)), magicOk)
      // The same bytes behind the FRKSEAL1 magic pass the envelope check (only a VM can say whether they open).
      const stamped = new Uint8Array([...new TextEncoder().encode("FRKSEAL1"), ...body])
      assert.isTrue(Option.isSome(Schema.decodeOption(SealToken)(Base64Url.encode(stamped))))
    }
  )

  it("the node ids the page keys by are branded integers", () => {
    assert.strictEqual(NodeId.make(3), 3)
  })
})

// ---------------------------------------------------------------------------------------------------------------
// The server's ?save= previews: bounded child processes
// ---------------------------------------------------------------------------------------------------------------

/** A Spend Approval sealed at its manager review, by the inline VM. */
const sealedReview = Effect.gen(function* () {
  const vm = yield* FlowVm
  const { root, sessionId } = yield* vm.openSession("spend-approval", Option.none())
  const [review] = yield* stepAll(sessionId, root, ["full"])
  const token = yield* vm.seal(sessionId, review!.id)
  const plain = yield* vm.initial("spend-approval", false, Option.some(token))
  const audited = yield* vm.initial("spend-approval", true, Option.some(token))
  yield* vm.closeSession(sessionId)
  return { token, review: review!, plain, audited }
}).pipe(Effect.provide(FlowVm.layerInline))

const encodeInitial = Schema.encodeSync(Schema.fromJsonString(InitialState))
const bytesOf = (state: InitialState) => Buffer.byteLength(encodeInitial(state), "utf8")

const limitOf = (error: FlowFailure) => (error._tag === "PreviewLimitError" ? error.limit : undefined)

/**
 * A guest that a ForkFlow VM seals like any save: it pauses once at a `wf.ask`-shaped `ask`, and once woken it
 * allocates 4 MiB native buffers forever, catching every refusal and trying again.
 */
const nativeHogProgram = `
function hog() {
  const node = Fx.handle(() => {
    const kept = []
    Fx.perform("ask", { askId: "hog" })
    for (;;) {
      try { kept.push(new ArrayBuffer(4 * 1024 * 1024)) } catch (refused) {}
      try { kept.push(new Uint8Array(4 * 1024 * 1024)) } catch (refused) {}
    }
  }, { ask: (frame, k) => ({ frame, k }) })
  return node.k.toBytes().toBase64({ alphabet: "base64url", omitPadding: true })
}
return hog()
`

/** `nativeHogProgram`'s pause, sealed with ForkFlow's own continuation key: a genuine FRKSEAL1 save anyone could link. */
const sealedNativeHog = makeGuestRuntime({ continuationKey: ContinuationKey, timeout: "30 seconds" })
  .execute(nativeHogProgram)
  .pipe(Effect.flatMap(Schema.decodeUnknownEffect(SealToken)), Effect.orDie)

/** The size of the seed buffer `nativeCopyHogProgram` copies: each copy the budget refuses asks for exactly this. */
const CopySeedBytes = 1024 * 1024

/**
 * Each copying method a copy hog uses alone, with the check, in the guest, that its first copy is the copy it should
 * be. The seed's first byte is 7 and the rest are 0, so a reversed copy ends in 7, and `with(1, …)` writes its byte
 * into the copy alone.
 */
const CopyMethods = {
  toReversed: {
    copy: "seed.toReversed()",
    check: "kept[0].length === seed.length && kept[0][seed.length - 1] === 7 && kept[0][0] === 0",
  },
  with: {
    copy: "seed.with(1, copy + 1)",
    check: "kept[0].length === seed.length && kept[0][0] === 7 && kept[0][1] === 1 && seed[1] === 0",
  },
} as const
type CopyMethod = keyof typeof CopyMethods

/**
 * A guest sealed the same way that, once woken, allocates one moderate 1 MiB `Uint8Array` and copies it through one
 * copying method alone, `copies` times (64 at most: 64 MiB, were nothing to stop it), catching every refusal. Then it
 * checks its first copy, lets every buffer go, and pauses at a well-formed `wf.ask` frame reporting what it saw: so a
 * save whose copies all succeed previews as an ordinary paused workflow, its frame the evidence.
 */
const nativeCopyHogProgram = (method: CopyMethod, copies: number) => `
function copyHog() {
  const node = Fx.handle(() => {
    let kept = []
    Fx.perform("ask", { askId: "copy-hog" })
    let seed = new Uint8Array(${CopySeedBytes})
    seed[0] = 7
    for (let copy = 0; copy < ${copies}; copy++) {
      try { kept.push(${CopyMethods[method].copy}) } catch (refused) {}
    }
    const copied = kept.length
    const verified = copied > 0 && ${CopyMethods[method].check}
    seed = null
    kept = null
    Fx.perform("ask", {
      askId: "copied",
      step: 1,
      options: ["done"],
      locals: { method: "${method}", copied, verified },
      ledger: [],
      metrics: { primary: copied, secondary: ${copies}, status: verified ? "copied and verified" : "not verified" },
      intakeRuns: 1
    })
    return copied
  }, { ask: (frame, k) => ({ frame, k }) })
  return node.k.toBytes().toBase64({ alphabet: "base64url", omitPadding: true })
}
return copyHog()
`

/** `nativeCopyHogProgram`'s pause, for one copying method, sealed with ForkFlow's continuation key. */
const sealedNativeCopyHog = (method: CopyMethod, copies = 64) =>
  makeGuestRuntime({ continuationKey: ContinuationKey, timeout: "30 seconds" })
    .execute(nativeCopyHogProgram(method, copies))
    .pipe(Effect.flatMap(Schema.decodeUnknownEffect(SealToken)), Effect.orDie)

/**
 * Asserts `message` is the budget's refusal of an allocation before it was made (never the slice check's report of
 * memory already held): what was asked for, with what was in use, which was itself within the budget.
 */
const assertRefusedBeforeAllocating = (message: string, maxNativeBytes: number) => {
  const refusal = /^The save preview asked for (\d+) more native bytes with (\d+) in use; its budget is (\d+)$/.exec(
    message
  )
  assert.isNotNull(refusal, `not a refusal before allocating: ${message}`)
  const [requested, used, budget] = refusal!.slice(1).map(Number) as [number, number, number]
  assert.strictEqual(budget, maxNativeBytes)
  assert.isAbove(requested, 0)
  assert.isAtMost(used, maxNativeBytes, "nothing had crossed the budget before the refusal")
  assert.isAbove(used + requested, maxNativeBytes, "the refused allocation is the one that would have crossed it")
  return { requested, used }
}

const testDocument = (page: { readonly head: string; readonly html: string }) =>
  `<!doctype html><html><head>${page.head}</head><body><div id="app">${page.html}</div></body></html>`

/** A GET over a fresh loopback connection: its status and body. */
const loopbackGet = (port: number, path: string) =>
  Effect.callback<{ readonly status: number; readonly body: string }>((resume) => {
    const request = httpRequest({ host: "127.0.0.1", port, path, agent: false }, (response) => {
      const chunks: Array<Buffer> = []
      response.on("data", (chunk: Buffer) => chunks.push(chunk))
      response.on("end", () =>
        resume(Effect.succeed({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }))
      )
    })
    request.on("error", (error) => resume(Effect.die(error)))
    request.end()
    return Effect.sync(() => request.destroy())
  })

// Preview processes and their deadlines run in real time: `it.live`, not the TestClock.
describe("ServerFlowVm", () => {
  it.live(
    "wakes a ?save= preview in a child process, exactly as the inline VM does, and audits from it",
    () =>
      Effect.gen(function* () {
        const { audited, plain, review, token } = yield* sealedReview
        const { log, spawn } = watchedSpawn()
        const vm = yield* makeServerFlowVm({ spawn })
        const preview = yield* vm.initial("spend-approval", false, Option.some(token))
        assert.isTrue(preview.woken)
        assert.deepStrictEqual(preview.root.view, review.view)
        assert.deepStrictEqual(preview.root, plain.root)
        const audit = yield* vm.initial("spend-approval", true, Option.some(token))
        assert.strictEqual(audit.audit?.paths.length, audited.audit?.paths.length)
        assert.isTrue(audit.audit!.paths.every((path) => path.choices[0]?.askId === "manager-review"))
        // A trusted first pause (no token) stays inline.
        const first = yield* vm.initial("spend-approval", false, Option.none())
        assert.isFalse(first.woken)
        // Two previews, two processes, both exited cleanly.
        assert.strictEqual(log.spawns, 2)
        assert.deepStrictEqual(
          log.exits.map((exit) => exit.code),
          [0, 0]
        )
        assert.strictEqual(log.live, 0)
      }).pipe(Effect.scoped),
    { timeout: 120_000 }
  )

  it.live(
    "refuses an oversized reply inside the process, before it is sent, and the next preview is served",
    () =>
      Effect.gen(function* () {
        const { audited, plain, token } = yield* sealedReview
        // Between the plain preview's reply and the audited one's: the audit is over budget, the plain one isn't.
        const maxReplyBytes = Math.floor((bytesOf(plain) + bytesOf(audited)) / 2)
        assert.isBelow(bytesOf(plain), maxReplyBytes)
        assert.isAbove(bytesOf(audited), maxReplyBytes)
        const { log, spawn } = watchedSpawn()
        const vm = yield* makeServerFlowVm({ maxReplyBytes, spawn })
        const over = yield* Effect.flip(vm.initial("spend-approval", true, Option.some(token)))
        assert.strictEqual(limitOf(over), "reply-bytes")
        // The process measured its answer and sent a few hundred bytes of refusal in its place.
        assert.match(over.message, /^The save preview's answer \(\d+ bytes\) is over its \d+-byte budget$/)
        assert.isBelow(log.stdoutBytes[0]!, 1024)
        assert.strictEqual(log.exits[0]?.code, 0)
        const next = yield* vm.initial("spend-approval", false, Option.some(token))
        assert.deepStrictEqual(next.root, plain.root)
        const ordinary = yield* vm.initial("tax-return", true, Option.none())
        assert.strictEqual(ordinary.audit?.stats.reachablePaths, 34)
      }).pipe(Effect.scoped),
    { timeout: 120_000 }
  )

  it.live(
    "a hang, a crash, a heap exhaustion and a flood each end only their own process; the next preview is served",
    () =>
      Effect.gen(function* () {
        const { plain, token } = yield* sealedReview
        const { log, spawn } = watchedSpawn([
          FakePreview.hang,
          FakePreview.crash,
          FakePreview.exhaustHeap,
          FakePreview.flood,
        ])
        // One turn at a time: a turn that weren't given back would stall every preview after it.
        const vm = yield* makeServerFlowVm({ spawn, concurrency: 1, timeout: "2 seconds" })
        const failures: Array<string | undefined> = []
        for (let attempt = 0; attempt < 4; attempt++) {
          failures.push(limitOf(yield* Effect.flip(vm.initial("spend-approval", false, Option.some(token)))))
        }
        assert.deepStrictEqual(failures, ["timeout", "crashed", "memory", "reply-bytes"])
        // The hung and flooding processes were killed; the crash and the exhausted heap ended on their own.
        assert.strictEqual(log.exits.find((exit) => exit.index === 0)?.signal, "SIGKILL")
        assert.strictEqual(log.exits.find((exit) => exit.index === 1)?.code, 3)
        assert.strictEqual(log.exits.find((exit) => exit.index === 3)?.signal, "SIGKILL")
        // The parent stopped counting a little past the budget, not at the flood's 4 MiB.
        assert.isBelow(log.stdoutBytes[3]!, 4 * 1024 * 1024)
        // And then a real preview, in a fresh process, on the turn every failure gave back.
        const next = yield* vm.initial("spend-approval", false, Option.some(token))
        assert.deepStrictEqual(next.root, plain.root)
        // Each process started only after the one before it had exited.
        assert.deepStrictEqual(log.exitedBeforeSpawn, [0, 1, 2, 3, 4])
        assert.strictEqual(log.peak, 1)
        assert.strictEqual(log.live, 0)
      }).pipe(Effect.scoped),
    { timeout: 120_000 }
  )

  it.live(
    "a hostile envelope is refused with a typed error, and four previews run in at most two processes",
    () =>
      Effect.gen(function* () {
        const { plain, token } = yield* sealedReview
        const { log, spawn } = watchedSpawn()
        const vm = yield* makeServerFlowVm({ spawn })
        const bytes = Result.getOrThrow(Base64Url.decode(token))
        bytes[bytes.length - 7] = bytes[bytes.length - 7]! ^ 0x33
        const hostile = Schema.decodeSync(SealToken)(Base64Url.encode(bytes))
        const refused = yield* Effect.flip(vm.initial("spend-approval", false, Option.some(hostile)))
        assert.strictEqual(refused._tag, "InvalidSaveTokenError")
        const all = yield* Effect.all(
          Array.from({ length: 4 }, () => vm.initial("spend-approval", false, Option.some(token))),
          { concurrency: "unbounded" }
        )
        for (const state of all) assert.deepStrictEqual(state.root, plain.root)
        assert.strictEqual(log.spawns, 5)
        assert.isAtMost(log.peak, 2)
        // The 3rd and 4th of the concurrent previews (processes 3 and 4) each started after an earlier one exited.
        assert.isAtLeast(log.exitedBeforeSpawn[3]!, 2)
        assert.isAtLeast(log.exitedBeforeSpawn[4]!, 3)
        assert.strictEqual(log.live, 0)
      }).pipe(Effect.scoped),
    { timeout: 120_000 }
  )

  it.live(
    "aborting a ?save= page request mid-preview kills its process, and the server serves the next preview",
    () =>
      Effect.gen(function* () {
        const { review, token } = yield* sealedReview
        const { log, spawn } = watchedSpawn()
        // The server's own pages, as `entry.server.ts` builds them, behind a web handler like `src/server.ts`'s.
        const pages = serverPages({ document: testDocument, base: "/", vm: layerServerWith({ spawn }) })
        const { dispose, handler } = HttpRouter.toWebHandler(pages, { disableLogger: true })
        yield* Effect.addFinalizer(() => Effect.promise(() => dispose()))
        const url = `http://localhost/?wf=spend-approval&save=${token}`
        const aborter = new AbortController()
        const first = handler(new Request(url, { signal: aborter.signal })).then(
          (response) => `status ${response.status}`,
          (error: unknown) => `rejected: ${String(error)}`
        )
        // The visitor goes away while the preview's process is starting.
        yield* Effect.promise(() => log.firstSpawn)
        aborter.abort()
        yield* Effect.promise(() => first)
        yield* until(() => log.exits.length === 1)
        assert.strictEqual(
          log.exits[0]?.signal,
          "SIGKILL",
          "the aborted preview's process was killed, not left to answer"
        )
        assert.strictEqual(log.live, 0)
        // The next request is served: a fresh process, the woken frame in the HTML.
        const response = yield* Effect.promise(() => handler(new Request(url)))
        assert.strictEqual(response.status, 200)
        const html = yield* Effect.promise(() => response.text())
        const step = review.view._tag === "Paused" ? review.view.frame.step : 0
        assert.include(html, `Restored · Step ${step}`)
        assert.strictEqual(log.spawns, 2)
        assert.strictEqual(log.exits[1]?.code, 0)
      }).pipe(Effect.scoped),
    { timeout: 120_000 }
  )

  it.live(
    "a client that drops its socket mid-preview, through the production route on a real loopback server, gets its process killed",
    () =>
      Effect.gen(function* () {
        const { review, token } = yield* sealedReview
        const { log, spawn } = watchedSpawn()
        // The pages as `entry.server.ts` builds them, as a web handler, disposed of with the test's Scope.
        const ssr = yield* Effect.acquireRelease(
          Effect.sync(() =>
            HttpRouter.toWebHandler(
              serverPages({ document: testDocument, base: "/", vm: layerServerWith({ spawn }) }),
              {
                disableLogger: true,
              }
            )
          ),
          ({ dispose }) => Effect.promise(() => dispose())
        )
        // Served exactly as `src/server.ts` serves the built handler: its page route, on its Node server, on port 0.
        const served = yield* Layer.build(
          HttpRouter.serve(pageRoute({ handler: ssr.handler, base: "/" }), {
            disableLogger: true,
            disableListenLog: true,
          }).pipe(Layer.provideMerge(NodeHttpServer.layer(createPageServer, { port: 0, host: "127.0.0.1" })))
        )
        const address = Context.get(served, HttpServer.HttpServer).address
        assert.strictEqual(address._tag, "InetAddressV4")
        const port = address._tag === "UnixPathAddress" ? 0 : address.port
        const path = `/?wf=spend-approval&save=${token}`

        // A real client socket asks for the preview, then goes away while its process is starting.
        const dropped = httpRequest({ host: "127.0.0.1", port, path, agent: false })
        const outcome = new Promise<string>((resolve) => {
          dropped.on("response", (response) => resolve(`answered ${response.statusCode}`))
          dropped.on("error", (error) => resolve(`error ${error.message}`))
          dropped.on("close", () => resolve("closed"))
        })
        dropped.end()
        yield* Effect.promise(() => log.firstSpawn)
        dropped.destroy()
        assert.notMatch(yield* Effect.promise(() => outcome), /^answered/, "the client left before any answer")
        yield* until(() => log.exits.length === 1)
        assert.strictEqual(
          log.exits[0]?.signal,
          "SIGKILL",
          "the dropped request's process was killed, not left to answer"
        )
        assert.strictEqual(log.live, 0)

        // The same loopback server serves the next request: a fresh process, the woken frame in the HTML.
        const next = yield* loopbackGet(port, path)
        assert.strictEqual(next.status, 200)
        const step = review.view._tag === "Paused" ? review.view.frame.step : 0
        assert.include(next.body, `Restored · Step ${step}`)
        assert.strictEqual(log.spawns, 2)
        assert.strictEqual(log.exits[1]?.code, 0)
      }).pipe(Effect.scoped),
    { timeout: 120_000 }
  )

  it.live(
    "a genuine FRKSEAL1 save that allocates native buffers without end is refused for memory; the next preview is served",
    () =>
      Effect.gen(function* () {
        const { plain, token } = yield* sealedReview
        const hog = yield* sealedNativeHog
        assert.strictEqual(sealInfo(hog).magic, "FRKSEAL1")
        const { log, spawn } = watchedSpawn()
        const vm = yield* makeServerFlowVm({ spawn, concurrency: 1 })
        const before = process.memoryUsage()
        const refused = yield* Effect.flip(vm.initial("spend-approval", false, Option.some(hog)))
        // Refused for memory, by the process itself, before the deadline: not a timeout, a crash or a kill.
        assert.strictEqual(limitOf(refused), "memory", refused.message)
        // The buffer that would have crossed the 16 MiB budget was refused before it was allocated: the process's live
        // native memory never went over it.
        assertRefusedBeforeAllocating(refused.message, DefaultPreviewLimits.maxNativeBytes)
        assert.deepStrictEqual(log.exits[0], { index: 0, code: 0, signal: null })
        assert.isAtMost(log.stdoutBytes[0]!, DefaultPreviewLimits.maxReplyBytes)
        // The server never held the guest's buffers: its own native memory moved by far less than one of them.
        const after = process.memoryUsage()
        assert.isBelow(after.arrayBuffers - before.arrayBuffers, 4 * 1024 * 1024)
        // And the server answers the next save at once, in a fresh process.
        const next = yield* vm.initial("spend-approval", false, Option.some(token))
        assert.deepStrictEqual(next.root, plain.root)
        assert.strictEqual(log.spawns, 2)
        assert.strictEqual(log.exits[1]?.code, 0)
        assert.strictEqual(log.live, 0)
      }).pipe(Effect.scoped),
    { timeout: 120_000 }
  )

  for (const method of ["toReversed", "with"] as const) {
    it.live(
      `a genuine FRKSEAL1 save copying a 1 MiB buffer only through ${method}, 64 times, is refused before the copy that would cross the budget`,
      () =>
        Effect.gen(function* () {
          const { plain, token } = yield* sealedReview
          const hog = yield* sealedNativeCopyHog(method)
          assert.strictEqual(sealInfo(hog).magic, "FRKSEAL1")
          const { log, spawn } = watchedSpawn()
          const vm = yield* makeServerFlowVm({ spawn, concurrency: 1 })
          const refused = yield* Effect.flip(vm.initial("spend-approval", false, Option.some(hog)))
          assert.strictEqual(limitOf(refused), "memory", refused.message)
          // A copy of the 1 MiB seed, charged before it was made, and refused: the guest caught it and copied on, every
          // later copy was refused at once, and the process's memory never crossed the budget.
          const { requested } = assertRefusedBeforeAllocating(refused.message, DefaultPreviewLimits.maxNativeBytes)
          assert.strictEqual(requested, CopySeedBytes, "a copy of the 1 MiB seed was refused")
          assert.deepStrictEqual(log.exits[0], { index: 0, code: 0, signal: null })
          assert.isAtMost(log.stdoutBytes[0]!, DefaultPreviewLimits.maxReplyBytes)
          // A clean recovery: the next save is served at once, in a fresh process.
          const next = yield* vm.initial("spend-approval", false, Option.some(token))
          assert.deepStrictEqual(next.root, plain.root)
          assert.strictEqual(log.spawns, 2)
          assert.strictEqual(log.exits[1]?.code, 0)
          assert.strictEqual(log.live, 0)
        }).pipe(Effect.scoped),
      { timeout: 120_000 }
    )
  }

  it.live(
    "the control: under the same budget, the same sealed save copying its 1 MiB seed once, through toReversed or with, previews as a paused workflow that checked its copy",
    () =>
      Effect.gen(function* () {
        const { log, spawn } = watchedSpawn()
        // The default budget, which the 64-copy saves above are refused under.
        const vm = yield* makeServerFlowVm({ spawn, concurrency: 1 })
        assert.strictEqual(DefaultPreviewLimits.maxNativeBytes, 16 * 1024 * 1024)
        for (const method of ["toReversed", "with"] as const) {
          const once = yield* sealedNativeCopyHog(method, 1)
          assert.strictEqual(sealInfo(once).magic, "FRKSEAL1")
          // The preview succeeds: no limit and no VM error refused it (either would fail this `yield*`), so the 64-copy
          // saves' refusals are their repeated copies'. Its pause is the guest's own report: one copy, made and checked.
          const preview = yield* vm.initial("spend-approval", false, Option.some(once))
          assert.isTrue(preview.woken)
          assert.isNull(preview.audit)
          const view = preview.root.view
          assert.strictEqual(view._tag, "Paused")
          const frame = view._tag === "Paused" ? view.frame : undefined
          assert.strictEqual(frame?.askId, "copied")
          assert.deepStrictEqual(frame?.locals, { method, copied: 1, verified: true })
          assert.deepStrictEqual(frame?.metrics, { primary: 1, secondary: 1, status: "copied and verified" })
        }
        assert.strictEqual(log.spawns, 2)
        assert.deepStrictEqual(log.exits, [
          { index: 0, code: 0, signal: null },
          { index: 1, code: 0, signal: null },
        ])
        assert.strictEqual(log.live, 0)
      }).pipe(Effect.scoped),
    { timeout: 120_000 }
  )

  it.live(
    "at the smallest reply budget, the process's refusal still fits: 256 bytes on the wire at most",
    () =>
      Effect.gen(function* () {
        const { token } = yield* sealedReview
        const { log, spawn } = watchedSpawn()
        const vm = yield* makeServerFlowVm({ maxReplyBytes: MinPreviewReplyBytes, spawn })
        const over = yield* Effect.flip(vm.initial("spend-approval", true, Option.some(token)))
        assert.strictEqual(limitOf(over), "reply-bytes")
        assert.isAtMost(log.stdoutBytes[0]!, MinPreviewReplyBytes)
        assert.strictEqual(log.exits[0]?.code, 0)
        // A budget no refusal could fit in is refused when the VM is made, not at the first preview.
        const tooSmall = yield* Effect.exit(makeServerFlowVm({ maxReplyBytes: MinPreviewReplyBytes - 1, spawn }))
        assert.isTrue(Exit.hasDies(tooSmall))
        assert.strictEqual(log.spawns, 1)
      }).pipe(Effect.scoped),
    { timeout: 120_000 }
  )
})

describe("NativeMemoryBudget", () => {
  // Every test here installs the budget in this process, runs synchronously and uninstalls it before it asserts, so
  // nothing else in the process runs (or allocates) under it.
  const MiB = 1024 * 1024
  const noBreach = () => {}

  /** Calls a method the ES2023 lib doesn't declare (`transfer`, `fromBase64`, …) by name. */
  const invoke = (target: object, key: string, ...args: Array<unknown>): unknown =>
    Reflect.apply(Reflect.get(target, key) as (...args: Array<unknown>) => unknown, target, args)

  /**
   * Every host allocator the ForkScript VM's `bytes` and `buffer` modules can reach (and every other typed array's and
   * `SharedArrayBuffer`'s), with the bytes the budget charges for it, over sources made before the budget is installed.
   */
  const allocators = () => {
    const bytes = new Uint8Array(1024)
    const buffer = Buffer.alloc(1024)
    const [sliced, moved, fixed, viewed, floats] = [0, 1, 2, 3, 4].map(() => new ArrayBuffer(1024)) as [
      ArrayBuffer,
      ArrayBuffer,
      ArrayBuffer,
      ArrayBuffer,
      ArrayBuffer,
    ]
    const shared = new SharedArrayBuffer(1024)
    const table: ReadonlyArray<readonly [name: string, bytes: number, allocate: () => unknown]> = [
      ["new ArrayBuffer", 1024, () => new ArrayBuffer(1024)],
      ["ArrayBuffer.prototype.slice", 512, () => sliced.slice(0, 512)],
      ["ArrayBuffer.prototype.transfer", 1024, () => invoke(moved, "transfer")],
      ["ArrayBuffer.prototype.transferToFixedLength", 256, () => invoke(fixed, "transferToFixedLength", 256)],
      ["new Uint8Array(length)", 1024, () => new Uint8Array(1024)],
      ["new Uint8Array(typed array)", 1024, () => new Uint8Array(bytes)],
      ["new Uint8Array(iterable)", 3, () => new Uint8Array(new Set([1, 2, 3]))],
      ["new Uint8Array(ArrayBuffer), a free view", 0, () => new Uint8Array(viewed)],
      ["Uint8Array.from", 3, () => Uint8Array.from([1, 2, 3])],
      ["Uint8Array.from(iterable)", 3, () => Uint8Array.from(new Set([1, 2, 3]))],
      ["Uint8Array.of", 3, () => Uint8Array.of(1, 2, 3)],
      ["Uint8Array.fromBase64", 3, () => invoke(Uint8Array, "fromBase64", "AAAA")],
      ["Uint8Array.fromHex", 2, () => invoke(Uint8Array, "fromHex", "0000")],
      ["new Uint32Array(length)", 1024, () => new Uint32Array(256)],
      ["new Float64Array(typed array)", 8 * 1024, () => new Float64Array(bytes)],
      ["new Int16Array(iterable)", 6, () => new Int16Array(new Set([1, 2, 3]))],
      ["new Float64Array(ArrayBuffer), a free view", 0, () => new Float64Array(floats)],
      ["Uint32Array.from", 12, () => Uint32Array.from([1, 2, 3])],
      ["Float32Array.from(iterable)", 12, () => Float32Array.from(new Set([1, 2, 3]))],
      ["BigInt64Array.of", 16, () => BigInt64Array.of(BigInt(1), BigInt(2))],
      ["new SharedArrayBuffer", 1024, () => new SharedArrayBuffer(1024)],
      ["SharedArrayBuffer.prototype.slice", 512, () => shared.slice(0, 512)],
      ["%TypedArray%.prototype.slice", 512, () => bytes.slice(0, 512)],
      ["%TypedArray%.prototype.map", 1024, () => bytes.map((byte) => byte)],
      ["%TypedArray%.prototype.filter", 1024, () => bytes.filter(() => true)],
      ["%TypedArray%.prototype.toReversed", 1024, () => bytes.toReversed()],
      ["%TypedArray%.prototype.toSorted", 1024, () => bytes.toSorted()],
      ["%TypedArray%.prototype.with", 1024, () => bytes.with(0, 1)],
      ["Buffer.alloc", 1024, () => Buffer.alloc(1024)],
      ["Buffer.allocUnsafe", 1024, () => Buffer.allocUnsafe(1024)],
      [
        "Buffer.allocUnsafe, aligned (its alignment charged too)",
        1024 + 64,
        () => invoke(Buffer, "allocUnsafe", 1024, 64),
      ],
      ["Buffer.allocUnsafeSlow", 1024, () => Buffer.allocUnsafeSlow(1024)],
      ["Buffer.from(string)", 6, () => Buffer.from("h\u00e9llo")],
      ["Buffer.from(string, hex), trimmed to what decodes", 1, () => Buffer.from("zz", "hex")],
      ["Buffer.from(typed array)", 1024, () => Buffer.from(bytes)],
      ["Buffer.from(array)", 3, () => Buffer.from([1, 2, 3])],
      ["Buffer.from(ArrayBuffer), a free view", 0, () => Buffer.from(viewed)],
      ["Buffer.of", 2, () => Buffer.of(1, 2)],
      ["Buffer.concat", 2048, () => Buffer.concat([buffer, buffer])],
      ["Buffer.copyBytesFrom", 100, () => Buffer.copyBytesFrom(bytes, 0, 100)],
      ["TextEncoder.prototype.encode", 9, () => new TextEncoder().encode("abc")],
    ]
    return table
  }

  it("measures live native memory as external memory alone, so each backing store counts once", () => {
    const before = liveNativeBytes()
    const held = new ArrayBuffer(MiB)
    const grew = liveNativeBytes() - before
    assert.strictEqual(held.byteLength, MiB)
    // Adding `arrayBuffers` to `external` would count this megabyte twice.
    assert.isBelow(grew, 1.5 * MiB)
  })

  it("charges every allocator exactly once, by what it would allocate, before it runs", () => {
    const table = allocators()
    const budget = installNativeMemoryBudget(liveNativeBytes() + 64 * MiB, noBreach)
    const charged: Array<readonly [string, number]> = []
    try {
      for (const [name, , allocate] of table) {
        const before = budget.allocated()
        allocate()
        charged.push([name, budget.allocated() - before])
      }
    } finally {
      budget.uninstall()
    }
    assert.deepStrictEqual(
      charged,
      table.map(([name, bytes]) => [name, bytes] as const)
    )
    assert.isUndefined(budget.breach())
  })

  it("refuses the toReversed or with copy that would cross the budget before it is made; live memory never crosses", () => {
    const maxNativeBytes = liveNativeBytes() + 6 * MiB
    const kept: Array<Uint8Array> = []
    let refused: unknown
    let peak = 0
    const budget = installNativeMemoryBudget(maxNativeBytes, noBreach)
    try {
      const seed = new Uint8Array(MiB)
      for (let copy = 0; copy < 64 && refused === undefined; copy++) {
        try {
          kept.push(copy % 2 === 0 ? seed.toReversed() : seed.with(0, copy))
        } catch (error) {
          refused = error
        }
        peak = Math.max(peak, liveNativeBytes())
      }
    } finally {
      budget.uninstall()
    }
    assert.instanceOf(refused, NativeMemoryLimitError)
    const error = refused as NativeMemoryLimitError
    assert.strictEqual(error.requested, MiB, "a copy, charged its receiver's whole size")
    const { requested, used } = assertRefusedBeforeAllocating(error.message, maxNativeBytes)
    assert.strictEqual(requested, MiB)
    assert.strictEqual(used, error.used)
    assert.isAtMost(peak, maxNativeBytes, "the live total never crossed the budget")
    // The control: the seed and its first copies fit, so the refusal is the repeated copies'.
    assert.isAtLeast(kept.length, 2)
    assert.isBelow(kept.length, 64)
    assert.strictEqual(budget.breach(), refused)
  })

  /** Every typed array constructor this runtime has, by name, with an item of its element type. */
  type AnyTypedArrayConstructor = {
    new (length: number): { readonly length: number; readonly byteLength: number }
    from(items: ArrayLike<unknown>): { readonly byteLength: number }
    of(...items: Array<unknown>): { readonly byteLength: number }
    readonly BYTES_PER_ELEMENT: number
  }
  const typedArrays = () =>
    [
      "Int8Array",
      "Uint8Array",
      "Uint8ClampedArray",
      "Int16Array",
      "Uint16Array",
      "Int32Array",
      "Uint32Array",
      "Float16Array",
      "Float32Array",
      "Float64Array",
      "BigInt64Array",
      "BigUint64Array",
    ].flatMap((name) => {
      const constructor: unknown = Reflect.get(globalThis, name)
      return typeof constructor === "function"
        ? [[name, constructor as AnyTypedArrayConstructor, name.startsWith("Big") ? BigInt(1) : 1] as const]
        : []
    })

  it("charges every typed array constructor and SharedArrayBuffer by element size before it allocates, refuses one at the budget, and puts them all back", () => {
    const headroom = 64 * 1024
    const all = typedArrays()
    assert.includeMembers(
      all.map(([name]) => name),
      ["Int8Array", "Uint32Array", "Float64Array", "BigUint64Array"]
    )
    for (const [name, Original, item] of all) {
      const size = Original.BYTES_PER_ELEMENT
      const maxNativeBytes = liveNativeBytes() + headroom
      const charged: Array<number> = []
      let patched = false
      let refused: unknown
      const budget = installNativeMemoryBudget(maxNativeBytes, noBreach)
      try {
        const Charged = Reflect.get(globalThis, name) as AnyTypedArrayConstructor
        patched = Charged !== Original
        for (const allocate of [
          () => new Charged(256),
          () => Charged.from([item, item, item]),
          () => Charged.of(item, item),
        ]) {
          const before = budget.allocated()
          allocate()
          charged.push(budget.allocated() - before)
        }
        // 64 Mi elements: at least 64 MiB, far past the headroom whatever the element size (and whatever a collection
        // might free meanwhile).
        try {
          new Charged(64 * MiB)
        } catch (error) {
          refused = error
        }
      } finally {
        budget.uninstall()
      }
      assert.isTrue(patched, `${name} was patched while installed`)
      assert.deepStrictEqual(charged, [256 * size, 3 * size, 2 * size], `${name} charged once, at ${size} bytes each`)
      assert.instanceOf(refused, NativeMemoryLimitError, name)
      assert.strictEqual((refused as NativeMemoryLimitError).requested, 64 * MiB * size, name)
      assertRefusedBeforeAllocating((refused as NativeMemoryLimitError).message, maxNativeBytes)
      assert.strictEqual(budget.breach(), refused)
      // Uninstalled: the original constructor again, uncharged.
      assert.strictEqual(Reflect.get(globalThis, name), Original, `${name} is put back`)
      assert.strictEqual(new Original(256).byteLength, 256 * size)
    }

    const OriginalShared = globalThis.SharedArrayBuffer
    const maxNativeBytes = liveNativeBytes() + headroom
    const charged: Array<number> = []
    let refused: unknown
    const budget = installNativeMemoryBudget(maxNativeBytes, noBreach)
    try {
      assert.notStrictEqual(globalThis.SharedArrayBuffer, OriginalShared)
      for (const allocate of [
        () => new SharedArrayBuffer(1024),
        // A growable one is charged what it may grow to.
        () => Reflect.construct(SharedArrayBuffer, [16, { maxByteLength: 4096 }]),
      ]) {
        const before = budget.allocated()
        allocate()
        charged.push(budget.allocated() - before)
      }
      try {
        new SharedArrayBuffer(64 * MiB)
      } catch (error) {
        refused = error
      }
    } finally {
      budget.uninstall()
    }
    assert.deepStrictEqual(charged, [1024, 4096])
    assert.instanceOf(refused, NativeMemoryLimitError)
    assert.strictEqual((refused as NativeMemoryLimitError).requested, 64 * MiB)
    assertRefusedBeforeAllocating((refused as NativeMemoryLimitError).message, maxNativeBytes)
    assert.strictEqual(globalThis.SharedArrayBuffer, OriginalShared)
    assert.strictEqual(new SharedArrayBuffer(1024).byteLength, 1024)
  })

  it("Buffer.from(string) right up to a tight budget never lets Node refill its pool past it: each buffer is its own", () => {
    // Under half a pool, Node would cut each from its shared pool, and refill that with a whole `Buffer.poolSize` slab
    // once it ran out: twice the headroom here.
    const text = "x".repeat(1024)
    assert.isBelow(text.length, Buffer.poolSize >>> 1)
    const maxNativeBytes = liveNativeBytes() + Buffer.poolSize / 2
    const made: Array<Buffer> = []
    let refused: unknown
    let peak = 0
    const budget = installNativeMemoryBudget(maxNativeBytes, noBreach)
    try {
      // Bounded by the budget itself; the bound here only stops a broken one.
      for (let attempt = 0; attempt < (64 * MiB) / text.length && refused === undefined; attempt++) {
        try {
          made.push(Buffer.from(text))
        } catch (error) {
          refused = error
        }
        peak = Math.max(peak, liveNativeBytes())
      }
    } finally {
      budget.uninstall()
    }
    assert.instanceOf(refused, NativeMemoryLimitError)
    const { requested } = assertRefusedBeforeAllocating((refused as NativeMemoryLimitError).message, maxNativeBytes)
    assert.strictEqual(requested, text.length)
    assert.isAtMost(peak, maxNativeBytes, "no pool refill took the live total past the budget")
    assert.isAtLeast(made.length, Math.floor(Buffer.poolSize / 2 / text.length) - 2)
    for (const buffer of made) {
      // Its own backing store, exactly its size: not a slice of the pool.
      assert.strictEqual(buffer.byteOffset, 0)
      assert.strictEqual(buffer.buffer.byteLength, text.length)
      assert.strictEqual(buffer.toString("latin1"), text)
    }
  })

  it("every Buffer allocator makes what Node makes, unpooled, and refuses what Node refuses", () => {
    const a = Buffer.from([1, 2, 3])
    const b = Buffer.from([4, 5])
    const cases: ReadonlyArray<readonly [name: string, allocate: () => unknown]> = [
      ["from(utf8)", () => Buffer.from("h\u00e9llo w\u00f6rld")],
      ["from(empty)", () => Buffer.from("")],
      ["from(hex)", () => Buffer.from("68656c6c6f", "hex")],
      ["from(hex), partly invalid", () => Buffer.from("6865zz6c", "hex")],
      ["from(base64)", () => Buffer.from("aGVsbG8=", "base64")],
      ["from(base64url)", () => Buffer.from("aGVsbG8", "base64url")],
      ["from(latin1)", () => Buffer.from("h\u00e9llo", "latin1")],
      ["from(utf16le)", () => Buffer.from("h\u00e9", "utf16le")],
      ["from(string, unknown encoding)", () => invoke(Buffer, "from", "x", "nope")],
      ["from(array)", () => Buffer.from([1, 256, -1, 3.7])],
      ["from(Uint16Array), element by element", () => invoke(Buffer, "from", new Uint16Array([1, 513]))],
      ["from(array-like)", () => invoke(Buffer, "from", { length: 3, 0: 7, 2: 9 })],
      ["from({ type: Buffer, data })", () => invoke(Buffer, "from", { type: "Buffer", data: [4, 5] })],
      ["from(String object)", () => invoke(Buffer, "from", new String("text"))],
      ["from(toPrimitive)", () => invoke(Buffer, "from", { [Symbol.toPrimitive]: () => "prim" })],
      ["from(number)", () => invoke(Buffer, "from", 5)],
      ["from(plain object)", () => invoke(Buffer, "from", {})],
      ["alloc", () => Buffer.alloc(5)],
      ["alloc(fill)", () => Buffer.alloc(5, "ab")],
      ["alloc(fill, hex)", () => Buffer.alloc(4, "6869", "hex")],
      ["alloc(number fill)", () => Buffer.alloc(3, 7)],
      ["alloc(-1)", () => Buffer.alloc(-1)],
      ["allocUnsafe, its length", () => Buffer.allocUnsafe(100).length],
      ["of", () => Buffer.of(1, 2, 300)],
      ["concat", () => Buffer.concat([a, b])],
      ["concat, cut short", () => Buffer.concat([a, b], 4)],
      ["concat, zero-filled past its items", () => Buffer.concat([a], 6)],
      ["concat([])", () => Buffer.concat([])],
      ["concat(not an array)", () => invoke(Buffer, "concat", "x")],
      ["concat([not a Uint8Array])", () => invoke(Buffer, "concat", [a, [1]])],
      ["concat(bad length)", () => invoke(Buffer, "concat", [a], -1)],
      ["copyBytesFrom", () => Buffer.copyBytesFrom(new Uint16Array([1, 2, 3]), 1, 1)],
      ["copyBytesFrom, offset past the end", () => Buffer.copyBytesFrom(new Uint8Array(4), 9)],
      ["copyBytesFrom(not a typed array)", () => invoke(Buffer, "copyBytesFrom", [1])],
      ["copyBytesFrom(bad offset)", () => invoke(Buffer, "copyBytesFrom", new Uint8Array(4), -1)],
    ]
    /** What a case made (its bytes), or what Node refused it with (its error's code). */
    const outcome = (allocate: () => unknown) => {
      try {
        const made = allocate()
        return Buffer.isBuffer(made) ? { bytes: [...made] } : { value: made }
      } catch (error) {
        return { refused: (error as { readonly code?: unknown }).code ?? String(error) }
      }
    }
    const expected = cases.map(([name, allocate]) => [name, outcome(allocate)] as const)
    const pooled: Array<string> = []
    const budget = installNativeMemoryBudget(liveNativeBytes() + 64 * MiB, noBreach)
    let actual: ReadonlyArray<readonly [string, ReturnType<typeof outcome>]>
    try {
      actual = cases.map(([name, allocate]) => {
        const made = (() => {
          try {
            return allocate()
          } catch {
            return undefined
          }
        })()
        // Each non-empty buffer made under the budget has a backing store of its own, at its start and about its size
        // (a trimmed base64 or hex decode keeps what it measured): never a slice of Node's pool.
        if (
          Buffer.isBuffer(made) &&
          made.length > 0 &&
          (made.byteOffset !== 0 || made.buffer.byteLength >= Buffer.poolSize >>> 1)
        ) {
          pooled.push(name)
        }
        return [name, outcome(allocate)] as const
      })
    } finally {
      budget.uninstall()
    }
    assert.deepStrictEqual(actual, expected)
    assert.deepStrictEqual(pooled, [])
    assert.isUndefined(budget.breach())
    assert.deepStrictEqual(
      expected.filter(([, result]) => "refused" in result).map(([name]) => name),
      [
        "from(string, unknown encoding)",
        "from(number)",
        "from(plain object)",
        "alloc(-1)",
        "concat(not an array)",
        "concat([not a Uint8Array])",
        "concat(bad length)",
        "copyBytesFrom(not a typed array)",
        "copyBytesFrom(bad offset)",
      ]
    )
  })

  /** A number whose `valueOf` answers `first` the first time it is asked and `then` every later time, and its asks. */
  const shifting = (first: number, then: number) => {
    const asked = { times: 0 }
    const value = { valueOf: () => (asked.times++ === 0 ? first : then) } as unknown as number
    return { asked, value }
  }

  it("every length, offset, maxByteLength and string a guest passes is converted once, and the native call is given what was charged", () => {
    const big = 64 * MiB
    const [sliced, moved, fixed, viewed] = [0, 1, 2, 3].map(() => new ArrayBuffer(1024)) as [
      ArrayBuffer,
      ArrayBuffer,
      ArrayBuffer,
      ArrayBuffer,
    ]
    const shared = new SharedArrayBuffer(1024)
    const bytes = new Uint8Array(1024)
    /** Each case: what it charges, what it makes (its bytes, or a growable buffer's `maxByteLength`), its asks. */
    const cases: ReadonlyArray<
      readonly [name: string, charged: number, made: number, run: () => readonly [number, number]]
    > = [
      [
        "new ArrayBuffer(length)",
        1024,
        1024,
        () => {
          const length = shifting(1024, big)
          return [new ArrayBuffer(length.value).byteLength, length.asked.times]
        },
      ],
      [
        "new ArrayBuffer(length, { maxByteLength })",
        4096,
        4096,
        () => {
          const max = shifting(4096, big)
          return [Reflect.construct(ArrayBuffer, [16, { maxByteLength: max.value }]).maxByteLength, max.asked.times]
        },
      ],
      [
        "new SharedArrayBuffer(length)",
        1024,
        1024,
        () => {
          const length = shifting(1024, big)
          return [new SharedArrayBuffer(length.value).byteLength, length.asked.times]
        },
      ],
      [
        "new SharedArrayBuffer(length, { maxByteLength })",
        4096,
        4096,
        () => {
          const max = shifting(4096, big)
          return [
            Reflect.construct(SharedArrayBuffer, [16, { maxByteLength: max.value }]).maxByteLength,
            max.asked.times,
          ]
        },
      ],
      [
        "new SharedArrayBuffer(length, { get maxByteLength })",
        4096,
        4096,
        () => {
          let reads = 0
          const options = {
            get maxByteLength() {
              return reads++ === 0 ? 4096 : big
            },
          }
          return [Reflect.construct(SharedArrayBuffer, [16, options]).maxByteLength, reads]
        },
      ],
      [
        "ArrayBuffer.prototype.slice",
        512,
        512,
        () => {
          const end = shifting(512, 1024)
          return [sliced.slice(0, end.value).byteLength, end.asked.times]
        },
      ],
      [
        "SharedArrayBuffer.prototype.slice",
        512,
        512,
        () => {
          const end = shifting(512, 1024)
          return [shared.slice(0, end.value).byteLength, end.asked.times]
        },
      ],
      [
        "ArrayBuffer.prototype.transfer",
        256,
        256,
        () => {
          const length = shifting(256, big)
          return [(invoke(moved, "transfer", length.value) as ArrayBuffer).byteLength, length.asked.times]
        },
      ],
      [
        "ArrayBuffer.prototype.transferToFixedLength",
        256,
        256,
        () => {
          const length = shifting(256, big)
          return [(invoke(fixed, "transferToFixedLength", length.value) as ArrayBuffer).byteLength, length.asked.times]
        },
      ],
      [
        "new Uint8Array(ArrayBuffer, offset, length), a free view",
        0,
        256,
        () => {
          const length = shifting(256, 1024)
          return [new Uint8Array(viewed, 0, length.value).byteLength, length.asked.times]
        },
      ],
      [
        "%TypedArray%.prototype.slice",
        100,
        100,
        () => {
          const end = shifting(100, 1024)
          return [bytes.slice(0, end.value).byteLength, end.asked.times]
        },
      ],
      [
        "TextEncoder.prototype.encode",
        9,
        3,
        () => {
          let asked = 0
          const text = { toString: () => (asked++ === 0 ? "abc" : "x".repeat(4096)) } as unknown as string
          return [new TextEncoder().encode(text).byteLength, asked]
        },
      ],
    ]
    const results: Array<readonly [string, number, number, number]> = []
    const budget = installNativeMemoryBudget(liveNativeBytes() + 4 * MiB, noBreach)
    try {
      for (const [name, , , run] of cases) {
        const before = budget.allocated()
        const [made, asked] = run()
        results.push([name, budget.allocated() - before, made, asked])
      }
    } finally {
      budget.uninstall()
    }
    assert.deepStrictEqual(
      results,
      cases.map(([name, charged, made]) => [name, charged, made, 1] as const)
    )
    assert.isUndefined(budget.breach())
  })

  it("new Uint8Array and Uint8Array.from read their source once and charge what they read: a length that grows when read again, or an iterator that outruns its array's length, is never allocated past the charge", () => {
    /** An array-like whose `length` is `first` when first read, then `then`. */
    const growing = (first: number, then: number) => {
      let reads = 0
      return {
        get length() {
          return reads++ === 0 ? first : then
        },
      } as unknown as ArrayLike<number>
    }
    /** An array of one item whose own iterator yields `count`. */
    const outrunning = (count: number) =>
      Object.assign([1], {
        *[Symbol.iterator]() {
          for (let index = 0; index < count; index++) yield 1
        },
      })
    const made: Array<readonly [string, number, number]> = []
    const budget = installNativeMemoryBudget(liveNativeBytes() + MiB, noBreach)
    try {
      for (const [name, make] of [
        ["new Uint8Array(growing length)", () => new Uint8Array(growing(4, 64 * MiB))],
        ["Uint8Array.from(growing length)", () => Uint8Array.from(growing(4, 64 * MiB))],
        ["new Uint8Array(iterator past its length)", () => new Uint8Array(outrunning(16))],
        ["Uint8Array.from(iterator past its length)", () => Uint8Array.from(outrunning(16))],
      ] as const) {
        const before = budget.allocated()
        const out = make()
        made.push([name, budget.allocated() - before, out.byteLength])
      }
    } finally {
      budget.uninstall()
    }
    assert.deepStrictEqual(made, [
      ["new Uint8Array(growing length)", 4, 4],
      ["Uint8Array.from(growing length)", 4, 4],
      ["new Uint8Array(iterator past its length)", 16, 16],
      ["Uint8Array.from(iterator past its length)", 16, 16],
    ])
    assert.isUndefined(budget.breach())

    // An iterator yielding four times the budget past an array of one: refused as it is read, before it could be
    // copied. Each reader under a budget of its own, so each is refused partway by its own reading, not by a breach
    // the other left behind.
    for (const [name, make] of [
      ["new Uint8Array", () => new Uint8Array(outrunning(4 * MiB))],
      ["Uint8Array.from", () => Uint8Array.from(outrunning(4 * MiB))],
    ] as const) {
      const maxNativeBytes = liveNativeBytes() + MiB
      let refused: unknown
      let peak = 0
      const own = installNativeMemoryBudget(maxNativeBytes, noBreach)
      try {
        make()
      } catch (error) {
        refused = error
      } finally {
        peak = liveNativeBytes()
        own.uninstall()
      }
      assert.instanceOf(refused, NativeMemoryLimitError, name)
      const { requested } = assertRefusedBeforeAllocating((refused as NativeMemoryLimitError).message, maxNativeBytes)
      assert.isBelow(
        requested,
        2 * MiB,
        `${name}: refused at the first item past the budget, not at the end of the source`
      )
      assert.strictEqual(own.breach(), refused, `${name}: its own refusal is its scope's breach`)
      assert.strictEqual(own.allocated(), 0, `${name}: nothing was allocated`)
      assert.isAtMost(peak, maxNativeBytes, `${name}: the live total never crossed the budget`)
    }
  })

  it("Buffer.from copies a typed array by its brand, at its intrinsic length: an own length getter, throwing or lying, is never asked", () => {
    let asked = 0
    const throwing = new Uint8Array([1, 2, 3])
    Object.defineProperty(throwing, "length", {
      get: () => {
        asked++
        throw new Error("a spoofed length")
      },
    })
    const lying = new Uint16Array([258, 4])
    Object.defineProperty(lying, "length", {
      get: () => {
        asked++
        return 64 * MiB
      },
    })
    const results: Array<Buffer> = []
    const budget = installNativeMemoryBudget(liveNativeBytes() + 4 * MiB, noBreach)
    try {
      results.push(invoke(Buffer, "from", throwing) as Buffer, invoke(Buffer, "from", lying) as Buffer)
    } finally {
      budget.uninstall()
    }
    assert.strictEqual(asked, 0)
    // Their true elements, converted to bytes as Node converts them (258 is 2 mod 256), and charged at their true length.
    assert.deepStrictEqual(
      results.map((buffer) => [...buffer]),
      [
        [1, 2, 3],
        [2, 4],
      ]
    )
    assert.strictEqual(budget.allocated(), 5)
    assert.isUndefined(budget.breach())
  })

  it("an array-like is copied against the budget item by item: an item getter that takes the headroom stops the copy before the next item is read", () => {
    for (const [name, copy] of [
      ["new Uint8Array", (source: ArrayLike<number>) => new Uint8Array(source)],
      ["Buffer.from", (source: ArrayLike<number>) => invoke(Buffer, "from", source)],
    ] as const) {
      // A copy of 600,000 bytes fits a budget of 1 MiB, until item 0's getter allocates 600 KiB of its own.
      const length = 600_000
      const maxNativeBytes = liveNativeBytes() + MiB
      const kept: Array<ArrayBuffer> = []
      let reads = 0
      const source = new Proxy({} as ArrayLike<number>, {
        get: (target, key, receiver) => {
          if (key === "length") return length
          if (typeof key === "string" && /^\d+$/.test(key)) {
            reads++
            if (key === "0") kept.push(new ArrayBuffer(600 * 1024))
            return 1
          }
          return Reflect.get(target, key, receiver)
        },
      })
      let refused: unknown
      const budget = installNativeMemoryBudget(maxNativeBytes, noBreach)
      try {
        copy(source)
      } catch (error) {
        refused = error
      } finally {
        budget.uninstall()
      }
      assert.instanceOf(refused, NativeMemoryLimitError, name)
      const { requested } = assertRefusedBeforeAllocating((refused as NativeMemoryLimitError).message, maxNativeBytes)
      assert.strictEqual(requested, length, `${name}: the whole copy, admitted again after item 0`)
      assert.strictEqual(reads, 1, `${name}: no item after the getter that took the headroom was read`)
      assert.strictEqual(budget.allocated(), 600 * 1024, `${name}: only the getter's own buffer was allocated`)
      assert.strictEqual(kept.length, 1)
    }
  })

  it("Uint8Array.from over an array-like reads, maps and writes each item in turn, as the native method does: a mapFn that changes the next item is seen", () => {
    const run = () => {
      const source: { length: number; [index: number]: number } = { length: 3, 0: 1, 1: 2, 2: 3 }
      return [
        ...Uint8Array.from(source, (value: number, index: number) => {
          source[index + 1] = 100 + index
          return value
        }),
      ]
    }
    const native = run()
    const budget = installNativeMemoryBudget(liveNativeBytes() + 4 * MiB, noBreach)
    let budgeted: Array<number>
    try {
      budgeted = run()
    } finally {
      budget.uninstall()
    }
    assert.deepStrictEqual(native, [1, 100, 101])
    assert.deepStrictEqual(budgeted, native)
    assert.strictEqual(budget.allocated(), 3)
  })

  it("Buffer.from reads an array-like once: one whose length shrinks when read again comes back whole, every byte written", () => {
    let reads = 0
    const shrinking = {
      get length() {
        return reads++ === 0 ? 4096 : 1
      },
      0: 7,
    }
    let dataReads = 0
    const data = new Proxy([7, 8], {
      get: (target, key, receiver) =>
        key === "length" ? (dataReads++ === 0 ? 4096 : 2) : Reflect.get(target, key, receiver),
    })
    const results: Array<Buffer> = []
    const budget = installNativeMemoryBudget(liveNativeBytes() + 4 * MiB, noBreach)
    try {
      results.push(invoke(Buffer, "from", shrinking) as Buffer)
      results.push(invoke(Buffer, "from", { type: "Buffer", data }) as Buffer)
    } finally {
      budget.uninstall()
    }
    assert.strictEqual(reads, 1)
    assert.strictEqual(dataReads, 1)
    const [fromShrinking, fromData] = results as [Buffer, Buffer]
    assert.strictEqual(fromShrinking.length, 4096)
    assert.strictEqual(fromData.length, 4096)
    // Each byte is the item read at its index (missing ones are 0): none is memory the allocation left uninitialized.
    assert.isTrue(fromShrinking.every((byte, index) => byte === (index === 0 ? 7 : 0)))
    assert.isTrue(fromData.every((byte, index) => byte === (index === 0 ? 7 : index === 1 ? 8 : 0)))
    assert.strictEqual(budget.allocated(), 2 * 4096)
  })

  it("Buffer.concat reads each item once and refuses an invalid one itself: never falling through to Node's pooled concat", () => {
    const valid = Buffer.from([1, 2, 3])
    let reads = 0
    const list: Array<unknown> = [valid, valid]
    // Invalid when read, valid if read again: Node's own concat, reading it again, would copy it into a pooled buffer.
    Object.defineProperty(list, 1, { get: () => (reads++ === 0 ? "not bytes" : valid) })
    let refused: unknown
    const budget = installNativeMemoryBudget(liveNativeBytes() + 4 * MiB, noBreach)
    try {
      invoke(Buffer, "concat", list)
    } catch (error) {
      refused = error
    } finally {
      budget.uninstall()
    }
    assert.instanceOf(refused, TypeError)
    assert.strictEqual((refused as { readonly code?: unknown }).code, "ERR_INVALID_ARG_TYPE")
    assert.match(
      (refused as TypeError).message,
      /^The "list\[1\]" argument must be an instance of Buffer or Uint8Array\./
    )
    assert.strictEqual(reads, 1)
    assert.strictEqual(budget.allocated(), 0)
    assert.isUndefined(budget.breach())
  })

  it("once breached, every allocator refuses at once, a free view included; uninstalled, they all run again", () => {
    const table = allocators()
    const breaches: Array<NativeMemoryLimitError> = []
    let first: unknown
    const refusals: Array<readonly [string, boolean]> = []
    const budget = installNativeMemoryBudget(liveNativeBytes() + MiB, (error) => breaches.push(error))
    try {
      try {
        new Uint8Array(2 * MiB).fill(1)
      } catch (error) {
        first = error
      }
      for (const [name, , allocate] of table) {
        try {
          allocate()
          refusals.push([name, false])
        } catch (error) {
          refusals.push([name, error === first])
        }
      }
    } finally {
      budget.uninstall()
    }
    assert.instanceOf(first, NativeMemoryLimitError)
    const firstRefusal = first as NativeMemoryLimitError
    assertRefusedBeforeAllocating(firstRefusal.message, firstRefusal.maxNativeBytes)
    assert.deepStrictEqual(
      refusals,
      table.map(([name]) => [name, true] as const)
    )
    assert.strictEqual(budget.breach(), first)
    // No slice was yielded while it was installed, so the breach was never handed on.
    assert.deepStrictEqual(breaches, [])
    for (const [, , allocate] of allocators()) allocate()
  })
})

describe("PreviewProtocol", () => {
  const decodeReplyLine = (line: string) => Schema.decodeSync(PreviewReplyJson)(line.trimEnd())
  const utf8 = (line: string) => Buffer.byteLength(line, "utf8")

  it("a refusal fits the smallest reply budget, whatever its message and byte count", () => {
    for (const reason of ["reply-size", "memory"] as const) {
      for (const message of ["", "x".repeat(10_000), "€".repeat(4_000), "🧨".repeat(3_000)]) {
        const line = limitExceededLine(reason, Number.MAX_SAFE_INTEGER, message, MinPreviewReplyBytes)
        assert.isAtMost(utf8(line), MinPreviewReplyBytes)
        assert.isTrue(line.endsWith("\n"))
        const reply = decodeReplyLine(line)
        assert.strictEqual(reply._tag, "LimitExceeded")
      }
    }
    // A message that fits is kept whole.
    const whole = limitExceededLine("memory", 1, "over", MinPreviewReplyBytes)
    assert.deepStrictEqual(decodeReplyLine(whole), {
      _tag: "LimitExceeded",
      reason: "memory",
      bytes: 1,
      message: "over",
    })
  })

  it.prop(
    "for every schema-valid reply budget, an oversized answer becomes a refusal within it",
    {
      maxReplyBytes: Schema.Int.check(Schema.isBetween({ minimum: MinPreviewReplyBytes, maximum: 4096 })),
      filler: Schema.String,
    },
    ({ filler, maxReplyBytes }) => {
      const error = new FlowVmError({ message: `${filler}${"y".repeat(8192)}` })
      const line = boundedReplyLine({ _tag: "Refused", error }, maxReplyBytes)
      assert.isAtMost(utf8(line), maxReplyBytes)
      const reply = decodeReplyLine(line)
      assert.strictEqual(reply._tag, "LimitExceeded")
      if (reply._tag === "LimitExceeded") assert.strictEqual(reply.reason, "reply-size")
    }
  )
})

/** Waits, in real time, until `check` holds (at most 10 seconds). */
const until = (check: () => boolean) =>
  Effect.promise(async () => {
    for (let tries = 0; tries < 400 && !check(); tries++) await new Promise((resolve) => setTimeout(resolve, 25))
  })
