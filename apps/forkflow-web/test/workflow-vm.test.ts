import { NodeHttpServer } from "@effect/platform-node"
import { assert, describe, it, layer } from "@effect/vitest"
import { makeGuestRuntime } from "@forkscript-website/forkscript-runtime"
import {
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Function as Fn,
  Layer,
  Option,
  Result,
  Schema,
  Predicate,
} from "effect"
import { Base64Url } from "effect/encoding"
import { HttpRouter, HttpServer } from "effect/http"

import { categoryOf, extremesOf, invariantInfo, Workflows } from "#domain/catalog"
import { FlowVmError, InitialStateSchema, NodeIdSchema, WorkflowIds } from "#domain/flow"
import type { FlowFailure, FlowNode, InitialState, WorkflowId } from "#domain/flow"
import { parseSaveLink, saveHash, saveSearch, SealTokenSchema, sealInfo } from "#domain/seal-token"

import { serverPages } from "../src/server-pages.ts"
import { createPageServer, pageRoute } from "../src/server-routes.ts"
import { FlowVm } from "../src/services/flow-vm.ts"
import { ContinuationKey } from "../src/services/inline-flow-vm.ts"
import {
  boundedReplyLine,
  limitExceededLine,
  MinPreviewReplyBytes,
  PreviewReplyJson,
  PreviewReplySchema,
} from "../src/services/preview-protocol.ts"
import { DefaultPreviewLimits, layerServerWith, makeServerFlowVm } from "../src/services/server-flow-vm.ts"
import {
  installNativeMemoryBudget,
  liveNativeBytes,
  NativeMemoryLimitError,
} from "../src/worker/native-memory-budget.ts"
import { typedArrayConstructor } from "../src/worker/native-values.ts"
import { required, FakePreview, frameOf, summaryOf, initialOf, stepAll, watchedSpawn } from "./fixtures.ts"

const { request: httpRequest } = process.getBuiltinModule("node:http")

const dollars = (value: number) => `$${Math.round(Math.abs(value)).toLocaleString("en-US")}`

const runPicks = (workflowId: WorkflowId, picks: readonly (number | string)[]) =>
  Effect.gen(function* runRunPicks() {
    const vm = yield* FlowVm
    const { root, sessionId } = yield* vm.openSession(workflowId, Option.none())
    const trail: FlowNode[] = [root]
    let node = root

    for (const pick of picks) {
      if (!Predicate.isTagged(node.view, "Paused")) {
        break
      }

      const { options } = node.view.frame
      const choice = Predicate.isString(pick) ? pick : required(options[pick % options.length])
      node = yield* vm.step(sessionId, node.id, choice)
      trail.push(node)
    }

    return { sessionId, root, trail, last: node }
  })

const Picks = Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }))).check(
  Schema.isBetweenLength(0, 9)
)

const AnyWorkflow = Schema.Literals(["tax-return", "spend-approval", "dunning-recovery"])

layer(FlowVm.layerInline, { excludeTestServices: true })("FlowVm", (spec) => {
  spec.effect("Tax Return: intake runs once, the household's figures come out of the straight-line code", () =>
    Effect.gen(function* scenario() {
      const { root } = yield* initialOf("tax-return")
      const frame = frameOf(root)
      assert.strictEqual(frame.askId, "filing-status")
      assert.strictEqual(frame.step, 1)
      assert.strictEqual(frame.intakeRuns, 1)
      assert.deepStrictEqual(frame.options, ["joint", "separate"])
      assert.strictEqual(frame.locals.gross, 218_000)
      assert.strictEqual(frame.locals.seTax, 6500)
      assert.deepStrictEqual(
        frame.ledger.map((row) => row.amount),
        [172_000, 46_000, -6500, 27_400, 4000]
      )
      const { last } = yield* runPicks("tax-return", [0, 1, 0, 0])
      const summary = summaryOf(last)
      assert.strictEqual(summary.outcome, "refund")
      assert.strictEqual(summary.metrics.primary, 25_033)
      assert.isAtMost(Number(summary.facts.effectiveRate), 0.37)
      assert.strictEqual(summary.intakeRuns, 1)
    })
  )

  spec.effect("Spend Approval: the revision loop returns to scope, and finally releases every unspent hold", () =>
    Effect.gen(function* scenario() {
      const vm = yield* FlowVm
      const { root, sessionId } = yield* vm.openSession("spend-approval", Option.none())
      const [pilot, revise, again] = yield* stepAll(sessionId, root, ["pilot", "revise", "full"])
      assert.strictEqual(frameOf(required(pilot)).askId, "manager-review")
      assert.strictEqual(frameOf(required(revise)).askId, "scope", "a revision loops back to scope")
      assert.strictEqual(frameOf(required(revise)).locals.revisions, 1)
      assert.deepStrictEqual(frameOf(required(again)).options, ["approve", "reject"], "only one revision is offered")
      const [rejected] = yield* stepAll(sessionId, required(again), ["reject"])
      const summary = summaryOf(required(rejected))
      assert.strictEqual(summary.outcome, "rejected")
      assert.isTrue(summary.facts.holdReleased)
      assert.strictEqual(summary.facts.hold, 0)
      assert.include(
        summary.ledger.map((row) => row.entry),
        "Budget hold released in finally"
      )

      const [, remediated] = yield* stepAll(sessionId, required(pilot), ["approve", "remediate"])

      assert.strictEqual(frameOf(required(remediated)).askId, "vp-signoff")
      assert.strictEqual(frameOf(required(remediated)).locals.amount, 10_900)
    })
  )

  spec.effect("Dunning Recovery: grace retries a first soft decline instead of churning", () =>
    Effect.gen(function* scenario() {
      const { trail } = yield* runPicks("dunning-recovery", [0, 1])
      const afterSoft = required(trail[2])
      assert.strictEqual(frameOf(afterSoft).askId, "gateway")
      assert.strictEqual(frameOf(afterSoft).locals.attempt, 2)
      assert.include(
        frameOf(afterSoft).ledger.map((row) => row.entry),
        "14-day grace · smart retry scheduled"
      )
    })
  )

  spec.effect("Dunning Recovery: under grace a first soft decline churns only after a second failed attempt", () =>
    Effect.gen(function* scenario() {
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

      assert.strictEqual(frameOf(required(grace)).askId, "gateway")

      assert.strictEqual(frameOf(required(retry)).askId, "gateway")
      assert.strictEqual(frameOf(required(retry)).locals.attempt, 2)
      assert.strictEqual(frameOf(required(retry)).locals.declines, 1)

      assert.strictEqual(frameOf(required(outreach)).askId, "outreach")
      assert.strictEqual(frameOf(required(outreach)).locals.declines, 2)
      assert.strictEqual(frameOf(required(outreach)).metrics.secondary, 2)
      assert.strictEqual(frameOf(required(outreach)).metrics.status, "Customer outreach")
      const summary = summaryOf(required(churned))
      assert.strictEqual(summary.outcome, "churned")
      assert.strictEqual(summary.headline, "Churned · $24,000 plan")
      assert.strictEqual(summary.facts.strategy, "grace")
      assert.strictEqual(summary.facts.firstDecline, "soft")
      assert.strictEqual(summary.facts.declines, 2)
      assert.strictEqual(summary.facts.churned, 24_000)
      assert.strictEqual(summary.metrics.secondary, 2)
      yield* vm.closeSession(sessionId)
    })
  )

  spec.effect("Dunning Recovery: terminal headlines are title-cased", () =>
    Effect.gen(function* scenario() {
      const { last } = yield* runPicks("dunning-recovery", [0, 0])
      assert.strictEqual(summaryOf(last).headline, "Recovered · $24,000 plan")
    })
  )

  spec.effect("Dunning Recovery: downgrade followed by churn reconciles ARR ledger entries to zero", () =>
    Effect.gen(function* scenario() {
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

  spec.effect("Spend Approval: resizing up from Pilot to Full posts kind hold rather than release", () =>
    Effect.gen(function* scenario() {
      const { last } = yield* runPicks("spend-approval", ["pilot", "revise", "full"])
      const resized = frameOf(last).ledger.find((row) => row.entry === "Hold resized to full")
      assert.isDefined(resized)
      assert.strictEqual(resized.amount, -33_500)
      assert.strictEqual(resized.kind, "hold")
    })
  )

  spec.effect(
    "Tax Return: the filing status alone moves the estimate, so Joint and Separate differ right at Step 2",
    () =>
      Effect.gen(function* scenario() {
        const vm = yield* FlowVm
        const { root, sessionId } = yield* vm.openSession("tax-return", Option.none())
        const joint = frameOf(yield* vm.step(sessionId, root.id, "joint"))
        const separate = frameOf(yield* vm.step(sessionId, root.id, "separate"))
        assert.strictEqual(joint.askId, "deduction")
        assert.strictEqual(separate.askId, "deduction")

        assert.strictEqual(joint.metrics.primary, 32_227)
        assert.closeTo(separate.metrics.primary, 36_465, 1)
        assert.closeTo(joint.metrics.secondary, 32_227 / 218_000, 1e-9)
        assert.closeTo(separate.metrics.secondary, separate.metrics.primary / 218_000, 1e-9)
        assert.isAbove(separate.metrics.secondary - joint.metrics.secondary, 0.015)
        assert.strictEqual(joint.metrics.status, "Filing status set")
        assert.strictEqual(separate.metrics.status, "Filing status set")

        assert.include(
          joint.ledger.map((row) => row.entry),
          "Dependent care credit · joint only"
        )
        assert.notInclude(
          separate.ledger.map((row) => row.entry),
          "Dependent care credit · joint only"
        )
        assert.strictEqual(separate.ledger.length, joint.ledger.length - 1)
        assert.strictEqual(joint.locals.agi, separate.locals.agi)
        yield* vm.closeSession(sessionId)
      })
  )

  spec.effect(
    "Tax Return: the running balance reads as a refund or a balance due by its sign, never as a bare balance",
    () =>
      Effect.gen(function* scenario() {
        const vm = yield* FlowVm
        const { root, sessionId } = yield* vm.openSession("tax-return", Option.none())
        const seen = new Set<string>()

        for (const status of ["joint", "separate"]) {
          for (const deduction of ["standard", "itemized"]) {
            for (const shelter of ["max", "match", "none"]) {
              const after = (yield* stepAll(sessionId, root, [status, deduction, shelter])).at(-1)
              const frame = frameOf(required(after))

              if (frame.askId === "estimated-offset") {
                assert.strictEqual(frame.metrics.status, `Balance due ${dollars(Number(frame.locals.balance))}`)
                seen.add("due")
              } else {
                assert.strictEqual(frame.askId, "gain-harvest")
                assert.strictEqual(frame.metrics.status, `Refund ${dollars(Number(frame.locals.refund))}`)
                seen.add("refund")
              }

              assert.notMatch(frame.metrics.status, /^Balance \$/u)
            }
          }
        }

        assert.deepStrictEqual([...seen].toSorted(), ["due", "refund"])
        yield* vm.closeSession(sessionId)
      })
  )

  spec.effect("a session rewinds without replay: the same choice from a node returns the node it made", () =>
    Effect.gen(function* scenario() {
      const vm = yield* FlowVm
      const { root, sessionId } = yield* vm.openSession("tax-return", Option.none())
      const joint = yield* vm.step(sessionId, root.id, "joint")
      const again = yield* vm.step(sessionId, root.id, "joint")
      assert.strictEqual(again.id, joint.id)
      const separate = yield* vm.step(sessionId, root.id, "separate")
      assert.notStrictEqual(separate.id, joint.id)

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
      assert.match(closed.message, /closed/u)
    })
  )

  spec.effect("the audit proves every invariant over every reachable path, with exact bounds", () =>
    Effect.gen(function* scenario() {
      const expected: Record<WorkflowId, { readonly paths: number; readonly min: number; readonly max: number }> = {
        "tax-return": { paths: 34, min: 25_033, max: 36_828 },
        "spend-approval": { paths: 30, min: 0, max: 44_400 },
        "dunning-recovery": { paths: 37, min: 0, max: 24_000 },
      }

      for (const workflowId of WorkflowIds) {
        const { audit } = yield* initialOf(workflowId, true)
        assert.isNotNull(audit)
        const report = audit
        assert.strictEqual(report.stats.reachablePaths, expected[workflowId].paths, workflowId)
        assert.isFalse(report.stats.interrupted)
        assert.strictEqual(report.intakeRuns, 1)
        assert.isTrue(report.invariants.length >= 3)

        for (const invariant of report.invariants) {
          assert.strictEqual(invariant.violations, 0, `${workflowId} ${invariant.id}`)
          assert.strictEqual(invariant.checked, report.paths.length)
        }

        assert.strictEqual(
          required(report.paths[report.minIndex]).metrics.primary,
          expected[workflowId].min,
          workflowId
        )
        assert.strictEqual(
          required(report.paths[report.maxIndex]).metrics.primary,
          expected[workflowId].max,
          workflowId
        )

        assert.strictEqual(report.stats.aborted, report.stats.resumes - report.paths.length)
        const extremes = required(extremesOf(workflowId, report))
        assert.notDeepEqual(extremes.best.choices, extremes.worst.choices)
        assert.isTrue(report.paths.some((path) => categoryOf(workflowId, path, report) === "optimal"))
        assert.strictEqual(Workflows[workflowId].id, workflowId)
      }
    })
  )

  spec.effect("interrupting an audit stops it inside the VM and leaves the live session healthy", () =>
    Effect.gen(function* scenario() {
      const vm = yield* FlowVm
      const { root, sessionId } = yield* vm.openSession("dunning-recovery", Option.none())

      const cut = yield* Effect.timeoutOption(vm.audit(sessionId, root.id), "1 millis")
      assert.isTrue(Option.isNone(cut))

      const fiber = yield* Effect.forkChild(vm.audit(sessionId, root.id))
      yield* Effect.yieldNow
      yield* Fiber.interrupt(fiber)

      const [step] = yield* stepAll(sessionId, root, ["grace"])
      assert.strictEqual(frameOf(required(step)).askId, "gateway")
      const report = yield* vm.audit(sessionId, root.id)
      assert.isFalse(report.stats.interrupted)
      assert.strictEqual(report.stats.reachablePaths, 37)
      assert.strictEqual(report.stats.aborted, report.stats.resumes - report.paths.length)
      yield* vm.closeSession(sessionId)
    })
  )

  spec.effect("a cold preview interrupted by its deadline stops cleanly, and the next one completes", () =>
    Effect.gen(function* scenario() {
      const vm = yield* FlowVm
      const cut = yield* Effect.timeoutOption(vm.initial("spend-approval", true, Option.none()), "1 millis")
      assert.isTrue(Option.isNone(cut))
      const { audit, root } = yield* vm.initial("spend-approval", true, Option.none())
      assert.strictEqual(frameOf(root).askId, "scope")
      assert.strictEqual(audit?.stats.reachablePaths, 30)
      assert.isFalse(audit?.stats.interrupted)
    })
  )

  spec.effect("a seal is a real FRKSEAL1 envelope that wakes mid-workflow in a fresh session, with no replay", () =>
    Effect.gen(function* scenario() {
      const vm = yield* FlowVm
      const { root, sessionId } = yield* vm.openSession("spend-approval", Option.none())
      const [review] = yield* stepAll(sessionId, root, ["full"])
      const token = yield* vm.seal(sessionId, required(review).id)
      const info = sealInfo(token)
      assert.strictEqual(info.magic, "FRKSEAL1")
      assert.isAbove(info.bytes, 1000)
      const woken = yield* vm.wake(token, Option.none())
      assert.strictEqual(woken.workflowId, "spend-approval")
      assert.isTrue(woken.woken)
      assert.deepStrictEqual(woken.root.view, required(review).view)
      assert.strictEqual(frameOf(woken.root).intakeRuns, 1)
      const [done] = yield* stepAll(sessionId, required(review), ["reject"])
      const finished = yield* Effect.flip(vm.seal(sessionId, required(done).id))
      assert.match(finished.message, /paused/u)

      const wrong = yield* Effect.flip(vm.openSession("tax-return", Option.some(token)))
      assert.strictEqual(wrong._tag, "InvalidSaveTokenError")
    })
  )

  spec.effect("a tampered envelope is rejected by the VM's MAC", () =>
    Effect.gen(function* scenario() {
      const vm = yield* FlowVm
      const { root, sessionId } = yield* vm.openSession("tax-return", Option.none())
      const token = yield* vm.seal(sessionId, root.id)
      const bytes = Result.getOrThrow(Base64Url.decode(token))
      bytes[bytes.length - 3] = (required(bytes.at(-3)) + 0x5a) % 256
      const tampered = yield* Schema.decodeEffect(SealTokenSchema)(Base64Url.encode(bytes))
      const error = yield* Effect.flip(vm.wake(tampered, Option.some("tax-return")))
      assert.strictEqual(error._tag, "InvalidSaveTokenError")
    })
  )

  spec.effect.prop(
    "any decision path keeps intakeRuns at 1, holds every policy invariant, and never touches a sibling's world",
    { workflowId: AnyWorkflow, picks: Picks, other: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })) },
    ({ other, picks, workflowId }) =>
      Effect.gen(function* scenario() {
        const vm = yield* FlowVm
        const { last, sessionId, trail } = yield* runPicks(workflowId, picks)

        for (const node of trail) {
          const runs = Predicate.isTagged(node.view, "Paused")
            ? node.view.frame.intakeRuns
            : node.view.summary.intakeRuns

          assert.strictEqual(runs, 1)
        }

        if (Predicate.isTagged(last.view, "Finished")) {
          const { facts } = last.view.summary

          if (workflowId === "spend-approval") {
            if (facts.disbursed === true && Number(facts.amount) >= 10_000) {
              assert.isTrue(facts.vpSignedOff)
            }

            if (facts.disbursed === true && Number(facts.amount) > 5000) {
              assert.isTrue(facts.securityCleared)
            }

            if (facts.disbursed !== true) {
              assert.isTrue(facts.holdReleased)
            }
          } else if (workflowId === "dunning-recovery") {
            const total =
              Number(facts.recovered) + Number(facts.retained) + Number(facts.contracted) + Number(facts.churned)

            assert.strictEqual(total, 24_000)
          } else {
            assert.isAtLeast(Number(facts.taxOwed), 0)
            assert.isAtMost(Number(facts.effectiveRate), 0.37)
          }
        }

        const forkAt = trail.findLast((node) => Predicate.isTagged(node.view, "Paused"))

        if (forkAt !== undefined && Predicate.isTagged(forkAt.view, "Paused")) {
          const { frame } = forkAt.view
          const sibling = yield* vm.step(sessionId, forkAt.id, required(frame.options[other % frame.options.length]))

          const siblingLedger = Predicate.isTagged(sibling.view, "Paused")
            ? sibling.view.frame.ledger
            : sibling.view.summary.ledger

          assert.deepStrictEqual(siblingLedger.slice(0, frame.ledger.length), frame.ledger)
          const woken = yield* vm.wake(yield* vm.seal(sessionId, forkAt.id), Option.some(workflowId))
          assert.deepStrictEqual(woken.root.view, forkAt.view)
          yield* vm.closeSession(woken.sessionId)
        }

        yield* vm.closeSession(sessionId)
      }),
    { arbitrary: { runs: 30 } }
  )

  spec.effect.prop(
    "a seal round-trips: waking it shows the very frame that was sealed, in the same workflow",
    { workflowId: AnyWorkflow, picks: Picks.check(Schema.isBetweenLength(0, 3)) },
    ({ picks, workflowId }) =>
      Effect.gen(function* scenario() {
        const vm = yield* FlowVm
        const { sessionId, trail } = yield* runPicks(workflowId, picks)
        const paused = required(trail.findLast((node) => Predicate.isTagged(node.view, "Paused")))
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
    assert.isTrue(Option.isNone(Schema.decodeOption(SealTokenSchema)(text)))
    assert.doesNotThrow(() => {
      parseSaveLink(text)
    })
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
      assert.strictEqual(Option.isSome(Schema.decodeOption(SealTokenSchema)(token)), magicOk)

      const stamped = new Uint8Array([...new TextEncoder().encode("FRKSEAL1"), ...body])
      assert.isTrue(Option.isSome(Schema.decodeOption(SealTokenSchema)(Base64Url.encode(stamped))))
    }
  )

  it("the node ids the page keys by are branded integers", () => {
    assert.strictEqual(NodeIdSchema.make(3), 3)
  })
})

const sealedReview = Effect.gen(function* runSealedReview() {
  const vm = yield* FlowVm
  const { root, sessionId } = yield* vm.openSession("spend-approval", Option.none())
  const [review] = yield* stepAll(sessionId, root, ["full"])
  const token = yield* vm.seal(sessionId, required(review).id)
  const plain = yield* vm.initial("spend-approval", false, Option.some(token))
  const audited = yield* vm.initial("spend-approval", true, Option.some(token))
  yield* vm.closeSession(sessionId)

  return { token, review: required(review), plain, audited }
}).pipe(Effect.provide(FlowVm.layerInline))

const encodeInitial = Schema.encodeSync(Schema.fromJsonString(InitialStateSchema))

const bytesOf = (state: InitialState) => Buffer.byteLength(encodeInitial(state), "utf-8")

const limitOf = (error: FlowFailure) => (Predicate.isTagged(error, "PreviewLimitError") ? error.limit : undefined)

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

const sealedNativeHog = makeGuestRuntime({ continuationKey: ContinuationKey, timeout: "30 seconds" })
  .execute(nativeHogProgram)
  .pipe(Effect.flatMap(Schema.decodeUnknownEffect(SealTokenSchema)), Effect.orDie)

const CopySeedBytes = 1024 * 1024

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

const sealedNativeCopyHog = (method: CopyMethod, copies = 64) =>
  makeGuestRuntime({ continuationKey: ContinuationKey, timeout: "30 seconds" })
    .execute(nativeCopyHogProgram(method, copies))
    .pipe(Effect.flatMap(Schema.decodeUnknownEffect(SealTokenSchema)), Effect.orDie)

const assertRefusedBeforeAllocating = (message: string, maxNativeBytes: number) => {
  const refusal =
    /^The save preview asked for (?<requested>\d+) more native bytes with (?<used>\d+) in use; its budget is (?<budget>\d+)$/u.exec(
      message
    )

  assert.isNotNull(refusal, `not a refusal before allocating: ${message}`)
  const match = required(refusal.groups)
  const requested = Number(match.requested)
  const used = Number(match.used)
  const budget = Number(match.budget)
  assert.strictEqual(budget, maxNativeBytes)
  assert.isAbove(requested, 0)
  assert.isAtMost(used, maxNativeBytes, "nothing had crossed the budget before the refusal")
  assert.isAbove(used + requested, maxNativeBytes, "the refused allocation is the one that would have crossed it")

  return { requested, used }
}

const testDocument = (page: { readonly head: string; readonly html: string }) =>
  `<!doctype html><html><head>${page.head}</head><body><div id="app">${page.html}</div></body></html>`

const loopbackGet = (port: number, path: string) =>
  Effect.callback<{ readonly status: number; readonly body: string }>((resume) => {
    const request = httpRequest({ host: "127.0.0.1", port, path, agent: false }, (response) => {
      const chunks: Buffer[] = []
      response.on("data", (chunk: Buffer) => {
        chunks.push(chunk)
      })
      response.on("end", () => {
        resume(Effect.succeed({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf-8") }))
      })
    })

    request.on("error", (cause) => {
      resume(Effect.die(cause))
    })
    request.end()

    return Effect.sync(() => request.destroy())
  })

describe("ServerFlowVm", () => {
  it.live("wakes a ?save= preview in a child process, exactly as the inline VM does, and audits from it", () =>
    Effect.gen(function* scenario() {
      const { audited, plain, review, token } = yield* sealedReview
      const { log, spawn } = watchedSpawn()
      const vm = yield* makeServerFlowVm({ spawn })
      const preview = yield* vm.initial("spend-approval", false, Option.some(token))
      assert.isTrue(preview.woken)
      assert.deepStrictEqual(preview.root.view, review.view)
      assert.deepStrictEqual(preview.root, plain.root)
      const audit = yield* vm.initial("spend-approval", true, Option.some(token))
      assert.strictEqual(audit.audit?.paths.length, audited.audit?.paths.length)
      assert.isTrue(required(audit.audit).paths.every((path) => path.choices[0]?.askId === "manager-review"))

      const first = yield* vm.initial("spend-approval", false, Option.none())
      assert.isFalse(first.woken)

      assert.strictEqual(log.spawns, 2)
      assert.deepStrictEqual(
        log.exits.map((exit) => exit.code),
        [0, 0]
      )
      assert.strictEqual(log.live, 0)
    }).pipe(Effect.scoped)
  )

  it.live("refuses an oversized reply inside the process, before it is sent, and the next preview is served", () =>
    Effect.gen(function* scenario() {
      const { audited, plain, token } = yield* sealedReview

      const maxReplyBytes = Math.floor((bytesOf(plain) + bytesOf(audited)) / 2)
      assert.isBelow(bytesOf(plain), maxReplyBytes)
      assert.isAbove(bytesOf(audited), maxReplyBytes)
      const { log, spawn } = watchedSpawn()
      const vm = yield* makeServerFlowVm({ maxReplyBytes, spawn })
      const over = yield* Effect.flip(vm.initial("spend-approval", true, Option.some(token)))
      assert.strictEqual(limitOf(over), "reply-bytes")

      assert.match(over.message, /^The save preview's answer \(\d+ bytes\) is over its \d+-byte budget$/u)
      assert.isBelow(required(log.stdoutBytes[0]), 1024)
      assert.strictEqual(log.exits[0]?.code, 0)
      const next = yield* vm.initial("spend-approval", false, Option.some(token))
      assert.deepStrictEqual(next.root, plain.root)
      const ordinary = yield* vm.initial("tax-return", true, Option.none())
      assert.strictEqual(ordinary.audit?.stats.reachablePaths, 34)
    }).pipe(Effect.scoped)
  )

  it.live(
    "a hang, a crash, a heap exhaustion and a flood each end only their own process; the next preview is served",
    () =>
      Effect.gen(function* scenario() {
        const { plain, token } = yield* sealedReview

        const { log, spawn } = watchedSpawn([
          FakePreview.hang,
          FakePreview.crash,
          FakePreview.exhaustHeap,
          FakePreview.flood,
        ])

        const vm = yield* makeServerFlowVm({ spawn, concurrency: 1, timeout: "2 seconds" })
        const failures: (string | undefined)[] = []

        for (let attempt = 0; attempt < 4; attempt += 1) {
          failures.push(limitOf(yield* Effect.flip(vm.initial("spend-approval", false, Option.some(token)))))
        }

        assert.deepStrictEqual(failures, ["timeout", "crashed", "memory", "reply-bytes"])

        assert.strictEqual(log.exits.find((exit) => exit.index === 0)?.signal, "SIGKILL")
        assert.strictEqual(log.exits.find((exit) => exit.index === 1)?.code, 3)
        assert.strictEqual(log.exits.find((exit) => exit.index === 3)?.signal, "SIGKILL")

        assert.isBelow(required(log.stdoutBytes[3]), 4 * 1024 * 1024)

        const next = yield* vm.initial("spend-approval", false, Option.some(token))
        assert.deepStrictEqual(next.root, plain.root)

        assert.deepStrictEqual(log.exitedBeforeSpawn, [0, 1, 2, 3, 4])
        assert.strictEqual(log.peak, 1)
        assert.strictEqual(log.live, 0)
      }).pipe(Effect.scoped)
  )

  it.live("a hostile envelope is refused with a typed error, and four previews run in at most two processes", () =>
    Effect.gen(function* scenario() {
      const { plain, token } = yield* sealedReview
      const { log, spawn } = watchedSpawn()
      const vm = yield* makeServerFlowVm({ spawn })
      const bytes = Result.getOrThrow(Base64Url.decode(token))
      bytes[bytes.length - 7] = (required(bytes.at(-7)) + 0x33) % 256
      const hostile = yield* Schema.decodeEffect(SealTokenSchema)(Base64Url.encode(bytes))
      const refused = yield* Effect.flip(vm.initial("spend-approval", false, Option.some(hostile)))
      assert.strictEqual(refused._tag, "InvalidSaveTokenError")

      const all = yield* Effect.all(
        Array.from({ length: 4 }, () => vm.initial("spend-approval", false, Option.some(token))),
        { concurrency: "unbounded" }
      )

      for (const state of all) {
        assert.deepStrictEqual(state.root, plain.root)
      }

      assert.strictEqual(log.spawns, 5)
      assert.isAtMost(log.peak, 2)

      assert.isAtLeast(required(log.exitedBeforeSpawn[3]), 2)
      assert.isAtLeast(required(log.exitedBeforeSpawn[4]), 3)
      assert.strictEqual(log.live, 0)
    }).pipe(Effect.scoped)
  )

  it.live("aborting a ?save= page request mid-preview kills its process, and the server serves the next preview", () =>
    Effect.gen(function* scenario() {
      const { review, token } = yield* sealedReview
      const { log, spawn } = watchedSpawn()

      const pages = serverPages({ document: testDocument, base: "/", vm: layerServerWith({ spawn }) })
      const { dispose, handler } = HttpRouter.toWebHandler(pages, { disableLogger: true })
      yield* Effect.addFinalizer(() => Effect.promise(() => dispose()))
      const url = `http://localhost/?wf=spend-approval&save=${token}`
      const request = yield* Effect.forkChild(Effect.tryPromise((signal) => handler(new Request(url, { signal }))))

      yield* log.firstSpawn
      yield* Fiber.interrupt(request)
      yield* log.firstExit
      assert.strictEqual(
        log.exits[0]?.signal,
        "SIGKILL",
        "the aborted preview's process was killed, not left to answer"
      )
      assert.strictEqual(log.live, 0)

      const response = yield* Effect.promise(() => handler(new Request(url)))
      assert.strictEqual(response.status, 200)
      const html = yield* Effect.promise(() => response.text())
      const step = Predicate.isTagged(review.view, "Paused") ? review.view.frame.step : 0
      assert.include(html, `Restored · Step ${step}`)
      assert.strictEqual(log.spawns, 2)
      assert.strictEqual(log.exits[1]?.code, 0)
    }).pipe(Effect.scoped)
  )

  it.live(
    "a client that drops its socket mid-preview, through the production route on a real loopback server, gets its process killed",
    () =>
      Effect.gen(function* scenario() {
        const { review, token } = yield* sealedReview
        const { log, spawn } = watchedSpawn()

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

        const served = yield* Layer.build(
          HttpRouter.serve(pageRoute({ handler: ssr.handler, base: "/" }), {
            disableLogger: true,
            disableListenLog: true,
          }).pipe(Layer.provideMerge(NodeHttpServer.layer(createPageServer, { port: 0, host: "127.0.0.1" })))
        )

        const { address } = Context.get(served, HttpServer.HttpServer)
        assert.strictEqual(address._tag, "InetAddressV4")
        const port = Predicate.isTagged(address, "UnixPathAddress") ? 0 : address.port
        const path = `/?wf=spend-approval&save=${token}`

        const dropped = httpRequest({ host: "127.0.0.1", port, path, agent: false })

        const outcome = yield* Deferred.make<string>()
        dropped.once("response", (response) => {
          Deferred.doneUnsafe(outcome, Effect.succeed(`answered ${response.statusCode}`))
        })
        dropped.once("error", (cause) => {
          Deferred.doneUnsafe(outcome, Effect.succeed(`error ${cause.message}`))
        })
        dropped.once("close", () => {
          Deferred.doneUnsafe(outcome, Effect.succeed("closed"))
        })

        dropped.end()
        yield* log.firstSpawn
        dropped.destroy()
        assert.notMatch(yield* Deferred.await(outcome), /^answered/u, "the client left before any answer")
        yield* log.firstExit
        assert.strictEqual(
          log.exits[0]?.signal,
          "SIGKILL",
          "the dropped request's process was killed, not left to answer"
        )
        assert.strictEqual(log.live, 0)

        const next = yield* loopbackGet(port, path)
        assert.strictEqual(next.status, 200)
        const step = Predicate.isTagged(review.view, "Paused") ? review.view.frame.step : 0
        assert.include(next.body, `Restored · Step ${step}`)
        assert.strictEqual(log.spawns, 2)
        assert.strictEqual(log.exits[1]?.code, 0)
      }).pipe(Effect.scoped)
  )

  it.live(
    "a genuine FRKSEAL1 save that allocates native buffers without end is refused for memory; the next preview is served",
    () =>
      Effect.gen(function* scenario() {
        const { plain, token } = yield* sealedReview
        const hog = yield* sealedNativeHog
        assert.strictEqual(sealInfo(hog).magic, "FRKSEAL1")
        const { log, spawn } = watchedSpawn()
        const vm = yield* makeServerFlowVm({ spawn, concurrency: 1 })
        const before = process.memoryUsage()
        const refused = yield* Effect.flip(vm.initial("spend-approval", false, Option.some(hog)))

        assert.strictEqual(limitOf(refused), "memory", refused.message)

        assertRefusedBeforeAllocating(refused.message, DefaultPreviewLimits.maxNativeBytes)
        assert.deepStrictEqual(log.exits[0], { index: 0, code: 0, signal: null })
        assert.isAtMost(required(log.stdoutBytes[0]), DefaultPreviewLimits.maxReplyBytes)

        const after = process.memoryUsage()
        assert.isBelow(after.arrayBuffers - before.arrayBuffers, 4 * 1024 * 1024)

        const next = yield* vm.initial("spend-approval", false, Option.some(token))
        assert.deepStrictEqual(next.root, plain.root)
        assert.strictEqual(log.spawns, 2)
        assert.strictEqual(log.exits[1]?.code, 0)
        assert.strictEqual(log.live, 0)
      }).pipe(Effect.scoped)
  )

  for (const method of ["toReversed", "with"] as const) {
    it.live(
      `a genuine FRKSEAL1 save copying a 1 MiB buffer only through ${method}, 64 times, is refused before the copy that would cross the budget`,
      () =>
        Effect.gen(function* scenario() {
          const { plain, token } = yield* sealedReview
          const hog = yield* sealedNativeCopyHog(method)
          assert.strictEqual(sealInfo(hog).magic, "FRKSEAL1")
          const { log, spawn } = watchedSpawn()
          const vm = yield* makeServerFlowVm({ spawn, concurrency: 1 })
          const refused = yield* Effect.flip(vm.initial("spend-approval", false, Option.some(hog)))
          assert.strictEqual(limitOf(refused), "memory", refused.message)

          const { requested } = assertRefusedBeforeAllocating(refused.message, DefaultPreviewLimits.maxNativeBytes)
          assert.strictEqual(requested, CopySeedBytes, "a copy of the 1 MiB seed was refused")
          assert.deepStrictEqual(log.exits[0], { index: 0, code: 0, signal: null })
          assert.isAtMost(required(log.stdoutBytes[0]), DefaultPreviewLimits.maxReplyBytes)

          const next = yield* vm.initial("spend-approval", false, Option.some(token))
          assert.deepStrictEqual(next.root, plain.root)
          assert.strictEqual(log.spawns, 2)
          assert.strictEqual(log.exits[1]?.code, 0)
          assert.strictEqual(log.live, 0)
        }).pipe(Effect.scoped)
    )
  }

  it.live(
    "the control: under the same budget, the same sealed save copying its 1 MiB seed once, through toReversed or with, previews as a paused workflow that checked its copy",
    () =>
      Effect.gen(function* scenario() {
        const { log, spawn } = watchedSpawn()

        const vm = yield* makeServerFlowVm({ spawn, concurrency: 1 })
        assert.strictEqual(DefaultPreviewLimits.maxNativeBytes, 16 * 1024 * 1024)

        for (const method of ["toReversed", "with"] as const) {
          const once = yield* sealedNativeCopyHog(method, 1)
          assert.strictEqual(sealInfo(once).magic, "FRKSEAL1")

          const preview = yield* vm.initial("spend-approval", false, Option.some(once))
          assert.isTrue(preview.woken)
          assert.isNull(preview.audit)
          const { view } = preview.root
          assert.strictEqual(view._tag, "Paused")
          const frame = Predicate.isTagged(view, "Paused") ? view.frame : undefined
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
      }).pipe(Effect.scoped)
  )

  it.live("at the smallest reply budget, the process's refusal still fits: 256 bytes on the wire at most", () =>
    Effect.gen(function* scenario() {
      const { token } = yield* sealedReview
      const { log, spawn } = watchedSpawn()
      const vm = yield* makeServerFlowVm({ maxReplyBytes: MinPreviewReplyBytes, spawn })
      const over = yield* Effect.flip(vm.initial("spend-approval", true, Option.some(token)))
      assert.strictEqual(limitOf(over), "reply-bytes")
      assert.isAtMost(required(log.stdoutBytes[0]), MinPreviewReplyBytes)
      assert.strictEqual(log.exits[0]?.code, 0)

      const tooSmall = yield* Effect.exit(makeServerFlowVm({ maxReplyBytes: MinPreviewReplyBytes - 1, spawn }))
      assert.isTrue(Exit.hasDies(tooSmall))
      assert.strictEqual(log.spawns, 1)
    }).pipe(Effect.scoped)
  )
})

const MiB = 1024 * 1024

const noBreach = Fn.constVoid

type NativeInput =
  | Schema.Json
  | ArrayBufferLike
  | ArrayLike<number>
  | (number[] | Uint8Array | string)[]
  | { readonly valueOf: () => number }
  | { readonly [Symbol.toPrimitive]: () => string }
  | { readonly toString: () => string }
  | { readonly maxByteLength: number | { readonly valueOf: () => number } }

type Allocator = BufferConstructor | Uint8ArrayConstructor | ArrayBufferLike | Uint8Array | TextEncoder

const isAllocation = (value: unknown): value is ArrayBufferLike | NodeJS.TypedArray =>
  process.getBuiltinModule("node:util").types.isAnyArrayBuffer(value) ||
  process.getBuiltinModule("node:util").types.isTypedArray(value)

type AllocationMethod = (this: Allocator, ...args: NativeInput[]) => ArrayBufferLike | NodeJS.TypedArray

const isAllocationMethod = (value: unknown): value is AllocationMethod => Predicate.isFunction(value)

const invoke = (target: Allocator, key: string, ...args: NativeInput[]) => {
  if (!Predicate.hasProperty(target, key) || !isAllocationMethod(target[key])) {
    throw new TypeError(`No native method ${key}`)
  }

  const value = target[key](...args)

  if (!isAllocation(value)) {
    throw new TypeError(`${key} did not return an allocation`)
  }

  return value
}

const fromBuffer = (source: NativeInput) => {
  const result = invoke(Buffer, "from", source)

  if (!Buffer.isBuffer(result)) {
    throw new TypeError("Buffer.from did not return a Buffer")
  }

  return result
}

const construct = (
  target: ArrayBufferConstructor | SharedArrayBufferConstructor | Uint8ArrayConstructor,
  ...args: NativeInput[]
) => {
  const result: unknown = Reflect.construct(target, args)

  if (!isAllocation(result)) {
    throw new TypeError("Expected an ArrayBuffer or a typed array")
  }

  return result
}

const maxLength = (buffer: ArrayBufferLike | NodeJS.TypedArray) => {
  if (!Predicate.hasProperty(buffer, "maxByteLength") || !Predicate.isNumber(buffer.maxByteLength)) {
    throw new TypeError("Expected an allocation with maxByteLength")
  }

  return buffer.maxByteLength
}

const outcome = (allocate: () => ArrayBufferLike | NodeJS.TypedArray | number, inspect?: (buffer: Buffer) => void) => {
  try {
    const made = allocate()

    if (Buffer.isBuffer(made)) {
      inspect?.(made)

      return { bytes: [...made] }
    }

    return { value: made }
  } catch (error) {
    return { refused: Predicate.hasProperty(error, "code") ? error.code : String(error) }
  }
}

const shifting = (first: number, then: number) => {
  const asked = { times: 0 }

  const value = {
    valueOf: () => {
      asked.times += 1

      return asked.times === 1 ? first : then
    },
  }

  return { asked, value }
}

const growing = (first: number, then: number): ArrayLike<number> => {
  let reads = 0

  return {
    get length() {
      reads += 1

      return reads === 1 ? first : then
    },
  }
}

const outrunning = (count: number) =>
  Object.assign([1], {
    *[Symbol.iterator]() {
      for (let index = 0; index < count; index += 1) {
        yield 1
      }
    },
  })

interface WritableSource {
  length: number
  [index: number]: number
}

const mapChangingSource = () => {
  const source: WritableSource = { length: 3, 0: 1, 1: 2, 2: 3 }

  return [
    ...Uint8Array.from(source, (value: number, index: number) => {
      source[index + 1] = 100 + index

      return value
    }),
  ]
}

const allTypedArrays = () =>
  (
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
    ] as const
  ).flatMap((name) => {
    const ctor = typedArrayConstructor(name)

    return ctor === undefined ? [] : [[name, ctor, name.startsWith("Big") ? 1n : 1] as const]
  })

const allocators = () => {
  const bytes = new Uint8Array(1024)
  const buffer = Buffer.alloc(1024)

  const sliced = new ArrayBuffer(1024)
  const moved = new ArrayBuffer(1024)
  const fixed = new ArrayBuffer(1024)
  const viewed = new ArrayBuffer(1024)
  const floats = new ArrayBuffer(1024)

  const shared = new SharedArrayBuffer(1024)

  const table: readonly (readonly [
    name: string,
    bytes: number,
    allocate: () => ArrayBufferLike | NodeJS.TypedArray,
  ])[] = [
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
    ["BigInt64Array.of", 16, () => BigInt64Array.of(1n, 2n)],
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
    ["Buffer.from(string)", 6, () => Buffer.from("h\u00E9llo")],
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

describe("NativeMemoryBudget", () => {
  it("measures live native memory as external memory alone, so each backing store counts once", () => {
    const before = liveNativeBytes()
    const held = new ArrayBuffer(MiB)
    const grew = liveNativeBytes() - before
    assert.strictEqual(held.byteLength, MiB)

    assert.isBelow(grew, 1.5 * MiB)
  })

  it("charges every allocator exactly once, by what it would allocate, before it runs", () => {
    const table = allocators()
    const budget = installNativeMemoryBudget(liveNativeBytes() + 64 * MiB, noBreach)
    const charged: (readonly [string, number])[] = []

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
    const kept: Uint8Array[] = []
    let refused: unknown
    let peak = 0
    const budget = installNativeMemoryBudget(maxNativeBytes, noBreach)

    try {
      const seed = new Uint8Array(MiB)

      for (let copy = 0; copy < 64 && refused === undefined; copy += 1) {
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
    const error = refused
    assert.strictEqual(error.requested, MiB, "a copy, charged its receiver's whole size")
    const { requested, used } = assertRefusedBeforeAllocating(error.message, maxNativeBytes)
    assert.strictEqual(requested, MiB)
    assert.strictEqual(used, error.used)
    assert.isAtMost(peak, maxNativeBytes, "the live total never crossed the budget")

    assert.isAtLeast(kept.length, 2)
    assert.isBelow(kept.length, 64)
    assert.strictEqual(budget.breach(), refused)
  })

  it("charges every typed array constructor and SharedArrayBuffer by element size before it allocates, refuses one at the budget, and puts them all back", () => {
    const headroom = 64 * 1024
    const all = allTypedArrays()
    assert.includeMembers(
      all.map(([name]) => name),
      ["Int8Array", "Uint32Array", "Float64Array", "BigUint64Array"]
    )

    for (const [name, Original, item] of all) {
      const size = Original.BYTES_PER_ELEMENT
      const maxNativeBytes = liveNativeBytes() + headroom
      const charged: number[] = []
      let patched = false
      let refused: unknown
      const budget = installNativeMemoryBudget(maxNativeBytes, noBreach)

      try {
        const Charged = required(typedArrayConstructor(name))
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

        try {
          assert.fail(`Unexpectedly allocated ${new Charged(64 * MiB).byteLength} bytes`)
        } catch (error) {
          refused = error
        }
      } finally {
        budget.uninstall()
      }

      assert.isTrue(patched, `${name} was patched while installed`)
      assert.deepStrictEqual(charged, [256 * size, 3 * size, 2 * size], `${name} charged once, at ${size} bytes each`)
      assert.instanceOf(refused, NativeMemoryLimitError, name)
      assert.strictEqual(refused.requested, 64 * MiB * size, name)
      assertRefusedBeforeAllocating(refused.message, maxNativeBytes)
      assert.strictEqual(budget.breach(), refused)

      assert.strictEqual(typedArrayConstructor(name), Original, `${name} is put back`)
      assert.strictEqual(new Original(256).byteLength, 256 * size)
    }

    const OriginalShared = globalThis.SharedArrayBuffer
    const maxNativeBytes = liveNativeBytes() + headroom
    const charged: number[] = []
    let refused: unknown
    const budget = installNativeMemoryBudget(maxNativeBytes, noBreach)

    try {
      assert.notStrictEqual(globalThis.SharedArrayBuffer, OriginalShared)

      for (const allocate of [
        () => new SharedArrayBuffer(1024),

        () => construct(SharedArrayBuffer, 16, { maxByteLength: 4096 }),
      ]) {
        const before = budget.allocated()
        allocate()
        charged.push(budget.allocated() - before)
      }

      try {
        assert.fail(`Unexpectedly allocated ${new SharedArrayBuffer(64 * MiB).byteLength} bytes`)
      } catch (error) {
        refused = error
      }
    } finally {
      budget.uninstall()
    }

    assert.deepStrictEqual(charged, [1024, 4096])
    assert.instanceOf(refused, NativeMemoryLimitError)
    assert.strictEqual(refused.requested, 64 * MiB)
    assertRefusedBeforeAllocating(refused.message, maxNativeBytes)
    assert.strictEqual(globalThis.SharedArrayBuffer, OriginalShared)
    assert.strictEqual(new SharedArrayBuffer(1024).byteLength, 1024)
  })

  it("Buffer.from(string) right up to a tight budget never lets Node refill its pool past it: each buffer is its own", () => {
    const text = "x".repeat(1024)
    assert.isBelow(text.length, Buffer.poolSize / 2)
    const maxNativeBytes = liveNativeBytes() + Buffer.poolSize / 2
    const made: Buffer[] = []
    let refused: unknown
    let peak = 0
    const budget = installNativeMemoryBudget(maxNativeBytes, noBreach)

    try {
      for (let attempt = 0; attempt < (64 * MiB) / text.length && refused === undefined; attempt += 1) {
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
    const { requested } = assertRefusedBeforeAllocating(refused.message, maxNativeBytes)
    assert.strictEqual(requested, text.length)
    assert.isAtMost(peak, maxNativeBytes, "no pool refill took the live total past the budget")
    assert.isAtLeast(made.length, Math.floor(Buffer.poolSize / 2 / text.length) - 2)

    for (const buffer of made) {
      assert.strictEqual(buffer.byteOffset, 0)
      assert.strictEqual(buffer.buffer.byteLength, text.length)
      assert.strictEqual(buffer.toString("latin1"), text)
    }
  })

  it("every Buffer allocator makes what Node makes, unpooled, and refuses what Node refuses", () => {
    const a = Buffer.from([1, 2, 3])
    const b = Buffer.from([4, 5])

    const cases: readonly (readonly [name: string, allocate: () => ArrayBufferLike | NodeJS.TypedArray | number])[] = [
      ["from(utf8)", () => Buffer.from("h\u00E9llo w\u00F6rld")],
      ["from(empty)", () => Buffer.from("")],
      ["from(hex)", () => Buffer.from("68656c6c6f", "hex")],
      ["from(hex), partly invalid", () => Buffer.from("6865zz6c", "hex")],
      ["from(base64)", () => Buffer.from("aGVsbG8=", "base64")],
      ["from(base64url)", () => Buffer.from("aGVsbG8", "base64url")],
      ["from(latin1)", () => Buffer.from("h\u00E9llo", "latin1")],
      ["from(utf16le)", () => Buffer.from("h\u00E9", "utf16le")],
      ["from(string, unknown encoding)", () => invoke(Buffer, "from", "x", "nope")],
      ["from(array)", () => Buffer.from([1, 256, -1, 3.7])],
      ["from(Uint16Array), element by element", () => invoke(Buffer, "from", new Uint16Array([1, 513]))],
      ["from(array-like)", () => invoke(Buffer, "from", { length: 3, 0: 7, 2: 9 })],
      ["from({ type: Buffer, data })", () => invoke(Buffer, "from", { type: "Buffer", data: [4, 5] })],
      ["from(String object)", () => invoke(Buffer, "from", "text")],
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

    const expected = cases.map(([name, allocate]) => [name, outcome(allocate)] as const)
    const pooled: string[] = []
    const budget = installNativeMemoryBudget(liveNativeBytes() + 64 * MiB, noBreach)
    let actual: readonly (readonly [string, ReturnType<typeof outcome>])[]

    try {
      actual = cases.map(
        ([name, allocate]) =>
          [
            name,
            outcome(allocate, (made) => {
              if (made.length > 0 && (made.byteOffset !== 0 || made.buffer.byteLength >= Buffer.poolSize / 2)) {
                pooled.push(name)
              }
            }),
          ] as const
      )
    } finally {
      budget.uninstall()
    }

    assert.deepStrictEqual(actual, expected)
    assert.deepStrictEqual(pooled, [])
    assert.isUndefined(budget.breach())
    assert.deepStrictEqual(
      expected.flatMap(([name, result]) => ("refused" in result ? [name] : [])),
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

  it("every length, offset, maxByteLength and string a guest passes is converted once, and the native call is given what was charged", () => {
    const big = 64 * MiB

    const sliced = new ArrayBuffer(1024)
    const moved = new ArrayBuffer(1024)
    const fixed = new ArrayBuffer(1024)
    const viewed = new ArrayBuffer(1024)

    const shared = new SharedArrayBuffer(1024)
    const bytes = new Uint8Array(1024)

    const cases: readonly (readonly [
      name: string,
      charged: number,
      made: number,
      run: () => readonly [number, number],
    ])[] = [
      [
        "new ArrayBuffer(length)",
        1024,
        1024,
        () => {
          const length = shifting(1024, big)

          return [construct(ArrayBuffer, length.value).byteLength, length.asked.times]
        },
      ],
      [
        "new ArrayBuffer(length, { maxByteLength })",
        4096,
        4096,
        () => {
          const max = shifting(4096, big)

          return [maxLength(construct(ArrayBuffer, 16, { maxByteLength: max.value })), max.asked.times]
        },
      ],
      [
        "new SharedArrayBuffer(length)",
        1024,
        1024,
        () => {
          const length = shifting(1024, big)

          return [construct(SharedArrayBuffer, length.value).byteLength, length.asked.times]
        },
      ],
      [
        "new SharedArrayBuffer(length, { maxByteLength })",
        4096,
        4096,
        () => {
          const max = shifting(4096, big)

          return [maxLength(construct(SharedArrayBuffer, 16, { maxByteLength: max.value })), max.asked.times]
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
              reads += 1

              return reads === 1 ? 4096 : big
            },
          }

          return [maxLength(construct(SharedArrayBuffer, 16, options)), reads]
        },
      ],
      [
        "ArrayBuffer.prototype.slice",
        512,
        512,
        () => {
          const end = shifting(512, 1024)

          return [invoke(sliced, "slice", 0, end.value).byteLength, end.asked.times]
        },
      ],
      [
        "SharedArrayBuffer.prototype.slice",
        512,
        512,
        () => {
          const end = shifting(512, 1024)

          return [invoke(shared, "slice", 0, end.value).byteLength, end.asked.times]
        },
      ],
      [
        "ArrayBuffer.prototype.transfer",
        256,
        256,
        () => {
          const length = shifting(256, big)

          return [invoke(moved, "transfer", length.value).byteLength, length.asked.times]
        },
      ],
      [
        "ArrayBuffer.prototype.transferToFixedLength",
        256,
        256,
        () => {
          const length = shifting(256, big)

          return [invoke(fixed, "transferToFixedLength", length.value).byteLength, length.asked.times]
        },
      ],
      [
        "new Uint8Array(ArrayBuffer, offset, length), a free view",
        0,
        256,
        () => {
          const length = shifting(256, 1024)

          return [construct(Uint8Array, viewed, 0, length.value).byteLength, length.asked.times]
        },
      ],
      [
        "%TypedArray%.prototype.slice",
        100,
        100,
        () => {
          const end = shifting(100, 1024)

          return [invoke(bytes, "slice", 0, end.value).byteLength, end.asked.times]
        },
      ],
      [
        "TextEncoder.prototype.encode",
        9,
        3,
        () => {
          let asked = 0

          const text = {
            toString: () => {
              asked += 1

              return asked === 1 ? "abc" : "x".repeat(4096)
            },
          }

          return [invoke(new TextEncoder(), "encode", text).byteLength, asked]
        },
      ],
    ]

    const results: (readonly [string, number, number, number])[] = []
    const budget = installNativeMemoryBudget(liveNativeBytes() + 4 * MiB, noBreach)

    try {
      for (const sample of cases) {
        const [name] = sample
        const before = budget.allocated()
        const [made, asked] = sample[3]()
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
    const made: (readonly [string, number, number])[] = []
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
      const { requested } = assertRefusedBeforeAllocating(refused.message, maxNativeBytes)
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
        asked += 1
        throw new Error("a spoofed length")
      },
    })
    const lying = new Uint16Array([258, 4])
    Object.defineProperty(lying, "length", {
      get: () => {
        asked += 1

        return 64 * MiB
      },
    })
    const results: Buffer[] = []
    const budget = installNativeMemoryBudget(liveNativeBytes() + 4 * MiB, noBreach)

    try {
      results.push(fromBuffer(throwing), fromBuffer(lying))
    } finally {
      budget.uninstall()
    }

    assert.strictEqual(asked, 0)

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
      const length = 600_000
      const maxNativeBytes = liveNativeBytes() + MiB
      const kept: ArrayBuffer[] = []
      let reads = 0

      const source = new Proxy(
        { length },
        {
          get: (_target, key) => {
            if (Predicate.isString(key) && /^\d+$/u.test(key)) {
              reads += 1

              if (key === "0") {
                kept.push(new ArrayBuffer(600 * 1024))
              }

              return 1
            }

            return key === "length" ? length : undefined
          },
        }
      )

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
      const { requested } = assertRefusedBeforeAllocating(refused.message, maxNativeBytes)
      assert.strictEqual(requested, length, `${name}: the whole copy, admitted again after item 0`)
      assert.strictEqual(reads, 1, `${name}: no item after the getter that took the headroom was read`)
      assert.strictEqual(budget.allocated(), 600 * 1024, `${name}: only the getter's own buffer was allocated`)
      assert.strictEqual(kept.length, 1)
    }
  })

  it("Uint8Array.from over an array-like reads, maps and writes each item in turn, as the native method does: a mapFn that changes the next item is seen", () => {
    const native = mapChangingSource()
    const budget = installNativeMemoryBudget(liveNativeBytes() + 4 * MiB, noBreach)
    let budgeted: number[]

    try {
      budgeted = mapChangingSource()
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
        reads += 1

        return reads === 1 ? 4096 : 1
      },
      0: 7,
    }

    let dataReads = 0

    const data = new Proxy([7, 8], {
      get: (target, key) => {
        if (key === "length") {
          dataReads += 1

          return dataReads === 1 ? 4096 : 2
        }

        return Predicate.isString(key) ? target[Number(key)] : undefined
      },
    })

    const results: Buffer[] = []
    const budget = installNativeMemoryBudget(liveNativeBytes() + 4 * MiB, noBreach)

    try {
      results.push(fromBuffer(shrinking), fromBuffer({ type: "Buffer", data }))
    } finally {
      budget.uninstall()
    }

    assert.strictEqual(reads, 1)
    assert.strictEqual(dataReads, 1)
    const fromShrinking = required(results[0])
    const fromData = required(results[1])
    assert.strictEqual(fromShrinking.length, 4096)
    assert.strictEqual(fromData.length, 4096)

    assert.isTrue(fromShrinking.every((byte, index) => byte === (index === 0 ? 7 : 0)))
    assert.deepStrictEqual([...fromData.subarray(0, 2)], [7, 8])
    assert.isTrue(fromData.subarray(2).every((byte) => byte === 0))
    assert.strictEqual(budget.allocated(), 2 * 4096)
  })

  it("Buffer.concat reads each item once and refuses an invalid one itself: never falling through to Node's pooled concat", () => {
    const valid = Buffer.from([1, 2, 3])
    let reads = 0
    const list = [valid, valid]

    Object.defineProperty(list, 1, {
      get: () => {
        reads += 1

        return reads === 1 ? "not bytes" : valid
      },
    })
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
    assert.strictEqual(Predicate.hasProperty(refused, "code") ? refused.code : undefined, "ERR_INVALID_ARG_TYPE")
    assert.match(refused.message, /^The "list\[1\]" argument must be an instance of Buffer or Uint8Array\./u)
    assert.strictEqual(reads, 1)
    assert.strictEqual(budget.allocated(), 0)
    assert.isUndefined(budget.breach())
  })

  it("once breached, every allocator refuses at once, a free view included; uninstalled, they all run again", () => {
    const table = allocators()
    const breaches: NativeMemoryLimitError[] = []
    let first: unknown
    const refusals: (readonly [string, boolean])[] = []

    const budget = installNativeMemoryBudget(liveNativeBytes() + MiB, (breach) => {
      breaches.push(breach)
    })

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
    const firstRefusal = first
    assertRefusedBeforeAllocating(firstRefusal.message, firstRefusal.maxNativeBytes)
    assert.deepStrictEqual(
      refusals,
      table.map(([name]) => [name, true] as const)
    )
    assert.strictEqual(budget.breach(), first)

    assert.deepStrictEqual(breaches, [])

    for (const allocation of allocators()) {
      allocation[2]()
    }
  })
})

const decodeReplyLine = (line: string) => Schema.decodeSync(PreviewReplyJson)(line.trimEnd())

const utf8 = (line: string) => Buffer.byteLength(line, "utf-8")

describe("PreviewProtocol", () => {
  it("a refusal fits the smallest reply budget, whatever its message and byte count", () => {
    for (const reason of ["reply-size", "memory"] as const) {
      for (const message of ["", "x".repeat(10_000), "€".repeat(4000), "🧨".repeat(3000)]) {
        const line = limitExceededLine(reason, Number.MAX_SAFE_INTEGER, message, MinPreviewReplyBytes)
        assert.isAtMost(utf8(line), MinPreviewReplyBytes)
        assert.isTrue(line.endsWith("\n"))
        const reply = decodeReplyLine(line)
        assert.strictEqual(reply._tag, "LimitExceeded")
      }
    }

    const whole = limitExceededLine("memory", 1, "over", MinPreviewReplyBytes)
    assert.deepStrictEqual(
      decodeReplyLine(whole),
      PreviewReplySchema.cases.LimitExceeded.make({
        reason: "memory",
        bytes: 1,
        message: "over",
      })
    )
  })

  it.prop(
    "for every schema-valid reply budget, an oversized answer becomes a refusal within it",
    {
      maxReplyBytes: Schema.Int.check(Schema.isBetween({ minimum: MinPreviewReplyBytes, maximum: 4096 })),
      filler: Schema.String,
    },
    ({ filler, maxReplyBytes }) => {
      const error = new FlowVmError({ message: `${filler}${"y".repeat(8192)}` })
      const line = boundedReplyLine(PreviewReplySchema.cases.Refused.make({ error }), maxReplyBytes)
      assert.isAtMost(utf8(line), maxReplyBytes)
      const reply = decodeReplyLine(line)
      assert.strictEqual(reply._tag, "LimitExceeded")

      if (Predicate.isTagged(reply, "LimitExceeded")) {
        assert.strictEqual(reply.reason, "reply-size")
      }
    }
  )
})
