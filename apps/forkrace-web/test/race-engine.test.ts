import { assert, describe, it as unit, layer } from "@effect/vitest"
import { attachWorkerEndpoint } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Deferred, Effect, Fiber, Layer, Predicate, Schema } from "effect"

import { bundledSource } from "#domain/bundled-source"
import { lineDiff } from "#domain/diff"
import { searchAlert, searchStaleness } from "#domain/outcomes"
import { defaultCamera, playbackOf, scheduleKeyOf, snapshotAt, spansOf } from "#domain/playback"
import { CheckoutSnapshotSchema, SearchSnapshotSchema, RaceReportSchema, visiblePageKey } from "#domain/race"
import type { RaceReport, ScheduleRun } from "#domain/race"
import { RaceProtocol } from "#domain/race-protocol"
import { scenarioIds, scenarioMeta } from "#domain/scenario-catalog"
import { MAX_BRANCHES, prLineOf } from "#domain/source-transform"

import type { TraceEvent } from "../src/domain/race.ts"
import { raceEngineSource } from "../src/guest/race.guest.bundle.ts"
import { makeWorkerEngine, RaceEngine } from "../src/services/race-engine.ts"
import { BundledRaces, race, requestFor, required } from "./fixtures.ts"
import { LoopbackWorker } from "./loopback-worker.ts"

const schedulesOf = (report: RaceReport): readonly ScheduleRun[] => report.cameras.flatMap((camera) => camera.schedules)

const assertAllAnswered = (report: RaceReport, expected: readonly string[]) => {
  assert.isAbove(report.explored, 0)

  for (const run of schedulesOf(report)) {
    const at = JSON.stringify(run.schedule)
    const requests = run.trace.filter((event) => event.kind === "request")
    const answered = new Set(run.trace.flatMap((event) => (event.kind === "response" ? [event.call] : [])))
    assert.sameMembers(
      requests.map((event) => event.label.split("(")[0]),
      [...expected],
      at
    )

    for (const request of requests) {
      assert.isTrue(answered.has(request.call), `${request.label} unanswered ${at}`)
    }

    const last = required(run.trace.at(-1)).snapshot
    assert.isTrue(Predicate.isTagged(last, "checkout") && last.busy === 0, `busy at the end ${at}`)
  }
}

const assertResumptions = (trace: readonly TraceEvent[]) => {
  const requests = new Map<number, TraceEvent>()
  const answered = new Set<number>()

  for (const event of trace) {
    if (event.kind === "request") {
      assert.isNotNull(event.call, `t${event.tick} request without a call`)
      requests.set(event.call, event)
    }

    if (event.kind !== "response") {
      continue
    }

    const request = requests.get(event.call ?? -1)
    assert.isDefined(request, `t${event.tick} answers no request`)
    assert.isBelow(request.tick, event.tick)
    assert.strictEqual(request.lane, event.lane)
    assert.isFalse(answered.has(required(event.call)), `t${event.tick} answers call ${event.call} twice`)
    answered.add(required(event.call))

    const between = trace
      .slice(request.tick, event.tick - 1)
      .filter((step) => step.lane === event.lane && step.kind !== "fault")

    for (const step of between) {
      assert.isTrue(
        step.kind === "request" || step.kind === "response",
        `t${step.tick} runs lane ${event.lane} while call ${event.call} is open`
      )
    }
  }
}

const assertBookkeeping = (report: RaceReport) => {
  const schedules = schedulesOf(report)
  assert.strictEqual(schedules.length, report.explored)
  assert.strictEqual(report.clean + report.incidents, report.explored)
  assert.strictEqual(
    report.cameras.filter((camera) => camera.verdict === "clean").reduce((n, camera) => n + camera.schedules.length, 0),
    report.clean
  )

  assert.strictEqual(new Set(schedules.map((run) => JSON.stringify(run.schedule))).size, schedules.length)

  const verdicts = report.cameras.map((camera) => camera.verdict)
  assert.deepStrictEqual(
    verdicts,
    verdicts.toSorted((a, b) => Number(a === "incident") - Number(b === "incident"))
  )
  assert.strictEqual(
    new Set(report.cameras.map((camera) => JSON.stringify(camera.snapshot))).size,
    report.cameras.length
  )

  for (const [index, camera] of report.cameras.entries()) {
    assert.strictEqual(camera.id, `CAM ${String(index + 1).padStart(2, "0")}`)

    for (const run of camera.schedules) {
      for (const [i, event] of run.trace.entries()) {
        assert.strictEqual(event.tick, i + 1)
      }

      assert.strictEqual(visiblePageKey(run.trace.at(-1)?.snapshot ?? report.initial), visiblePageKey(camera.snapshot))
      assert.strictEqual(run.traceCapped, run.trace.at(-1)?.kind === "cap")
      assertResumptions(run.trace)
    }
  }

  assert.strictEqual(
    report.capped,
    schedules.some((run) => run.traceCapped)
  )

  assert.isAtLeast(report.branches, report.explored)
}

const assertLines = (report: RaceReport, source: string) => {
  const lines = source.split("\n")

  for (const run of schedulesOf(report)) {
    for (const event of run.trace) {
      if (event.line === null) {
        continue
      }

      const text = lines[event.line - 1] ?? ""
      const call = /^(?:[\w ]*?)(?<method>\w+)\(/u.exec(event.label)?.groups?.method

      if (event.kind === "request" && call !== undefined && /^[a-z]/u.test(call) && !event.label.startsWith("GET")) {
        assert.include(text, `ctx.${call}`, `t${event.tick} ${event.label}`)
      }

      if (event.kind === "guard" && /^(?:ui|session)\./u.test(event.label)) {
        assert.isNotNull(event.line, `t${event.tick} ${event.label}`)
        assert.include(text, required(event.label.split(" ")[0]), `t${event.tick} ${event.label}`)
      }
    }
  }
}

layer(Layer.mergeAll(RaceEngine.layerInline, BundledRaces.layer), {
  excludeTestServices: true,
})("RaceEngine", (it) => {
  describe("01 Checkout", () => {
    it.effect("finds the double charge in exactly the 4 of 6 schedules where both clicks pass the check", () =>
      Effect.gen(function* checkFindsTheDoubleChargeInExactlyThe() {
        const { report } = (yield* BundledRaces).checkoutBuggy
        assertBookkeeping(report)
        assertLines(report, bundledSource.checkout.buggy)
        assert.strictEqual(report.explored, 6)
        assert.isFalse(report.truncated)
        assert.strictEqual(report.clean, 2)
        assert.strictEqual(report.incidents, 4)
        assert.deepStrictEqual(
          report.cameras.map((camera) => [camera.verdict, camera.schedules.length, camera.verdictLabel]),
          [
            ["clean", 2, "$98.00 CHARGED"],
            ["incident", 4, "2 CHARGES · $196.00"],
          ]
        )
        const incident = required(report.cameras[1])
        assert.deepStrictEqual(
          incident.snapshot,
          CheckoutSnapshotSchema.make({
            charges: [98, 98],
            charged: 196,
            confirmations: 2,
            orderConfirmed: true,
            busy: 0,
            ignored: 0,
            invalid: 0,
          })
        )

        for (const run of incident.schedules) {
          const reads = run.trace.filter((event) => event.kind === "guard")
          assert.deepStrictEqual(
            reads.map((event) => event.label),
            ["ui.orderConfirmed → false", "ui.orderConfirmed → false"]
          )

          assert.deepStrictEqual(
            reads.map((event) => event.line),
            [8, 8]
          )
          assert.strictEqual(run.trace.filter((event) => event.kind === "fault").length, 1)
        }
      })
    )

    it.effect("records each response where its click really resumed: the double charge never answers Click #2", () =>
      Effect.gen(function* checkRecordsEachResponseWhereItsClickReally() {
        const { report } = (yield* BundledRaces).checkoutBuggy
        const incident = required(report.cameras[1])
        assert.strictEqual(incident.id, "CAM 02")

        const run = incident.schedules.find((candidate) => candidate.schedule.slice(0, 3).join(",") === "0,0,0")
        assert.isDefined(run)
        const steps = run.trace.map((event) => [event.tick, event.lane, event.kind, event.label, event.line])
        assert.deepStrictEqual(steps, [
          [1, 0, "request", "validateCart(#1)", 7],
          [2, 1, "request", "validateCart(#2)", 7],
          [3, 0, "response", "validateCart ✓ $98.00", 7],
          [4, 0, "guard", "ui.orderConfirmed → false", 8],
          [5, 0, "request", "chargeCard(#1, $98.00)", 9],
          [6, 1, "response", "validateCart ✓ $98.00", 7],
          [7, 1, "guard", "ui.orderConfirmed → false", 8],
          [8, 1, "request", "chargeCard(#2, $98.00)", 9],

          [9, 1, "fault", "DOUBLE CHARGE", 9],
          [10, 0, "response", "chargeCard ✓ rcpt_1", 9],
          [11, 0, "state", "confirmOrder(#1)", 10],
          [12, 1, "response", "chargeCard ✓ rcpt_2", 9],
          [13, 1, "state", "confirmOrder(#2)", 10],
        ])

        const calls = run.trace.filter((event) => event.call !== null).map((event) => [event.kind, event.call])
        assert.deepStrictEqual(calls, [
          ["request", 1],
          ["request", 2],
          ["response", 1],
          ["request", 3],
          ["response", 2],
          ["request", 4],
          ["response", 3],
          ["response", 4],
        ])
      })
    )

    it.effect("explores a single schedule once the lock is taken before the first await, and it's clean", () =>
      Effect.gen(function* checkExploresASingleScheduleOnceTheLock() {
        const { report } = (yield* BundledRaces).checkoutFixed
        assertBookkeeping(report)
        assertLines(report, bundledSource.checkout.fixed)
        assert.strictEqual(report.explored, 1)
        assert.strictEqual(report.incidents, 0)
        const { trace } = required(required(report.cameras[0]).schedules[0])
        assert.include(
          trace.map((event) => event.label),
          "ignoreClick(#2)"
        )
      })
    )

    it.effect("brings the double charge back when an edit moves the lock after the first await", () =>
      Effect.gen(function* checkBringsTheDoubleChargeBackWhenAn() {
        const late = bundledSource.checkout.fixed.replace(
          "  inFlight = true\n  try {\n    const cart = await ctx.validateCart(clickId)\n",
          "  try {\n    const cart = await ctx.validateCart(clickId)\n    inFlight = true\n"
        )

        assert.notStrictEqual(late, bundledSource.checkout.fixed)
        const { edited, report } = yield* race(requestFor("checkout", "fixed", late))
        assert.isTrue(edited)
        assertBookkeeping(report)

        assert.strictEqual(report.explored, 6)
        assert.isAbove(report.incidents, 0)
        assert.include(
          report.cameras.map((camera) => camera.verdictLabel),
          "2 CHARGES · $196.00"
        )
      })
    )
  })

  describe("edited PRs are judged on what they did", () => {
    it.effect("keeps two requests started together open: starting the second answers neither", () =>
      Effect.gen(function* checkKeepsTwoRequestsStartedTogetherOpenStarting() {
        const together = [
          "export default async function f(ctx, id) {",
          "  await Promise.all([ctx.validateCart(1), ctx.validateCart(2)])",
          "  ctx.confirmOrder(id)",
          "}",
        ].join("\n")

        const { report } = yield* race(requestFor("checkout", "buggy", together))
        assertBookkeeping(report)
        assertLines(report, together)

        for (const run of schedulesOf(report)) {
          for (const lane of [0, 1]) {
            const own = run.trace.filter((event) => event.lane === lane)
            const requests = own.flatMap((event) => (event.kind === "request" ? [event.tick] : []))
            const responses = own.flatMap((event) => (event.kind === "response" ? [event.tick] : []))
            assert.lengthOf(requests, 2, `lane ${lane} ${JSON.stringify(run.schedule)}`)
            assert.lengthOf(responses, 2, `lane ${lane} ${JSON.stringify(run.schedule)}`)

            assert.isBelow(
              Math.max(...requests),
              Math.min(...responses),
              `lane ${lane} ${JSON.stringify(run.schedule)}`
            )
          }
        }
      })
    )

    it.effect(
      "answers both calls of an awaited Promise.all when the lane reads one result, and leaves nothing busy",
      () =>
        Effect.gen(function* checkAnswersBothCallsOfAnAwaitedPromise() {
          const both = [
            "export default async function f(ctx, id) {",
            "  const [, receipt] = await Promise.all([ctx.validateCart(id), ctx.chargeCard(id, 98)])",
            "  return receipt.amount",
            "}",
          ].join("\n")

          const { report } = yield* race(requestFor("checkout", "buggy", both))
          assertBookkeeping(report)

          assertAllAnswered(report, ["validateCart", "validateCart", "chargeCard", "chargeCard"])

          for (const camera of report.cameras) {
            assert.strictEqual(camera.verdictLabel, "2 CHARGES · $196.00")
            assert.strictEqual(
              camera.summary,
              "The card was charged 2 times ($196.00), and the order was never confirmed."
            )
          }
        })
    )

    it.effect("answers both calls of an awaited Promise.all when the lane reads only the cart", () =>
      Effect.gen(function* checkAnswersBothCallsOfAnAwaitedPromise() {
        const cartOnly = [
          "export default async function f(ctx, id) {",
          "  const [cart] = await Promise.all([ctx.validateCart(id), ctx.chargeCard(id, 98)])",
          "  return cart.total",
          "}",
        ].join("\n")

        const { report } = yield* race(requestFor("checkout", "buggy", cartOnly))
        assertBookkeeping(report)
        assertAllAnswered(report, ["validateCart", "validateCart", "chargeCard", "chargeCard"])
      })
    )

    it.effect("answers both calls of an awaited Promise.all when the lane reads neither result", () =>
      Effect.gen(function* checkAnswersBothCallsOfAnAwaitedPromise() {
        const neither = [
          "export default async function f(ctx, id) {",
          "  await Promise.all([ctx.validateCart(id), ctx.chargeCard(id, 98)])",
          "}",
        ].join("\n")

        const { report } = yield* race(requestFor("checkout", "buggy", neither))
        assertBookkeeping(report)
        assertAllAnswered(report, ["validateCart", "validateCart", "chargeCard", "chargeCard"])
      })
    )

    it.effect("answers a lane's last awaited call when the lane returns without another step", () =>
      Effect.gen(function* checkAnswersALaneSLastAwaitedCall() {
        const last = ["export default async function f(ctx, id) {", "  await ctx.validateCart(id)", "}"].join("\n")
        const { report } = yield* race(requestFor("checkout", "buggy", last))
        assertBookkeeping(report)
        assertAllAnswered(report, ["validateCart", "validateCart"])
        assert.isFalse(report.truncated)
      })
    )

    it.effect("never answers a request while the lane is still evaluating the next one's arguments", () =>
      Effect.gen(function* checkNeverAnswersARequestWhileTheLane() {
        const together = [
          "export default async function f(ctx, path) {",
          '  const [billing, profile] = await Promise.all([ctx.request("/billing", ctx.session.accessToken), ctx.request("/profile", ctx.session.accessToken)])',
          '  ctx.render("/billing", billing)',
          '  ctx.render("/profile", profile)',
          "}",
        ].join("\n")

        const { report } = yield* race(requestFor("auth", "buggy", together))
        assertBookkeeping(report)
        assert.isFalse(report.truncated)
        assert.isAbove(report.explored, 0)

        for (const run of schedulesOf(report)) {
          for (const lane of [0, 1]) {
            const own = run.trace.filter((event) => event.lane === lane)
            const requests = own.flatMap((event) => (event.kind === "request" ? [event.tick] : []))
            const responses = own.flatMap((event) => (event.kind === "response" ? [event.tick] : []))
            assert.lengthOf(requests, 2, `lane ${lane} ${JSON.stringify(run.schedule)}`)
            assert.lengthOf(responses, 2, `lane ${lane} ${JSON.stringify(run.schedule)}`)
            assert.isBelow(
              Math.max(...requests),
              Math.min(...responses),
              `lane ${lane} ${JSON.stringify(run.schedule)}`
            )
          }
        }
      })
    )

    it.effect("says a dropdown's items match no query, rather than blaming an older response", () =>
      Effect.gen(function* checkSaysADropdownSItemsMatchNo() {
        const unrelated = bundledSource.search.buggy.replace(
          "ctx.setResults(query, items)",
          'ctx.setResults("coffee", ["unrelated"])'
        )

        assert.notStrictEqual(unrelated, bundledSource.search.buggy)
        const { report } = yield* race(requestFor("search", "buggy", unrelated))
        assertBookkeeping(report)
        assert.deepStrictEqual([report.explored, report.clean, report.incidents], [6, 0, 6])
        assert.lengthOf(report.cameras, 1)
        const camera = required(report.cameras[0])
        assert.strictEqual(camera.verdictLabel, "WRONG ITEMS · “coffee”")
        assert.include(camera.summary, "the dropdown items do not match the current query")

        for (const run of camera.schedules) {
          for (const write of run.trace.filter((event) => event.label.startsWith("setResults"))) {
            assert.strictEqual(write.detail, "The dropdown now shows 1 item under “coffee”.")
          }
        }

        assert.notInclude(camera.summary, "older response")
        const { snapshot } = camera
        assert.isTrue(Predicate.isTagged(snapshot, "search"))

        if (!Predicate.isTagged(snapshot, "search")) {
          return
        }

        assert.deepInclude(snapshot, { input: "coffee", resultsFor: "coffee", items: ["unrelated"] })
        const alert = (s: typeof snapshot) => searchAlert(s, searchStaleness(s).listOwner)
        assert.isTrue(searchStaleness(snapshot).stale)
        assert.strictEqual(alert(snapshot), "Box says “coffee” · items don't match query")
        assert.strictEqual(
          alert({ ...snapshot, items: ["cocoa", "coconut", "cold brew"] }),
          "Box says “coffee” · list is for “co”"
        )
        assert.strictEqual(alert({ ...snapshot, items: [] }), "Box says “coffee” · list is empty")
      })
    )

    it.effect("describes one charge shared by two confirmations as what it is", () =>
      Effect.gen(function* checkDescribesOneChargeSharedByTwoConfirmations() {
        const shared = [
          "let charge = null",
          "export default async function f(ctx, id) {",
          "  if (charge === null) charge = ctx.chargeCard(id, 98)",
          "  const receipt = await charge",
          "  ctx.confirmOrder(id, receipt)",
          "}",
        ].join("\n")

        const { report } = yield* race(requestFor("checkout", "buggy", shared))
        assertBookkeeping(report)
        assert.isAbove(report.explored, 0)

        for (const camera of report.cameras) {
          assert.isTrue(
            Predicate.isTagged(camera.snapshot, "checkout") &&
              camera.snapshot.charges.length === 1 &&
              camera.snapshot.confirmations === 2
          )
          assert.strictEqual(camera.summary, "The card was charged once ($98.00), with 2 confirmation writes.")
          assert.notInclude(camera.summary, "did nothing")
        }
      })
    )

    it.effect("flags a PR that charges the wrong amount, even once", () =>
      Effect.gen(function* checkFlagsAPRThatChargesTheWrong() {
        const cheap = bundledSource.checkout.fixed.replace(
          "ctx.chargeCard(clickId, cart.total)",
          "ctx.chargeCard(clickId, 1)"
        )

        assert.notStrictEqual(cheap, bundledSource.checkout.fixed)
        const { report } = yield* race(requestFor("checkout", "fixed", cheap))
        assertBookkeeping(report)
        assert.strictEqual(report.clean, 0)
        assert.deepStrictEqual(
          report.cameras.map((camera) => [camera.verdict, camera.verdictLabel]),
          [["incident", "WRONG AMOUNT · $1.00"]]
        )
        const final = required(report.cameras[0]).snapshot
        assert.isTrue(
          Predicate.isTagged(final, "checkout") &&
            final.orderConfirmed &&
            final.charges.length === 1 &&
            final.charged === 1
        )
        assert.include(
          required(required(report.cameras[0]).schedules[0]).trace.map((event) => event.label),
          "WRONG AMOUNT"
        )
      })
    )

    it.effect("refuses a charge of NaN, or of a negative amount, instead of passing it as $98.00", () =>
      Effect.gen(function* checkRefusesAChargeOfNaNOrOf() {
        for (const amount of ["NaN", "-5", "Infinity", '"98"']) {
          const odd = bundledSource.checkout.fixed.replace(
            "ctx.chargeCard(clickId, cart.total)",
            `ctx.chargeCard(clickId, ${amount})`
          )

          assert.notStrictEqual(odd, bundledSource.checkout.fixed)
          const { report } = yield* race(requestFor("checkout", "fixed", odd))
          assertBookkeeping(report)
          assert.strictEqual(report.clean, 0, amount)
          assert.deepStrictEqual(
            report.cameras.map((camera) => [camera.verdict, camera.verdictLabel]),
            [["incident", "INVALID AMOUNT"]],
            amount
          )
          const final = required(report.cameras[0]).snapshot
          assert.isTrue(
            Predicate.isTagged(final, "checkout") &&
              final.invalid === 1 &&
              final.charges.length === 0 &&
              final.charged === 0,
            amount
          )
          const labels = required(required(report.cameras[0]).schedules[0]).trace.map((event) => event.label)
          assert.include(labels, "INVALID AMOUNT", amount)
          assert.notInclude(labels.join(" "), "$98.00)", amount)
        }
      })
    )

    it.effect("never grades a branch clean while a lane is still suspended on a promise that never settles", () =>
      Effect.gen(function* checkNeverGradesABranchCleanWhileA() {
        const parked = bundledSource.checkout.fixed.replace(
          "    ctx.confirmOrder(clickId, receipt)\n",
          "    ctx.confirmOrder(clickId, receipt)\n    await new Promise(() => {})\n"
        )

        assert.notStrictEqual(parked, bundledSource.checkout.fixed)
        const { report } = yield* race(requestFor("checkout", "fixed", parked))
        assertBookkeeping(report)
        assert.strictEqual(report.clean, 0)
        assert.isAbove(report.explored, 0)

        for (const camera of report.cameras) {
          assert.strictEqual(camera.verdict, "incident")
          assert.strictEqual(camera.verdictLabel, "LANE SUSPENDED")
          assert.strictEqual(camera.summary, "A lane remained suspended on a promise that never settled.")

          assert.isTrue(
            Predicate.isTagged(camera.snapshot, "checkout") &&
              camera.snapshot.orderConfirmed &&
              camera.snapshot.charged === 98
          )
        }
      })
    )

    it.effect(
      "places watched reads on their own lines, and never trusts a location written in an error's message",
      () =>
        Effect.gen(function* checkPlacesWatchedReadsOnTheirOwnLines() {
          const guarded = [
            "export default async function f(ctx, id) {",
            "  if (ctx.ui.orderConfirmed) return ctx.ignoreClick(id)",
            "  const cart = await ctx.validateCart(id)",
            "  if (ctx.ui.orderConfirmed) return ctx.ignoreClick(id)",
            "  const receipt = await ctx.chargeCard(id, cart.total)",
            "  ctx.confirmOrder(id, receipt)",
            "}",
          ].join("\n")

          const { report } = yield* race(requestFor("checkout", "buggy", guarded))
          assertBookkeeping(report)
          assertLines(report, guarded)

          const lines = new Set(
            schedulesOf(report).flatMap((run) =>
              run.trace
                .filter((event) => event.kind === "guard" && event.label.startsWith("ui."))
                .map((event) => event.line)
            )
          )

          assert.deepStrictEqual(
            [...lines].toSorted((a, b) => required(a) - required(b)),
            [2, 4]
          )

          const programLine = raceEngineSource.split("\n").length + 1 + 2

          const misleading = [
            "export default async function f(ctx, id) {",
            "  await ctx.validateCart(id)",
            `  throw new Error("<program>:${programLine}:5")`,
            "}",
          ].join("\n")

          const error = yield* Effect.flip(race(requestFor("checkout", "buggy", misleading)))
          assert.isTrue(Predicate.isTagged(error, "RaceFailed"))
          assert.strictEqual(error.line, 3)
          assert.include(error.message, `<program>:${programLine}:5`)
        })
    )

    it.effect("keeps each charge's own amount on the statement", () =>
      Effect.gen(function* checkKeepsEachChargeSOwnAmountOn() {
        const mixed = bundledSource.checkout.buggy.replace(
          "ctx.chargeCard(clickId, cart.total)",
          "ctx.chargeCard(clickId, cart.total * clickId)"
        )

        const { report } = yield* race(requestFor("checkout", "buggy", mixed))
        assertBookkeeping(report)

        const amounts = report.cameras.flatMap((camera) =>
          Predicate.isTagged(camera.snapshot, "checkout") ? [camera.snapshot.charges] : []
        )

        assert.deepInclude(amounts, [98, 196])
        assert.deepInclude(amounts, [196, 98])
        assert.include(
          report.cameras.map((camera) => camera.verdictLabel),
          "2 CHARGES · $294.00"
        )
      })
    )

    it.effect("flags a dropdown labelled for the new query that lists the old query's items", () =>
      Effect.gen(function* checkFlagsADropdownLabelledForTheNew() {
        const relabelled = bundledSource.search.buggy.replace(
          "ctx.setResults(query, items)",
          'ctx.setResults("coffee", items)'
        )

        assert.notStrictEqual(relabelled, bundledSource.search.buggy)
        const { report } = yield* race(requestFor("search", "buggy", relabelled))
        assertBookkeeping(report)
        assert.deepStrictEqual([report.explored, report.clean, report.incidents], [6, 3, 3])
        const stale = report.cameras.find((camera) => camera.verdict === "incident")
        assert.strictEqual(stale?.verdictLabel, "STALE · “co”")
        assert.deepInclude(stale?.snapshot, { resultsFor: "coffee", items: ["cocoa", "coconut", "cold brew"] })

        assert.include(stale?.summary, "an older response overwrote it.")
      })
    )

    it.effect(
      "blames a late response only when one landed over a newer one: the bundled PRs do, a degenerate edit doesn't",
      () =>
        Effect.gen(function* checkBlamesALateResponseOnlyWhenOne() {
          const races = yield* BundledRaces

          const searchStale = races.searchBuggy.report.cameras.filter((camera) => camera.verdict === "incident")
          assert.isAbove(searchStale.length, 0)

          for (const camera of searchStale) {
            assert.match(camera.summary, /an older response overwrote it\.$/u)
          }

          const cartStale = races.cartBuggy.report.cameras.filter((camera) => camera.verdictLabel.startsWith("UI "))
          assert.isAbove(cartStale.length, 0)

          for (const camera of cartStale) {
            assert.match(camera.summary, /^The stepper fell back to \d .*: an older reply overwrote a newer edit\.$/u)
          }

          const noFetch = [
            "export default async function f(ctx, query) {",
            "  ctx.setInput(query)",
            '  ctx.setResults("co", ["cocoa", "coconut", "cold brew"])',
            "}",
          ].join("\n")

          const search = yield* race(requestFor("search", "buggy", noFetch))
          assertBookkeeping(search.report)
          const searchCameras = search.report.cameras.filter((camera) => camera.verdict === "incident")
          assert.isAbove(searchCameras.length, 0)

          for (const camera of searchCameras) {
            assert.notInclude(camera.summary, "landed last")
            assert.strictEqual(camera.summary, "The box reads “coffee” while the dropdown lists suggestions for “co”.")
          }

          const optimistic = "export default async function f(ctx, d) {\n  ctx.setOptimisticQty(ctx.ui.qty + d)\n}"
          const cart = yield* race(requestFor("cart", "buggy", optimistic))
          assertBookkeeping(cart.report)
          assert.lengthOf(cart.report.cameras, 1)
          assert.strictEqual(required(cart.report.cameras[0]).verdictLabel, "UI 3 ≠ SERVER 1")
          assert.strictEqual(
            required(cart.report.cameras[0]).summary,
            "The stepper shows 3 ($147.00) while the server holds 1."
          )
          const cartSnapshot = required(cart.report.cameras[0]).snapshot
          assert.isTrue(Predicate.isTagged(cartSnapshot, "cart") && !cartSnapshot.patched)

          const decrease = [
            "export default async function f(ctx, d) {",
            "  ctx.setOptimisticQty(ctx.ui.qty + d)",
            "  await ctx.patchCart(1)",
            "  ctx.setSyncedQty(1)",
            "}",
          ].join("\n")

          const decRun = yield* race(requestFor("cart", "buggy", decrease))
          assertBookkeeping(decRun.report)
          const decSnap = required(decRun.report.cameras[0]).snapshot
          assert.isTrue(Predicate.isTagged(decSnap, "cart") && decSnap.patched && decSnap.serverQty === 1)

          const rollbacks = required(required(decRun.report.cameras[0]).schedules[0]).trace.filter(
            (e) => e.label === "UI ROLLED BACK"
          )

          assert.isAbove(rollbacks.length, 0)

          for (const event of rollbacks) {
            assert.notInclude(event.detail, "stale reply")
          }

          const literalWrite = [
            "export default async function f(ctx, d) {",
            "  const next = ctx.ui.qty + d",
            "  ctx.setOptimisticQty(next)",
            "  await ctx.patchCart(next)",
            "  if (next === 3) ctx.setSyncedQty(2)",
            "}",
          ].join("\n")

          const litRun = yield* race(requestFor("cart", "buggy", literalWrite))
          assertBookkeeping(litRun.report)

          for (const camera of litRun.report.cameras) {
            assert.notInclude(camera.summary, "older reply")

            for (const sched of camera.schedules) {
              for (const event of sched.trace) {
                if (event.label === "UI ROLLED BACK") {
                  assert.notInclude(event.detail, "stale reply")
                }
              }
            }
          }

          const literalSearch = [
            "export default async function f(ctx, query) {",
            "  ctx.setInput(query)",
            "  await ctx.fetchSearch(query)",
            '  ctx.setResults("co", ["cocoa", "coconut", "cold brew"])',
            "}",
          ].join("\n")

          const litSearchRun = yield* race(requestFor("search", "buggy", literalSearch))
          assertBookkeeping(litSearchRun.report)

          for (const camera of litSearchRun.report.cameras) {
            assert.notInclude(camera.summary, "older response")
          }

          const postRaise = [
            "export default async function f(ctx, d) {",
            "  const next = ctx.ui.qty + d",
            "  ctx.setOptimisticQty(next)",
            "  const res = await ctx.patchCart(next)",
            "  const reply = await ctx.decodeReply(res)",
            "  ctx.setSyncedQty(reply.qty)",
            "  if (next === 2) ctx.setOptimisticQty(7)",
            "}",
          ].join("\n")

          const postRaiseRun = yield* race(requestFor("cart", "buggy", postRaise))
          assertBookkeeping(postRaiseRun.report)

          for (const camera of postRaiseRun.report.cameras) {
            if (Predicate.isTagged(camera.snapshot, "cart") && camera.snapshot.qty === 7) {
              assert.notInclude(camera.summary, "fell back")
              assert.notInclude(camera.summary, "older reply")
            }
          }
        })
    )

    it.effect("never says a widget's retry answered 401 when no widget retried", () =>
      Effect.gen(function* checkNeverSaysAWidgetSRetryAnswered() {
        const empty = "export default async function f(ctx, path) {}"
        const { report } = yield* race(requestFor("auth", "buggy", empty))
        assertBookkeeping(report)
        assert.lengthOf(report.cameras, 1)
        assert.strictEqual(required(report.cameras[0]).verdictLabel, "WIDGET FAILED")
        assert.strictEqual(required(report.cameras[0]).summary, "A widget never finished loading.")

        const once =
          "export default async function f(ctx, path) {\n  ctx.render(path, await ctx.request(path, ctx.session.accessToken))\n}"

        const single = yield* race(requestFor("auth", "buggy", once))
        assertBookkeeping(single.report)

        for (const camera of single.report.cameras) {
          assert.notInclude(camera.summary, "retry")
        }

        const billingSucceedsProfileIdle = [
          "export default async function f(ctx, path) {",
          "  if (path !== '/billing') return",
          "  await ctx.request(path, ctx.session.accessToken)",
          "  await ctx.request(path, ctx.session.accessToken)",
          "  const tokens = await ctx.refreshToken(ctx.session.refreshToken)",
          "  ctx.storeTokens(tokens)",
          "  const res = await ctx.request(path, tokens.accessToken)",
          "  ctx.render(path, res)",
          "}",
        ].join("\n")

        const idleRun = yield* race(requestFor("auth", "buggy", billingSucceedsProfileIdle))
        assertBookkeeping(idleRun.report)

        for (const camera of idleRun.report.cameras) {
          assert.strictEqual(camera.summary, "A widget never finished loading.")
        }
      })
    )

    it.effect(
      "reports confirmed unpaid checkout, accurate Search/Cart trace details, Auth token validity, and per-timing summaries",
      () =>
        Effect.gen(function* checkReportsConfirmedUnpaidCheckoutAccurateSearchCart() {
          const unpaid =
            "export default async function f(ctx, id) {\n  if (id === 1) ctx.confirmOrder(id, { id: 'rcpt_0' })\n}"

          const unpaidRun = yield* race(requestFor("checkout", "buggy", unpaid))
          assertBookkeeping(unpaidRun.report)
          assert.strictEqual(required(unpaidRun.report.cameras[0]).verdictLabel, "CONFIRMED · UNPAID")
          assert.notInclude(required(unpaidRun.report.cameras[0]).summary, "lost")

          const emptySearch = [
            "export default async function f(ctx, query) {",
            "  ctx.setInput(query)",
            "  if (query === 'co') ctx.setResults('co', [])",
            "}",
          ].join("\n")

          const emptySearchRun = yield* race(requestFor("search", "buggy", emptySearch))
          assertBookkeeping(emptySearchRun.report)

          for (const camera of emptySearchRun.report.cameras) {
            for (const sched of camera.schedules) {
              for (const ev of sched.trace) {
                if (ev.kind === "fault") {
                  assert.notInclude(ev.detail, "suggestions for “co”")
                }
              }
            }
          }

          const cartFallback = [
            "export default async function f(ctx, d) {",
            "  const next = ctx.ui.qty + d",
            "  ctx.setOptimisticQty(next)",
            "  const res = await ctx.patchCart(next)",
            "  await ctx.decodeReply(res)",
            "  if (next === 2) ctx.setSyncedQty(1)",
            "}",
          ].join("\n")

          const cartFbRun = yield* race(requestFor("cart", "buggy", cartFallback))
          assertBookkeeping(cartFbRun.report)

          for (const camera of cartFbRun.report.cameras) {
            for (const sched of camera.schedules) {
              for (const ev of sched.trace) {
                if (ev.label === "setSyncedQty(1)") {
                  assert.notInclude(ev.detail, "server's reply")
                }
              }
            }
          }

          const authMixed = [
            "export default async function f(ctx, path) {",
            "  if (path === '/billing') {",
            "    const t = await ctx.refreshToken(ctx.session.refreshToken)",
            "    ctx.storeTokens(t)",
            "    ctx.storeTokens({ ok: false })",
            "  }",
            "}",
          ].join("\n")

          const authMixedRun = yield* race(requestFor("auth", "buggy", authMixed))
          assertBookkeeping(authMixedRun.report)

          const failedStoreEvents = authMixedRun.report.cameras.flatMap((c) =>
            c.schedules.flatMap((s) => s.trace.filter((e) => e.label === "storeTokens(failed)"))
          )

          assert.isAbove(failedStoreEvents.length, 0)

          for (const ev of failedStoreEvents) {
            assert.notInclude(ev.detail, "no valid")
          }

          const wrongCred = [
            "export default async function f(ctx, path) {",
            "  if (path === '/billing') {",
            "    const t = await ctx.refreshToken(ctx.session.refreshToken)",
            "    ctx.storeTokens({ ok: true, accessToken: t.refreshToken, refreshToken: t.refreshToken })",
            "  }",
            "}",
          ].join("\n")

          const wrongCredRun = yield* race(requestFor("auth", "buggy", wrongCred))
          assertBookkeeping(wrongCredRun.report)
          const snap = required(wrongCredRun.report.cameras[0]).snapshot
          assert.isTrue(Predicate.isTagged(snap, "auth") && snap.accessToken === "rt_v2" && !snap.accessValid)

          const cachedOrNet = [
            "let seen = false",
            "export default async function f(ctx, query) {",
            "  ctx.setInput(query)",
            "  await Promise.resolve()",
            "  if (query === 'co' && !seen) {",
            "    seen = true",
            "    const res = await ctx.fetchSearch(query)",
            "    const items = await ctx.readJson(res)",
            "    ctx.setResults(query, items)",
            "  } else if (query === 'co') {",
            "    ctx.setResults('co', ['cocoa', 'coconut', 'cold brew'])",
            "  } else {",
            "    seen = true",
            "    const res = await ctx.fetchSearch(query)",
            "    const items = await ctx.readJson(res)",
            "    ctx.setResults(query, items)",
            "  }",
            "}",
          ].join("\n")

          const cacheRun = yield* race(requestFor("search", "buggy", cachedOrNet))
          assertBookkeeping(cacheRun.report)
          const staleCam = cacheRun.report.cameras.find((c) => c.verdict === "incident")
          assert.isDefined(staleCam)
          const hasNetBlame = staleCam.schedules.some((s) => s.summary.includes("older response"))
          const hasCacheNoBlame = staleCam.schedules.some((s) => !s.summary.includes("older response"))
          assert.isTrue(hasNetBlame && hasCacheNoBlame)
        })
    )

    it.effect(
      "verifies Auth endpoint path, cent-rounded checkout amounts, accurate guard details, and zero-step suspended wording",
      () =>
        Effect.gen(function* checkVerifiesAuthEndpointPathCentRoundedCheckout() {
          const wrongEndpoint = bundledSource.auth.fixed.replace(
            "ctx.request(path, ctx.session.accessToken)",
            "ctx.request('/billing', ctx.session.accessToken)"
          )

          assert.notStrictEqual(wrongEndpoint, bundledSource.auth.fixed)
          const authRun = yield* race(requestFor("auth", "fixed", wrongEndpoint))
          assertBookkeeping(authRun.report)
          assert.strictEqual(authRun.report.clean, 0)
          assert.isAbove(authRun.report.incidents, 0)

          const floatNoise = bundledSource.checkout.fixed.replace(
            "ctx.chargeCard(clickId, cart.total)",
            "ctx.chargeCard(clickId, cart.total * 1.1 - 9.8)"
          )

          const floatRun = yield* race(requestFor("checkout", "fixed", floatNoise))
          assertBookkeeping(floatRun.report)
          assert.strictEqual(floatRun.report.incidents, 0)
          assert.strictEqual(floatRun.report.clean, 1)

          const earlyIgnore = "export default async function f(ctx, id) {\n  return ctx.ignoreClick(id)\n}"
          const igRun = yield* race(requestFor("checkout", "buggy", earlyIgnore))
          assertBookkeeping(igRun.report)

          for (const ev of required(required(igRun.report.cameras[0]).schedules[0]).trace) {
            if (ev.label.startsWith("ignoreClick")) {
              assert.notInclude(ev.detail, "in flight")
            }
          }

          const selfDropSearch =
            "export default async function f(ctx, q) {\n  ctx.setInput(q)\n  if (q === 'coffee') ctx.dropStale(q)\n}"

          const sdRun = yield* race(requestFor("search", "buggy", selfDropSearch))

          for (const ev of sdRun.report.cameras.flatMap((c) => c.schedules.flatMap((s) => s.trace))) {
            if (ev.label === "dropStale(“coffee”)") {
              assert.notInclude(ev.detail, "newer keystroke")
            }
          }

          const selfDropCart = [
            "export default async function f(ctx, d) {",
            "  const next = ctx.ui.qty + d",
            "  ctx.setOptimisticQty(next)",
            "  const res = await ctx.patchCart(next)",
            "  const reply = await ctx.decodeReply(res)",
            "  if (reply.qty === 3) ctx.dropStale(reply.qty)",
            "}",
          ].join("\n")

          const scRun = yield* race(requestFor("cart", "buggy", selfDropCart))

          for (const ev of scRun.report.cameras.flatMap((c) => c.schedules.flatMap((s) => s.trace))) {
            if (ev.label === "dropStale(3)") {
              assert.notInclude(ev.detail, "newer edit")
            }
          }

          const typoPath = bundledSource.auth.fixed
            .replace("path: string", "path: string")
            .replace(
              "let res = await ctx.request(path, sentToken)",
              "const p = path === '/profile' ? '/profle' : path\n  let res = await ctx.request(p, sentToken)"
            )
            .replace("ctx.request(path, ctx.session.accessToken)", "ctx.request(p, ctx.session.accessToken)")
            .replace("ctx.render(path, res)", "ctx.render(p, res)")

          const typoRun = yield* race(requestFor("auth", "fixed", typoPath))
          assert.strictEqual(typoRun.report.clean, 0)

          const swappedTokens = bundledSource.auth.fixed.replace(
            "ctx.render(path, res)",
            "ctx.render(path, res)\n  if (path === '/profile') ctx.storeTokens({ ok: true, accessToken: ctx.session.refreshToken, refreshToken: ctx.session.accessToken })"
          )

          const swapRun = yield* race(requestFor("auth", "fixed", swappedTokens))
          assert.strictEqual(swapRun.report.clean, 0)
          assert.isTrue(swapRun.report.cameras.some((c) => c.verdictLabel === "INVALID TOKENS"))

          const postConfirmIgnore = [
            "export default async function f(ctx, id) {",
            "  if (id === 1) {",
            "    const cart = await ctx.validateCart(id)",
            "    const rcpt = await ctx.chargeCard(id, cart.total)",
            "    ctx.confirmOrder(id, rcpt)",
            "  } else {",
            "    await Promise.resolve()",
            "    if (ctx.ui.orderConfirmed) ctx.ignoreClick(id)",
            "  }",
            "}",
          ].join("\n")

          const igGroupRun = yield* race(requestFor("checkout", "buggy", postConfirmIgnore))
          assert.strictEqual(igGroupRun.report.cameras.length, 1)

          const postConfirmDetail = required(igGroupRun.report.cameras[0])
            .schedules.flatMap((s) => s.trace)
            .find((e) => e.label === "ignoreClick(#2)")

          if (postConfirmDetail !== undefined) {
            assert.notInclude(postConfirmDetail.detail, "in flight")
          }

          const postPatchOpt =
            "let once = true\nexport default async function f(ctx, d) {\n  if (once) {\n    once = false\n    ctx.setOptimisticQty(1)\n    await ctx.patchCart(2)\n    ctx.setOptimisticQty(2)\n  }\n}"

          const optRun = yield* race(requestFor("cart", "buggy", postPatchOpt))

          for (const ev of required(required(optRun.report.cameras[0]).schedules[0]).trace) {
            if (ev.label.startsWith("setOptimisticQty")) {
              assert.notInclude(ev.detail, "before the server has it")
            }
          }

          const earlyDrop =
            "export default async function f(ctx, q) {\n  if (q === 'co') return ctx.dropStale(q)\n  ctx.setInput(q)\n  ctx.setResults(q, [])\n}"

          const edRun = yield* race(requestFor("search", "buggy", earlyDrop))
          const edEvents = edRun.report.cameras.flatMap((c) => c.schedules.flatMap((s) => s.trace))
          const dropEv = edEvents.find((e) => e.label === "dropStale(“co”)")
          assert.isDefined(dropEv)
          assert.notInclude(dropEv.detail, "newer keystroke")
          const emptyEv = edEvents.find((e) => e.label === "WRONG ITEMS")
          assert.isDefined(emptyEv)
          assert.include(emptyEv.detail, "empty")
          assert.notInclude(emptyEv.detail, "lists items")

          const auth404After401 = [
            "export default async function f(ctx, path) {",
            "  if (path === '/profile') {",
            "    await ctx.request('/profile', ctx.session.accessToken)",
            "    await ctx.request('/profile', ctx.session.accessToken)",
            "    const r404 = await ctx.request('/profle', ctx.session.accessToken)",
            "    ctx.render('/profile', r404)",
            "  }",
            "}",
          ].join("\n")

          const a404Run = yield* race(requestFor("auth", "buggy", auth404After401))

          for (const cam of a404Run.report.cameras) {
            assert.notInclude(cam.summary, "401")
          }
        })
    )

    it.effect("ends a capped trace on its schedule's own final page", () =>
      Effect.gen(function* checkEndsACappedTraceOnItsSchedule() {
        const loop =
          "export default async function f(ctx, d) {\n  for (let i = 0; i < 200; i++) ctx.setOptimisticQty(i)\n  ctx.setOptimisticQty(ctx.ui.qty + d)\n}"

        const { report } = yield* race(requestFor("cart", "buggy", loop))
        assertBookkeeping(report)
        assert.isTrue(report.capped)

        for (const camera of report.cameras) {
          for (const run of camera.schedules) {
            assert.isTrue(run.traceCapped)
            assert.strictEqual(run.trace.length, 161)
            const last = required(run.trace.at(-1))
            assert.strictEqual(last.kind, "cap")
            assert.strictEqual(last.label, "Final state (trace capped)")
            assert.deepStrictEqual(last.snapshot, camera.snapshot)

            const end = playbackOf(report, {
              cameraId: camera.id,
              scheduleKey: scheduleKeyOf(run),
              tick: run.trace.length,
            })

            assert.deepStrictEqual(end?.snapshot, camera.snapshot)
          }
        }
      })
    )
  })

  describe("capped traces", () => {
    it.effect("keeps every capped schedule, even two that end on the same page with the same visible steps", () =>
      Effect.gen(function* checkKeepsEveryCappedScheduleEvenTwoThat() {
        const loop = [
          "export default async function f(ctx, d) {",
          "  for (let i = 0; i < 200; i++) ctx.setOptimisticQty(1)",
          "  const res = await ctx.patchCart(1)",
          "  ctx.setSyncedQty(res.status === 200 ? 1 : 0)",
          "}",
        ].join("\n")

        const { report } = yield* race(requestFor("cart", "buggy", loop))
        assertBookkeeping(report)
        assert.isTrue(report.capped)

        assert.lengthOf(report.cameras, 1)
        const { schedules } = required(report.cameras[0])
        assert.isAtLeast(schedules.length, 2)
        assert.strictEqual(report.explored, schedules.length)

        for (const run of schedules) {
          assert.isTrue(run.traceCapped)
        }

        const [first, second] = schedules
        assert.deepStrictEqual(required(first).trace, required(second).trace)
        assert.notDeepEqual(required(first).schedule, required(second).schedule)
      })
    )
  })

  describe("02 Search", () => {
    it.effect("shows stale results in the 3 of 6 schedules where the “co” response lands last", () =>
      Effect.gen(function* checkShowsStaleResultsInThe3Of() {
        const { report } = (yield* BundledRaces).searchBuggy
        assertBookkeeping(report)
        assertLines(report, bundledSource.search.buggy)
        assert.deepStrictEqual([report.explored, report.clean, report.incidents], [6, 3, 3])
        const [fresh, stale] = report.cameras
        assert.deepStrictEqual(
          fresh?.snapshot,
          SearchSnapshotSchema.make({
            input: "coffee",
            resultsFor: "coffee",
            items: ["coffee", "coffee-roast", "coffee/espresso"],
            loading: 0,
            dropped: 0,
          })
        )
        assert.deepStrictEqual(
          stale?.snapshot,
          SearchSnapshotSchema.make({
            input: "coffee",
            resultsFor: "co",
            items: ["cocoa", "coconut", "cold brew"],
            loading: 0,
            dropped: 0,
          })
        )

        for (const run of stale?.schedules ?? []) {
          const writes = run.trace.filter((event) => event.label.startsWith("setResults"))
          assert.strictEqual(writes.at(-1)?.label, "setResults(“co”)")
        }
      })
    )

    it.effect(
      "records each parsed body on the dropdown the lane resumed on, before setResults writes the new one",
      () =>
        Effect.gen(function* checkRecordsEachParsedBodyOnTheDropdown() {
          const { report } = (yield* BundledRaces).searchBuggy

          const suggestions = {
            co: ["cocoa", "coconut", "cold brew"],
            coffee: ["coffee", "coffee-roast", "coffee/espresso"],
          }

          for (const run of schedulesOf(report)) {
            const at = JSON.stringify(run.schedule)

            const bodies = run.trace.flatMap((event, index) =>
              event.kind === "response" && event.label.startsWith("json ✓") ? [index] : []
            )

            assert.lengthOf(bodies, 2, at)

            for (const [nth, index] of bodies.entries()) {
              const body = required(run.trace[index])
              const before = index === 0 ? report.initial : required(run.trace[index - 1]).snapshot
              const next = required(run.trace[index + 1])
              assert.isTrue(
                Predicate.isTagged(body.snapshot, "search") &&
                  Predicate.isTagged(before, "search") &&
                  Predicate.isTagged(next.snapshot, "search"),
                at
              )

              if (
                !Predicate.isTagged(body.snapshot, "search") ||
                !Predicate.isTagged(before, "search") ||
                !Predicate.isTagged(next.snapshot, "search")
              ) {
                return
              }

              assert.deepStrictEqual(
                [body.snapshot.resultsFor, body.snapshot.items],
                [before.resultsFor, before.items],
                at
              )

              if (nth === 0) {
                assert.deepStrictEqual([body.snapshot.resultsFor, body.snapshot.items], [null, []], at)
              }

              const query = /^setResults\(“(?<query>.*)”\)$/u.exec(next.label)?.groups?.query
              assert.strictEqual(next.lane, body.lane, at)
              assert.isDefined(query, `${next.label} ${at}`)
              assert.strictEqual(next.snapshot.resultsFor, query, at)
              assert.deepStrictEqual(next.snapshot.items, query === "co" ? suggestions.co : suggestions.coffee, at)
              assert.notDeepEqual(next.snapshot.items, body.snapshot.items, at)
            }
          }
        })
    )

    it.effect("drops the stale response in all 6 schedules once requests are numbered", () =>
      Effect.gen(function* checkDropsTheStaleResponseInAll6() {
        const { report } = (yield* BundledRaces).searchFixed
        assertBookkeeping(report)
        assert.deepStrictEqual([report.explored, report.clean, report.incidents], [6, 6, 0])

        for (const run of schedulesOf(report)) {
          assert.strictEqual(run.trace.filter((event) => event.label.startsWith("dropStale")).length, 1)
        }
      })
    )
  })

  describe("03 Cart", () => {
    it.effect("reverts the stepper to 2 in the 3 of 6 schedules where PATCH qty=2's reply lands last", () =>
      Effect.gen(function* checkRevertsTheStepperTo2InThe() {
        const { report } = (yield* BundledRaces).cartBuggy
        assertBookkeeping(report)
        assertLines(report, bundledSource.cart.buggy)
        assert.deepStrictEqual([report.explored, report.clean, report.incidents], [6, 3, 3])
        assert.deepStrictEqual(
          report.cameras.map((camera) => camera.verdictLabel),
          ["QTY 3 · $147.00", "UI 2 ≠ SERVER 3"]
        )
        const incident = required(report.cameras[1]).snapshot
        assert.isTrue(Predicate.isTagged(incident, "cart") && incident.qty === 2 && incident.serverQty === 3)
      })
    )

    it.effect("keeps qty 3 in all 6 schedules once edits are versioned", () =>
      Effect.gen(function* checkKeepsQty3InAll6Schedules() {
        const { report } = (yield* BundledRaces).cartFixed
        assertBookkeeping(report)
        assert.deepStrictEqual([report.explored, report.clean, report.incidents], [6, 6, 0])
      })
    )
  })

  describe("04 Auth", () => {
    it.effect(
      "revokes the session in the 12 of 20 traces where both widgets spend rt_v1, and refreshes twice in the rest",
      () =>
        Effect.gen(function* checkRevokesTheSessionInThe12Of() {
          const { report } = (yield* BundledRaces).authBuggy
          assertBookkeeping(report)

          assert.deepStrictEqual([report.explored, report.clean, report.incidents], [20, 0, 20])
          const revoked = report.cameras.filter((camera) => camera.verdictLabel === "401 SESSION REVOKED")
          assert.strictEqual(
            revoked.reduce((n, camera) => n + camera.schedules.length, 0),
            12
          )
          const twice = report.cameras.filter((camera) => camera.verdictLabel === "EXTRA REFRESHES")
          assert.strictEqual(
            twice.reduce((n, camera) => n + camera.schedules.length, 0),
            8
          )

          for (const camera of twice) {
            assert.isTrue(
              Predicate.isTagged(camera.snapshot, "auth") &&
                camera.snapshot.session === "active" &&
                camera.snapshot.refreshes === 2
            )
            assert.isTrue(
              Predicate.isTagged(camera.snapshot, "auth") &&
                camera.snapshot.billing === "ok" &&
                camera.snapshot.profile === "ok"
            )
          }

          for (const run of revoked.flatMap((camera) => camera.schedules)) {
            const spent = run.trace
              .filter((event) => event.label.startsWith("POST /oauth/token"))
              .map((event) => event.label)

            assert.deepStrictEqual(spent, ["POST /oauth/token rt_v1", "POST /oauth/token rt_v1"])
            assert.include(
              run.trace.map((event) => event.label),
              "REUSE DETECTED"
            )
          }
        })
    )

    it.effect("shares one refresh across both widgets in every schedule of the single-flight fix", () =>
      Effect.gen(function* checkSharesOneRefreshAcrossBothWidgetsIn() {
        const { report } = (yield* BundledRaces).authFixed
        assertBookkeeping(report)
        assert.isFalse(report.truncated)
        assert.strictEqual(report.incidents, 0)
        assert.isAbove(report.explored, 6)

        for (const camera of report.cameras) {
          assert.isTrue(
            Predicate.isTagged(camera.snapshot, "auth") &&
              camera.snapshot.session === "active" &&
              camera.snapshot.refreshes === 1
          )
          assert.strictEqual(camera.verdictLabel, "SESSION ACTIVE")
        }
      })
    )

    it.effect(
      "records Profile's 401 where Profile read it, before the shared refresh stores tokens it then retries with",
      () =>
        Effect.gen(function* checkRecordsProfileS401WhereProfileRead() {
          const { report } = (yield* BundledRaces).authFixed
          let joined = 0

          for (const run of schedulesOf(report)) {
            const at = (match: (event: TraceEvent) => boolean) => run.trace.findIndex(match)

            const profile401 = at(
              (event) => event.lane === 1 && event.kind === "response" && event.label === "401 /profile"
            )

            const profileRetry = run.trace.findIndex(
              (event, index) =>
                index > profile401 && event.lane === 1 && event.kind === "request" && event.label === "GET /profile"
            )

            const stored = at((event) => event.label.startsWith("storeTokens("))

            const profileRefreshed = run.trace.some(
              (event) => event.lane === 1 && event.label.startsWith("POST /oauth/token")
            )

            assert.isAtLeast(profile401, 0)
            assert.isAbove(profileRetry, profile401)
            assert.isAtLeast(stored, 0)

            assert.isAbove(profileRetry, stored)

            if (!profileRefreshed && profile401 < stored) {
              joined += 1
              const billingRefresh = at((event) => event.lane === 0 && event.label.startsWith("POST /oauth/token"))
              assert.isAbove(profile401, billingRefresh)
              assert.isBelow(profile401, stored)
              assert.isBelow(stored, profileRetry)
            }
          }

          assert.isAbove(joined, 0, "some schedule has Profile join Billing's refresh in flight")
        })
    )

    it.effect("grades a PR that refreshes twice as EXTRA REFRESHES, though both widgets load", () =>
      Effect.gen(function* checkGradesAPRThatRefreshesTwiceAs() {
        const twice = [
          "export default async function f(ctx, path) {",
          '  if (path === "/profile") return',
          "  for (let i = 0; i < 2; i++) ctx.storeTokens(await ctx.refreshToken(ctx.session.refreshToken))",
          '  ctx.render("/billing", await ctx.request("/billing", ctx.session.accessToken))',
          '  ctx.render("/profile", await ctx.request("/profile", ctx.session.accessToken))',
          "}",
        ].join("\n")

        const { report } = yield* race(requestFor("auth", "fixed", twice))
        assertBookkeeping(report)
        assert.deepStrictEqual(
          report.cameras.map((camera) => [camera.verdict, camera.verdictLabel]),
          [["incident", "EXTRA REFRESHES"]]
        )
        assert.strictEqual(
          required(report.cameras[0]).summary,
          "Both widgets loaded, but Billing API refreshed the session 2 times for one expired token."
        )
        const final = required(report.cameras[0]).snapshot
        assert.isTrue(
          Predicate.isTagged(final, "auth") &&
            final.refreshes === 2 &&
            final.billing === "ok" &&
            final.profile === "ok" &&
            final.session === "active"
        )

        const once = yield* race(requestFor("auth", "fixed", twice.replace("i < 2", "i < 1")))
        assert.deepStrictEqual(
          once.report.cameras.map((camera) => [camera.verdict, camera.verdictLabel]),
          [["clean", "SESSION ACTIVE"]]
        )
      })
    )

    it.effect("attributes single-widget token reuse to that widget and the reused token", () =>
      Effect.gen(function* checkAttributesSingleWidgetTokenReuseToThat() {
        const singleReuse = [
          "export default async function f(ctx, path) {",
          '  if (path === "/profile") {',
          '    await ctx.refreshToken("unrelated")',
          "    return",
          "  }",
          "  const t1 = await ctx.refreshToken(ctx.session.refreshToken)",
          "  ctx.storeTokens(t1)",
          "  const t2 = await ctx.refreshToken(ctx.session.refreshToken)",
          "  ctx.storeTokens(t2)",
          "  await ctx.refreshToken(t1.refreshToken)",
          "}",
        ].join("\n")

        const { report } = yield* race(requestFor("auth", "buggy", singleReuse))
        assertBookkeeping(report)
        assert.strictEqual(required(report.cameras[0]).verdictLabel, "SESSION REVOKED")
        assert.include(required(report.cameras[0]).summary, "Billing API reused spent refresh token rt_v2")
        assert.notInclude(required(report.cameras[0]).summary, "Both widgets")
        const snap = required(report.cameras[0]).snapshot
        assert.isTrue(Predicate.isTagged(snap, "auth") && snap.reusedToken === "rt_v2")
      })
    )

    it.effect(
      "groups identical Checkout refusal and confirmed-while-busy pages as one visible outcome and pluralises two refusals",
      () =>
        Effect.gen(function* checkGroupsIdenticalCheckoutRefusalAndConfirmedWhile() {
          const bothRefused = ["export default async function f(ctx, id) {", "  await ctx.chargeCard(id, 0)", "}"].join(
            "\n"
          )

          const refRun = yield* race(requestFor("checkout", "buggy", bothRefused))
          assertBookkeeping(refRun.report)
          assert.strictEqual(refRun.report.cameras.length, 1)
          assert.strictEqual(required(refRun.report.cameras[0]).verdictLabel, "INVALID AMOUNT")
          assert.include(required(refRun.report.cameras[0]).summary, "Both clicks asked the payment provider")

          const oneOrTwo = [
            "export default async function f(ctx, id) {",
            "  await ctx.validateCart(id)",
            "  if (ctx.ui.busy > 0) return",
            "  await ctx.chargeCard(id, 0)",
            "}",
          ].join("\n")

          const oneOrTwoRun = yield* race(requestFor("checkout", "buggy", oneOrTwo))
          assertBookkeeping(oneOrTwoRun.report)
          assert.strictEqual(oneOrTwoRun.report.cameras.length, 1)

          const confirmedBusy = [
            "export default async function f(ctx, id) {",
            "  if (id === 1) {",
            "    const r = await ctx.chargeCard(id, 98)",
            "    ctx.confirmOrder(id, r)",
            "    return",
            "  }",
            "  await ctx.validateCart(id)",
            "  await new Promise(() => {})",
            "}",
          ].join("\n")

          const susRun = yield* race(requestFor("checkout", "buggy", confirmedBusy))
          assertBookkeeping(susRun.report)
          assert.strictEqual(susRun.report.cameras.length, 1)
        })
    )

    it.effect("never blames a 401 on another endpoint as a retry 401 in Auth", () =>
      Effect.gen(function* checkNeverBlamesA401OnAnotherEndpoint() {
        const crossPath = [
          "export default async function f(ctx, path) {",
          '  if (path === "/profile") return',
          '  ctx.render("/billing", await ctx.request("/billing", ctx.session.accessToken))',
          '  ctx.render("/profile", await ctx.request("/profile", ctx.session.accessToken))',
          "}",
        ].join("\n")

        const { report } = yield* race(requestFor("auth", "buggy", crossPath))
        assertBookkeeping(report)
        assert.notInclude(required(report.cameras[0]).summary, "retry")
        assert.strictEqual(
          required(report.cameras[0]).summary,
          "A widget rendered 401 unauthorized instead of loading."
        )
      })
    )

    it.effect("never invents a dropped reply or another keystroke in synthetic dropStale calls", () =>
      Effect.gen(function* checkNeverInventsADroppedReplyOrAnother() {
        const cartDrop = ["export default async function f(ctx, d) {", "  if (d === 1) ctx.dropStale(1)", "}"].join(
          "\n"
        )

        const cartRun = yield* race(requestFor("cart", "buggy", cartDrop))

        const cartStep = required(required(cartRun.report.cameras[0]).schedules[0]).trace.find(
          (s) => s.label === "dropStale(1)"
        )

        assert.isDefined(cartStep)
        assert.notInclude(cartStep.detail, "The reply for qty")

        const searchDrop = [
          "export default async function f(ctx, q) {",
          '  if (q === "co") {',
          '    ctx.setInput("co")',
          '    const res = await ctx.fetchSearch("co")',
          "    await ctx.readJson(res)",
          '    ctx.setInput("other")',
          '    ctx.dropStale("co")',
          "  }",
          "}",
        ].join("\n")

        const searchRun = yield* race(requestFor("search", "buggy", searchDrop))

        const searchStep = required(required(searchRun.report.cameras[0]).schedules[0]).trace.find((s) =>
          s.label.startsWith("dropStale(")
        )

        assert.isDefined(searchStep)
        assert.notInclude(searchStep.detail, "A newer keystroke")
      })
    )

    it.effect("records discarded awaited responses in Auth and Search and preserves distinct response orders", () =>
      Effect.gen(function* checkRecordsDiscardedAwaitedResponsesInAuthAnd() {
        const authDiscard = [
          "export default async function f(ctx, path) {",
          "  await ctx.request(path, ctx.session.accessToken)",
          "}",
        ].join("\n")

        const authRun = yield* race(requestFor("auth", "buggy", authDiscard))
        assertBookkeeping(authRun.report)
        assert.strictEqual(authRun.report.explored, 2)

        for (const run of schedulesOf(authRun.report)) {
          const responses = run.trace.filter((e) => e.kind === "response").map((e) => e.label)
          assert.deepStrictEqual([...responses].toSorted(), ["401 /billing", "401 /profile"])
        }

        const searchDiscard = ["export default async function f(ctx, q) {", "  await ctx.fetchSearch(q)", "}"].join(
          "\n"
        )

        const searchRun = yield* race(requestFor("search", "buggy", searchDiscard))
        assertBookkeeping(searchRun.report)
        assert.strictEqual(searchRun.report.explored, 2)

        for (const run of schedulesOf(searchRun.report)) {
          const responses = run.trace.filter((e) => e.kind === "response").map((e) => e.label)
          assert.deepStrictEqual([...responses].toSorted(), ["200 /search?q=co", "200 /search?q=coffee"])
        }
      })
    )

    it.effect(
      "attributes cross-widget Auth renders to the rendered widget, handles fractional Cart qty and overflowing Checkout amounts, and groups >4 Checkout charges by visible rows",
      () =>
        Effect.gen(function* checkAttributesCrossWidgetAuthRendersToThe() {
          const crossRender = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            '  const res = await ctx.request("/profile", ctx.session.accessToken)',
            '  ctx.render("/profile", res)',
            "}",
          ].join("\n")

          const crossRun = yield* race(requestFor("auth", "buggy", crossRender))

          const renderStep = required(required(crossRun.report.cameras[0]).schedules[0]).trace.find(
            (e) => e.label === "render(/profile) 401"
          )

          assert.isDefined(renderStep)
          assert.include(renderStep.detail, "Profile API shows")
          assert.notInclude(renderStep.detail, "Billing API")

          const fracCart = [
            "export default async function f(ctx, delta) {",
            "  ctx.setOptimisticQty(ctx.ui.qty + delta / 2)",
            "}",
          ].join("\n")

          const fracRun = yield* race(requestFor("cart", "buggy", fracCart))
          assertBookkeeping(fracRun.report)

          const hugeCharge = [
            "export default async function f(ctx, id) {",
            "  await ctx.chargeCard(id, 1e308)",
            "}",
          ].join("\n")

          const hugeRun = yield* race(requestFor("checkout", "buggy", hugeCharge))
          assertBookkeeping(hugeRun.report)
          assert.strictEqual(required(hugeRun.report.cameras[0]).verdictLabel, "LIMIT EXCEEDED")

          const sixCharges = [
            "export default async function f(ctx, id) {",
            "  if (id === 1) {",
            "    await ctx.chargeCard(1, 98); await ctx.chargeCard(1, 98)",
            "    await ctx.chargeCard(1, 98); await ctx.chargeCard(1, 98)",
            "    await ctx.chargeCard(1, 10)",
            "  } else {",
            "    await ctx.validateCart(2); await ctx.validateCart(2)",
            "    await ctx.validateCart(2); await ctx.validateCart(2)",
            "    await ctx.chargeCard(2, 20)",
            "  }",
            "}",
          ].join("\n")

          const sixRun = yield* race(requestFor("checkout", "buggy", sixCharges))
          assertBookkeeping(sixRun.report)

          const sixCameras = sixRun.report.cameras.filter(
            (c) =>
              Predicate.isTagged(c.snapshot, "checkout") &&
              c.snapshot.charges.length === 6 &&
              c.snapshot.charges.slice(0, 4).every((a) => a === 98)
          )

          assert.strictEqual(sixCameras.length, 1)
        })
    )

    it.effect(
      "catches un-awaited Cart patchCart, records consecutive Auth awaits and settled-then-suspended Checkout charges accurately, and guards money/qty overflows",
      () =>
        Effect.gen(function* checkCatchesUnAwaitedCartPatchCartRecordsConsecutive() {
          const missingAwait = bundledSource.cart.fixed.replace(
            "await ctx.patchCart(nextQty)",
            "ctx.patchCart(nextQty)"
          )

          const cartErr = yield* Effect.flip(race(requestFor("cart", "fixed", missingAwait)))
          assert.include(cartErr.message, "decodeReply received a Promise")

          const twoReqs = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            "  await ctx.request(path, ctx.session.accessToken)",
            "  await ctx.request(path, ctx.session.accessToken)",
            "}",
          ].join("\n")

          const twoReqsRun = yield* race(requestFor("auth", "buggy", twoReqs))
          assertBookkeeping(twoReqsRun.report)
          const labels = required(required(twoReqsRun.report.cameras[0]).schedules[0]).trace.map((e) => e.label)
          assert.deepStrictEqual(labels, ["GET /billing", "401 /billing", "GET /billing", "401 /billing"])

          const earlyRefresh = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            "  const p = ctx.refreshToken(ctx.session.refreshToken)",
            "  const rt = ctx.session.refreshToken",
            "  await p",
            "}",
          ].join("\n")

          const earlyRun = yield* race(requestFor("auth", "buggy", earlyRefresh))
          const earlyLabels = required(required(earlyRun.report.cameras[0]).schedules[0]).trace.map((e) => e.label)
          assert.deepStrictEqual(earlyLabels, [
            "session.refreshToken → rt_v1",
            "POST /oauth/token rt_v1",
            "session.refreshToken → rt_v1",
            "200 token ✓ at_v2",
          ])

          const parked = [
            "export default async function f(ctx, id) {",
            "  await ctx.chargeCard(id, 98)",
            "  await new Promise(() => {})",
            "}",
          ].join("\n")

          const parkedRun = yield* race(requestFor("checkout", "buggy", parked))
          assertBookkeeping(parkedRun.report)

          for (const run of schedulesOf(parkedRun.report)) {
            const responses = run.trace.filter((e) => e.kind === "response")
            assert.lengthOf(responses, 2)
            const last = required(run.trace.at(-1)).snapshot
            assert.isTrue(Predicate.isTagged(last, "checkout") && last.busy === 0)
          }

          const hugePair = [
            "export default async function f(ctx, id) {",
            "  await ctx.chargeCard(id, id === 1 ? 90000000000000 : 0.01)",
            "}",
          ].join("\n")

          const hugePairRun = yield* race(requestFor("checkout", "buggy", hugePair))
          assertBookkeeping(hugePairRun.report)
          assert.strictEqual(required(hugePairRun.report.cameras[0]).verdictLabel, "LIMIT EXCEEDED")

          const hugeQty = "export default async function f(ctx) { ctx.setOptimisticQty(1e308) }"
          const qtyErr = yield* Effect.flip(race(requestFor("cart", "buggy", hugeQty)))
          assert.include(qtyErr.message, "RangeError")
        })
    )

    it.effect(
      "rejects invalid Search readJson input, orders consecutive assigned Auth requests and suspended Auth requests, distinguishes post-200 Auth 401, and explains Checkout cumulative limit accurately",
      () =>
        Effect.gen(function* checkRejectsInvalidSearchReadJsonInputOrdersConsecutive() {
          const badBody = bundledSource.search.fixed.replace("ctx.readJson(res)", "ctx.readJson(res.body)")
          const searchErr = yield* Effect.flip(race(requestFor("search", "fixed", badBody)))
          assert.include(searchErr.message, "readJson expected a response object")

          const assignedTwo = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            "  const first = await ctx.request(path, ctx.session.accessToken)",
            "  const second = await ctx.request(path, ctx.session.accessToken)",
            "  ctx.render(path, second)",
            "}",
          ].join("\n")

          const twoRun = yield* race(requestFor("auth", "buggy", assignedTwo))
          assertBookkeeping(twoRun.report)
          const seq = required(required(twoRun.report.cameras[0]).schedules[0]).trace.map((e) => `${e.label}#${e.call}`)
          assert.deepStrictEqual(seq, [
            "GET /billing#1",
            "401 /billing#1",
            "GET /billing#2",
            "401 /billing#2",
            "render(/billing) 401#null",
          ])

          const assignedPark = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            "  const first = await ctx.request(path, ctx.session.accessToken)",
            "  await new Promise(() => {})",
            "}",
          ].join("\n")

          const parkRun = yield* race(requestFor("auth", "buggy", assignedPark))
          const parkLabels = required(required(parkRun.report.cameras[0]).schedules[0]).trace.map((e) => e.label)
          assert.deepStrictEqual(parkLabels, ["GET /billing", "401 /billing"])

          const regressed = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            "  const tok = await ctx.refreshToken(ctx.session.refreshToken)",
            "  ctx.storeTokens(tok)",
            '  ctx.render("/billing", await ctx.request("/billing", tok.accessToken))',
            '  ctx.render("/billing", await ctx.request("/billing", "at_v1"))',
            "}",
          ].join("\n")

          const regRun = yield* race(requestFor("auth", "buggy", regressed))
          assertBookkeeping(regRun.report)
          assert.notInclude(required(regRun.report.cameras[0]).summary, "never loaded")
          assert.notInclude(required(regRun.report.cameras[0]).summary, "retry")

          const limitHit = [
            "export default async function f(ctx, id) {",
            "  if (id !== 1) return",
            "  await ctx.chargeCard(1, 1000000000000)",
            "  await ctx.chargeCard(1, 0.01)",
            "}",
          ].join("\n")

          const limitRun = yield* race(requestFor("checkout", "buggy", limitHit))
          assertBookkeeping(limitRun.report)
          assert.strictEqual(required(limitRun.report.cameras[0]).verdictLabel, "LIMIT EXCEEDED")

          const refusedResp = required(required(limitRun.report.cameras[0]).schedules[0]).trace.find((e) =>
            e.label.includes("limit exceeded")
          )

          assert.isDefined(refusedResp)
          assert.notInclude(refusedResp.detail, "isn't an amount")

          const singleOver =
            "export default async function f(ctx, id) {\n  if (id === 1) await ctx.chargeCard(1, 1000000000000.01)\n}"

          const singleOverRun = yield* race(requestFor("checkout", "buggy", singleOver))
          assertBookkeeping(singleOverRun.report)
          assert.strictEqual(required(singleOverRun.report.cameras[0]).verdictLabel, "LIMIT EXCEEDED")

          const singleResp = required(required(singleOverRun.report.cameras[0]).schedules[0]).trace.find((e) =>
            e.label.includes("limit exceeded")
          )

          assert.isDefined(singleResp)
          assert.include(singleResp.detail, "exceeds the $1,000,000,000,000.00 limit")

          const arraySaved = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            "  const list = []",
            "  const first = await ctx.request(path, ctx.session.accessToken)",
            "  list.push(first)",
            "  const second = await ctx.request(path, ctx.session.accessToken)",
            "  ctx.render(path, list[0])",
            "  ctx.render(path, second)",
            "}",
          ].join("\n")

          const arrRun = yield* race(requestFor("auth", "buggy", arraySaved))
          assertBookkeeping(arrRun.report)

          const arrSeq = required(required(arrRun.report.cameras[0]).schedules[0]).trace.map(
            (e) => `${e.label}#${e.call}`
          )

          assert.deepStrictEqual(arrSeq, [
            "GET /billing#1",
            "401 /billing#1",
            "GET /billing#2",
            "401 /billing#2",
            "render(/billing) 401#null",
            "render(/billing) 401#null",
          ])
          const bundledAuth = (yield* BundledRaces).authBuggy.report

          const oneLineAuth = bundledSource.auth.buggy.replace(
            "let res = await ctx.request(path, ctx.session.accessToken)\n  if (res.status === 401) {",
            "let res = await ctx.request(path, ctx.session.accessToken); if (res.status === 401) {"
          )

          const reformatted = yield* race(requestFor("auth", "buggy", oneLineAuth))
          assert.strictEqual(reformatted.report.branches, bundledAuth.branches)
          assert.isFalse(reformatted.report.truncated)
          assert.strictEqual(reformatted.report.explored, bundledAuth.explored)
        })
    )

    it.effect(
      "orders Auth .then callbacks causally, handles shadowed Object/await methods/user getters, handles Search 'constructor', classifies Auth errors & pre-refresh renders accurately, and treats 1e300 as LIMIT EXCEEDED",
      () =>
        Effect.gen(function* checkOrdersAuthThenCallbacksCausallyHandlesShadowed() {
          const authThen = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            '  await ctx.request("/billing", "a").then(() => ctx.request("/profile", "b"))',
            "}",
          ].join("\n")

          const thenRun = yield* race(requestFor("auth", "buggy", authThen))
          assertBookkeeping(thenRun.report)

          const thenSeq = required(required(thenRun.report.cameras[0]).schedules[0]).trace.map(
            (e) => `${e.label}#${e.call}`
          )

          assert.deepStrictEqual(thenSeq, ["GET /billing#1", "401 /billing#1", "GET /profile#2", "401 /profile#2"])

          const shadowedAndGetter = [
            "export default async function f(ctx, id) {",
            '  const Object = { label: "cart" }',
            "  const obj = { await() { return 1 } }",
            "  let fired = 0",
            "  const decoy = { get __forkraceConsume() { fired++; return () => {} } }",
            "  await Promise.resolve(decoy)",
            '  if (fired > 0 || obj.await() !== 1 || Object.label !== "cart") ctx.ignoreClick(id)',
            "  const cart = await ctx.validateCart(id)",
            "  if (id === 1) {",
            "    const rcpt = await ctx.chargeCard(id, cart.total)",
            "    ctx.confirmOrder(id, rcpt)",
            "  }",
            "}",
          ].join("\n")

          const shadowRun = yield* race(requestFor("checkout", "buggy", shadowedAndGetter))
          assertBookkeeping(shadowRun.report)

          for (const ev of shadowRun.report.cameras.flatMap((c) => c.schedules.flatMap((s) => s.trace))) {
            assert.notInclude(ev.label, "ignoreClick")
          }

          const protoQuery = [
            "export default async function f(ctx, q) {",
            '  ctx.setInput("constructor")',
            '  const res = await ctx.fetchSearch("constructor")',
            "  const items = await ctx.readJson(res)",
            '  ctx.setResults("constructor", items)',
            "}",
          ].join("\n")

          const protoRun = yield* race(requestFor("search", "buggy", protoQuery))
          assertBookkeeping(protoRun.report)
          const protoRunSnapshot = required(protoRun.report.cameras[0]).snapshot
          assert.deepStrictEqual(Predicate.isTagged(protoRunSnapshot, "search") ? protoRunSnapshot.items : [], [
            "constructor",
          ])

          const bothErrors = [
            "export default async function f(ctx, path) {",
            '  const res = await ctx.request("/other", "")',
            "  ctx.render(path, res)",
            "}",
          ].join("\n")

          const errRun = yield* race(requestFor("auth", "buggy", bothErrors))
          assertBookkeeping(errRun.report)
          assert.strictEqual(
            required(errRun.report.cameras[0]).summary,
            "Both widgets rendered an error instead of loading."
          )

          const preRefresh = [
            "export default async function f(ctx, path) {",
            '  if (path === "/billing") {',
            '    ctx.render("/billing", { status: 200, path: "/billing" })',
            "    const tokens = await ctx.refreshToken(ctx.session.refreshToken)",
            "    ctx.storeTokens(tokens)",
            "  } else {",
            '    ctx.render("/profile", { status: 200, path: "/profile" })',
            "  }",
            "}",
          ].join("\n")

          const preRun = yield* race(requestFor("auth", "buggy", preRefresh))
          assertBookkeeping(preRun.report)
          assert.strictEqual(preRun.report.clean, 0)
          assert.isTrue(preRun.report.cameras.some((c) => c.verdictLabel === "LOADED BEFORE REFRESH"))

          const hugeFinite = [
            "export default async function f(ctx, id) {",
            "  if (id === 1) await ctx.chargeCard(id, 1e300)",
            "}",
          ].join("\n")

          const hugeRun = yield* race(requestFor("checkout", "buggy", hugeFinite))
          assertBookkeeping(hugeRun.report)
          assert.strictEqual(required(hugeRun.report.cameras[0]).verdictLabel, "LIMIT EXCEEDED")

          const hugeResp = required(required(hugeRun.report.cameras[0]).schedules[0]).trace.find((e) =>
            e.label.includes("limit exceeded")
          )

          assert.isDefined(hugeResp)
          assert.include(hugeResp.detail, "exceeds the $1,000,000,000,000.00 limit")
        })
    )

    it.effect(
      "preserves regex-after-if, Unicode identifiers, interpolated tagged templates, parenthesized await before blocks, multiplication awaits, and .finally/.catch chains",
      () =>
        Effect.gen(function* checkPreservesRegexAfterIfUnicodeIdentifiersInterpolated() {
          const regexIf = [
            "export default async function f(ctx, id) {",
            "  if (id === 1) {",
            '    if (true) /await value/.test("await value") && ctx.ignoreClick(id)',
            "  }",
            "}",
          ].join("\n")

          const regexRun = yield* race(requestFor("checkout", "buggy", regexIf))
          assertBookkeeping(regexRun.report)
          assert.isTrue(
            required(required(regexRun.report.cameras[0]).schedules[0]).trace.some((e) => e.label === "ignoreClick(#1)")
          )

          const unicodeAndTpl = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            '  const réponse = ctx.request("/first", "x")',
            "  const r1 = await réponse",
            '  const tag = (parts, v) => ctx.request(parts[0] + v, "x")',
            `  const r2 = await tag\`/sec\${"ond"}\``,
            "  ctx.render(path, r1)",
            "  ctx.render(path, r2)",
            "}",
          ].join("\n")

          const uniRun = yield* race(requestFor("auth", "buggy", unicodeAndTpl))
          assertBookkeeping(uniRun.report)

          const uniSeq = required(required(uniRun.report.cameras[0]).schedules[0]).trace.map(
            (e) => `${e.label}#${e.call}`
          )

          assert.deepStrictEqual(uniSeq, [
            "GET /first#1",
            "404 /first#1",
            "GET /second#2",
            "404 /second#2",
            "render(/billing) 404#null",
            "render(/billing) 404#null",
          ])

          const parenBlock = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            '  await (ctx.request("/first", "x"))',
            '  { await ctx.request("/second", "x") }',
            "}",
          ].join("\n")

          const pbRun = yield* race(requestFor("auth", "buggy", parenBlock))
          assertBookkeeping(pbRun.report)

          const pbSeq = required(required(pbRun.report.cameras[0]).schedules[0]).trace.map(
            (e) => `${e.label}#${e.call}`
          )

          assert.deepStrictEqual(pbSeq, ["GET /first#1", "404 /first#1", "GET /second#2", "404 /second#2"])

          const mulAwait = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            '  const n = 2 * await ctx.request("/first", "x")',
            '  await ctx.request("/second", String(n))',
            "}",
          ].join("\n")

          const mulRun = yield* race(requestFor("auth", "buggy", mulAwait))
          assertBookkeeping(mulRun.report)

          const mulSeq = required(required(mulRun.report.cameras[0]).schedules[0]).trace.map(
            (e) => `${e.label}#${e.call}`
          )

          assert.deepStrictEqual(mulSeq, ["GET /first#1", "404 /first#1", "GET /second#2", "404 /second#2"])

          const finallyChain = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            '  await ctx.request("/first", "x").finally(() => ctx.request("/second", "x"))',
            "}",
          ].join("\n")

          const finRun = yield* race(requestFor("auth", "buggy", finallyChain))
          assertBookkeeping(finRun.report)

          const finSeq = required(required(finRun.report.cameras[0]).schedules[0]).trace.map(
            (e) => `${e.label}#${e.call}`
          )

          assert.deepStrictEqual(finSeq, ["GET /first#1", "404 /first#1", "GET /second#2", "404 /second#2"])

          const catchChain = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            '  await ctx.request("/first", "x").catch(() => {}).then(() => ctx.request("/second", "x"))',
            "}",
          ].join("\n")

          const catchRun = yield* race(requestFor("auth", "buggy", catchChain))
          assertBookkeeping(catchRun.report)

          const catchSeq = required(required(catchRun.report.cameras[0]).schedules[0]).trace.map(
            (e) => `${e.label}#${e.call}`
          )

          assert.deepStrictEqual(catchSeq, ["GET /first#1", "404 /first#1", "GET /second#2", "404 /second#2"])
        })
    )

    it.effect(
      "honors user ctx method overrides, handles switch-case await blocks, property o.if() division, awaited functions with object defaults, and Search wrong-label fault detail",
      () =>
        Effect.gen(function* checkHonorsUserCtxMethodOverridesHandlesSwitch() {
          const overridden = [
            "export default async function f(ctx, id) {",
            "  if (id === 2) return",
            '  ctx.chargeCard = async () => ({ receiptId: "test", amount: 0 })',
            "  ctx.confirmOrder(1, await ctx.chargeCard(1, 98))",
            "}",
          ].join("\n")

          const ovRun = yield* race(requestFor("checkout", "buggy", overridden))
          assertBookkeeping(ovRun.report)
          assert.strictEqual(ovRun.report.clean, 0)
          const ovRunSnapshot = required(ovRun.report.cameras[0]).snapshot
          assert.strictEqual(Predicate.isTagged(ovRunSnapshot, "checkout") ? ovRunSnapshot.charges.length : -1, 0)

          const switchBlock = [
            "export default async function f(ctx, path) {",
            "  switch (path) {",
            '    case "/billing": {',
            '      await (ctx.request("/first", ""))',
            '      { await ctx.request("/second", "") }',
            "    }",
            "  }",
            "}",
          ].join("\n")

          const swRun = yield* race(requestFor("auth", "buggy", switchBlock))
          assertBookkeeping(swRun.report)

          const swSeq = required(required(swRun.report.cameras[0]).schedules[0]).trace.map(
            (e) => `${e.label}#${e.call}`
          )

          assert.deepStrictEqual(swSeq, ["GET /first#1", "404 /first#1", "GET /second#2", "404 /second#2"])

          const propIfDiv = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            "  const o = { if: () => 2 }",
            '  const n = o.if() / (await ctx.request("/first", "")) / 1',
            '  await ctx.request("/second", String(n))',
            "}",
          ].join("\n")

          const divRun = yield* race(requestFor("auth", "buggy", propIfDiv))
          assertBookkeeping(divRun.report)

          const divSeq = required(required(divRun.report.cameras[0]).schedules[0]).trace.map(
            (e) => `${e.label}#${e.call}`
          )

          assert.deepStrictEqual(divSeq, ["GET /first#1", "404 /first#1", "GET /second#2", "404 /second#2"])

          const fnDefault = [
            "export default async function f(ctx, id) {",
            "  if (id === 2) return",
            "  const fn = await function (x = { v: 1 }) { return x.v }",
            "  ctx.ignoreClick(fn())",
            "}",
          ].join("\n")

          const fnRun = yield* race(requestFor("checkout", "buggy", fnDefault))
          assertBookkeeping(fnRun.report)
          assert.isTrue(
            required(required(fnRun.report.cameras[0]).schedules[0]).trace.some((e) => e.label === "ignoreClick(#1)")
          )

          const wrongLabel = [
            "export default async function f(ctx, q) {",
            '  if (q === "co") return',
            '  ctx.setInput("coffee")',
            '  ctx.setResults("co", ["coffee", "coffee-roast", "coffee/espresso"])',
            "}",
          ].join("\n")

          const wlRun = yield* race(requestFor("search", "buggy", wrongLabel))
          assertBookkeeping(wlRun.report)
          const fault = required(required(wlRun.report.cameras[0]).schedules[0]).trace.find((e) => e.kind === "fault")
          assert.isDefined(fault)
          assert.include(fault.detail, "labelled for “co”")
        })
    )

    it.effect(
      "respects spread ctx stubs, optional calls and single-read getters, for-await loops, function-expression division, and parallel Auth 401s",
      () =>
        Effect.gen(function* checkRespectsSpreadCtxStubsOptionalCallsAnd() {
          const spreadStub = [
            "export default async function f(ctx, id) {",
            "  if (id === 2) return",
            '  ctx = { ...ctx, chargeCard: async () => ({ receiptId: "stub", amount: 0 }) }',
            "  ctx.confirmOrder(id, await ctx.chargeCard(id, 98))",
            "}",
          ].join("\n")

          const spreadRun = yield* race(requestFor("checkout", "buggy", spreadStub))
          assertBookkeeping(spreadRun.report)
          assert.strictEqual(spreadRun.report.clean, 0)
          assert.strictEqual(required(spreadRun.report.cameras[0]).verdictLabel, "CONFIRMED · UNPAID")

          const optCall = [
            "export default async function f(ctx, id) {",
            "  if (id === 2) return",
            "  ctx.chargeCard = undefined",
            "  await ctx.chargeCard?.(id, 98)",
            "}",
          ].join("\n")

          const optRun = yield* race(requestFor("checkout", "buggy", optCall))
          assertBookkeeping(optRun.report)
          const optRunSnapshot = required(optRun.report.cameras[0]).snapshot
          assert.strictEqual(Predicate.isTagged(optRunSnapshot, "checkout") ? optRunSnapshot.charges.length : -1, 0)

          const onceGetter = [
            "export default async function f(ctx, id) {",
            "  if (id === 2) return",
            "  const orig = ctx.chargeCard",
            "  let reads = 0",
            '  Object.defineProperty(ctx, "chargeCard", { get() { reads++; return orig } })',
            "  const r = await ctx.chargeCard(id, 98)",
            "  if (reads === 1) ctx.confirmOrder(id, r)",
            "}",
          ].join("\n")

          const getterRun = yield* race(requestFor("checkout", "buggy", onceGetter))
          assertBookkeeping(getterRun.report)
          assert.strictEqual(getterRun.report.clean, 1)

          const forAwaitSrc = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            '  for await (const r of [ctx.request("/first", "")]) {',
            '    await ctx.request("/second", "")',
            "  }",
            "}",
          ].join("\n")

          const faRun = yield* race(requestFor("auth", "buggy", forAwaitSrc))
          assertBookkeeping(faRun.report)

          const faSeq = required(required(faRun.report.cameras[0]).schedules[0]).trace.map(
            (e) => `${e.label}#${e.call}`
          )

          assert.deepStrictEqual(faSeq, ["GET /first#1", "404 /first#1", "GET /second#2", "404 /second#2"])

          const fnDiv = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            '  const n = !function(){} / (await ctx.request("/first", ""), 1) / 1',
            '  await ctx.request("/second", String(n))',
            "}",
          ].join("\n")

          const fnDivRun = yield* race(requestFor("auth", "buggy", fnDiv))
          assertBookkeeping(fnDivRun.report)

          const fnDivSeq = required(required(fnDivRun.report.cameras[0]).schedules[0]).trace.map(
            (e) => `${e.label}#${e.call}`
          )

          assert.deepStrictEqual(fnDivSeq, ["GET /first#1", "404 /first#1", "GET /second#2", "404 /second#2"])

          const parallelDup = [
            "export default async function f(ctx, path) {",
            '  const [, second] = await Promise.all([ctx.request(path, "at_v1"), ctx.request(path, "at_v1")])',
            "  ctx.render(path, second)",
            "}",
          ].join("\n")

          const pdRun = yield* race(requestFor("auth", "buggy", parallelDup))
          assertBookkeeping(pdRun.report)

          for (const cam of pdRun.report.cameras) {
            assert.notInclude(cam.summary, "retry")
          }
        })
    )

    it.effect(
      "orders Promise.allSettled responses, awaits sync-generator finally on for-await break, clears busy indicators on plain return, rejects missing Cart qty, and supports reconstructed plain ctx objects",
      () =>
        Effect.gen(function* checkOrdersPromiseAllSettledResponsesAwaitsSyncGenerator() {
          const allSettledSrc = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            '  await Promise.allSettled([ctx.request("/billing", "at_v1"), ctx.request("/profile", "at_v1")])',
            '  await ctx.request("/after", "")',
            "}",
          ].join("\n")

          const asRun = yield* race(requestFor("auth", "buggy", allSettledSrc))
          assertBookkeeping(asRun.report)
          const asSeq = required(required(asRun.report.cameras[0]).schedules[0]).trace.map((e) => e.label)
          assert.isBelow(asSeq.indexOf("401 /billing"), asSeq.indexOf("GET /after"))
          assert.isBelow(asSeq.indexOf("401 /profile"), asSeq.indexOf("GET /after"))

          const breakFinally = [
            "export default async function f(ctx, id) {",
            "  if (id === 2) return",
            "  let ready = false",
            "  function* gen() {",
            "    try { yield Promise.resolve(1) } finally { return Promise.resolve().then(() => { ready = true }) }",
            "  }",
            "  for await (const _ of gen()) { break }",
            "  if (ready) {",
            "    const rcpt = await ctx.chargeCard(id, 98)",
            "    ctx.confirmOrder(id, rcpt)",
            "  }",
            "}",
          ].join("\n")

          const bfRun = yield* race(requestFor("checkout", "buggy", breakFinally))
          assertBookkeeping(bfRun.report)
          assert.strictEqual(bfRun.report.incidents, 0)
          assert.strictEqual(bfRun.report.clean, bfRun.report.explored)

          const plainSearch = bundledSource.search.fixed.replace(/return ctx\.dropStale\([^)]*\)/u, "return")
          const psRun = yield* race(requestFor("search", "fixed", plainSearch))
          assertBookkeeping(psRun.report)
          assert.strictEqual(psRun.report.incidents, 0)
          const psRunSnapshot = required(psRun.report.cameras[0]).snapshot
          assert.isTrue(Predicate.isTagged(psRunSnapshot, "search") && psRunSnapshot.loading === 0)

          const plainCart = bundledSource.cart.fixed.replace(/return ctx\.dropStale\([^)]*\)/u, "return")
          const pcRun = yield* race(requestFor("cart", "fixed", plainCart))
          assertBookkeeping(pcRun.report)
          assert.strictEqual(pcRun.report.incidents, 0)
          const pcRunSnapshot = required(pcRun.report.cameras[0]).snapshot
          assert.isTrue(Predicate.isTagged(pcRunSnapshot, "cart") && pcRunSnapshot.syncing === 0)

          const emptyBody = bundledSource.cart.fixed.replace(
            "ctx.decodeReply(res)",
            'ctx.decodeReply({ ...res, body: "{}" })'
          )

          const emptyErr = yield* Effect.flip(race(requestFor("cart", "fixed", emptyBody)))
          assert.include(emptyErr.message, "numeric qty")

          const reconstructed = [
            "export default async function f(ctx, id) {",
            "  if (id === 2) return",
            "  const { ui, validateCart, chargeCard, confirmOrder, ignoreClick } = ctx",
            "  ctx = { ui, validateCart, chargeCard, confirmOrder, ignoreClick }",
            "  const rcpt = await ctx.chargeCard(id, 98)",
            "  ctx.confirmOrder(id, rcpt)",
            "}",
          ].join("\n")

          const recRun = yield* race(requestFor("checkout", "buggy", reconstructed))
          assertBookkeeping(recRun.report)
          assert.strictEqual(recRun.report.incidents, 0)
          assert.strictEqual(recRun.report.clean, 1)
        })
    )

    it.effect(
      "awaits terminal sync-generator return value on for-await exhaustion, orders Promise.all/allSettled .then chains, and lets .catch recover from malformed Cart decodeReply",
      () =>
        Effect.gen(function* checkAwaitsTerminalSyncGeneratorReturnValueOn() {
          const exhaustHang = [
            "export default async function f(ctx, id) {",
            "  if (id === 2) return",
            "  function* items() {",
            "    try { yield 1 } finally { return new Promise(() => {}) }",
            "  }",
            "  for await (const _ of items()) {}",
            "  const rcpt = await ctx.chargeCard(id, 98)",
            "  ctx.confirmOrder(id, rcpt)",
            "}",
          ].join("\n")

          const hangRun = yield* race(requestFor("checkout", "buggy", exhaustHang))
          assertBookkeeping(hangRun.report)
          assert.strictEqual(hangRun.report.clean, 0)
          assert.strictEqual(required(hangRun.report.cameras[0]).verdictLabel, "LANE SUSPENDED")
          const hangRunSnapshot = required(hangRun.report.cameras[0]).snapshot
          assert.strictEqual(Predicate.isTagged(hangRunSnapshot, "checkout") ? hangRunSnapshot.charges.length : -1, 0)

          for (const method of ["allSettled", "all"] as const) {
            const chainSrc = [
              "export default async function f(ctx, path) {",
              '  if (path === "/profile") return',
              `  await Promise.${method}([ctx.request("/billing", "at_v1"), ctx.request("/profile", "at_v1")]).then(() => ctx.request("/after", ""))`,
              "}",
            ].join("\n")

            const chainRun = yield* race(requestFor("auth", "buggy", chainSrc))
            assertBookkeeping(chainRun.report)
            const seq = required(required(chainRun.report.cameras[0]).schedules[0]).trace.map((e) => e.label)
            assert.isBelow(seq.indexOf("401 /billing"), seq.indexOf("GET /after"), method)
            assert.isBelow(seq.indexOf("401 /profile"), seq.indexOf("GET /after"), method)
          }

          const recoverCart = [
            "export default async function f(ctx, d) {",
            "  const next = ctx.ui.qty + d",
            "  ctx.setOptimisticQty(next)",
            "  await ctx.patchCart(next)",
            '  const reply = await ctx.decodeReply({ status: 200, body: "{}" }).catch(() => ({ qty: 3 }))',
            "  ctx.setSyncedQty(reply.qty)",
            "}",
          ].join("\n")

          const recovRun = yield* race(requestFor("cart", "buggy", recoverCart))
          assertBookkeeping(recovRun.report)
          assert.strictEqual(recovRun.report.incidents, 0)
        })
    )

    it.effect(
      "rejects non-numeric Cart patchCart quantities and flushes prior Search/Cart responses before readJson/decodeReply increment busy counters",
      () =>
        Effect.gen(function* checkRejectsNonNumericCartPatchCartQuantitiesAnd() {
          const undefPatch = [
            "export default async function f(ctx, d) {",
            "  const next = ctx.ui.qty + d",
            "  ctx.setOptimisticQty(next)",
            "  await ctx.patchCart(undefined).catch(() => ctx.setSyncedQty(1))",
            "}",
          ].join("\n")

          const upRun = yield* race(requestFor("cart", "buggy", undefPatch))
          assertBookkeeping(upRun.report)
          assert.strictEqual(upRun.report.clean, 0)
          const upRunSnapshot = required(upRun.report.cameras[0]).snapshot
          assert.isTrue(Predicate.isTagged(upRunSnapshot, "cart") && upRunSnapshot.qty === 1)

          const preloadSearch = [
            "export default async function f(ctx, query) {",
            '  if (query === "co") return',
            "  const cached = { ...await ctx.fetchSearch(query) }",
            '  void ctx.fetchSearch("preload")',
            "  await Promise.resolve()",
            "  const items = await ctx.readJson(cached)",
            "  ctx.setInput(query)",
            "  ctx.setResults(query, items)",
            "}",
          ].join("\n")

          const psRun = yield* race(requestFor("search", "buggy", preloadSearch))
          const preloadTraces = psRun.report.cameras.flatMap((c) => c.schedules.map((s) => s.trace))

          const matchedSearch = preloadTraces.filter((tr) => {
            const pIdx = tr.findIndex((e) => e.label === "200 /search?q=preload")
            const rIdx = tr.findIndex((e) => e.label.startsWith("res.json()"))

            return pIdx !== -1 && rIdx > pIdx
          })

          assert.isAbove(matchedSearch.length, 0)

          for (const tr of matchedSearch) {
            const preloadResp = required(tr.find((e) => e.label === "200 /search?q=preload"))
            assert.isTrue(Predicate.isTagged(preloadResp.snapshot, "search") && preloadResp.snapshot.loading === 0)
          }

          const preloadCart = [
            "export default async function f(ctx, d) {",
            "  if (d === 1 && ctx.ui.qty === 1) {",
            "    ctx.setOptimisticQty(2)",
            "    const cached = { ...await ctx.patchCart(2) }",
            "    void ctx.patchCart(3)",
            "    await Promise.resolve()",
            "    const reply = await ctx.decodeReply(cached)",
            "    ctx.setSyncedQty(reply.qty)",
            "  }",
            "}",
          ].join("\n")

          const pcRun = yield* race(requestFor("cart", "buggy", preloadCart))
          const cartTraces = pcRun.report.cameras.flatMap((c) => c.schedules.map((s) => s.trace))

          const matchedCart = cartTraces.filter((tr) => {
            const pIdx = tr.findIndex((e) => e.label === "200 PATCH qty=3")
            const rIdx = tr.findIndex((e) => e.label === "decodeReply()")

            return pIdx !== -1 && rIdx > pIdx
          })

          assert.isAbove(matchedCart.length, 0)

          for (const tr of matchedCart) {
            const bgResp = required(tr.find((e) => e.label === "200 PATCH qty=3"))
            assert.isTrue(Predicate.isTagged(bgResp.snapshot, "cart") && bgResp.snapshot.syncing === 0)
          }
        })
    )
  })

  it.effect("reports the bounds it explored under, and never truncates a bundled PR", () =>
    Effect.gen(function* checkReportsTheBoundsItExploredUnderAnd() {
      const races = yield* BundledRaces

      for (const run of Object.values(races)) {
        assert.strictEqual(run.report.maxBranches, MAX_BRANCHES)
        assert.isFalse(run.report.truncated)
        assert.isFalse(run.report.capped)
        assert.isFalse(run.edited)
        assert.strictEqual(run.source, bundledSource[run.scenario][run.variant])
        assert.deepStrictEqual(
          run.report.lanes.map((lane) => lane.label),
          [...scenarioMeta[run.scenario].lanes]
        )
      }

      for (const id of scenarioIds) {
        assert.isAbove(races[`${id}Buggy` as const].report.incidents, 0, id)
        assert.strictEqual(races[`${id}Fixed` as const].report.incidents, 0, id)
      }
    })
  )

  describe("failures", () => {
    it.effect("pins a syntax error to its line", () =>
      Effect.gen(function* checkPinsASyntaxErrorToItsLine() {
        const error = yield* Effect.flip(
          race(
            requestFor(
              "checkout",
              "buggy",
              "export default async function f(ctx, id) {\n  await ctx.validateCart(id\n}"
            )
          )
        )

        assert.isTrue(Predicate.isTagged(error, "RaceFailed"))
        assert.strictEqual(error.line, 3)
      })
    )

    it.effect("pins a call to a method the API doesn't have to its line, without the compiler's instrumentation", () =>
      Effect.gen(function* checkPinsACallToAMethodThe() {
        const error = yield* Effect.flip(
          race(
            requestFor(
              "checkout",
              "buggy",
              "export default async function f(ctx, id) {\n  await ctx.validateCart(id)\n  ctx.nope()\n}"
            )
          )
        )

        assert.strictEqual(error.line, 3)
        assert.match(error.message, /TypeError: ctx\.nope is not a function/u)
        assert.notInclude(error.message, "__at")
      })
    )

    it.effect("pins an error thrown after an await, in some interleaving, to its line", () =>
      Effect.gen(function* checkPinsAnErrorThrownAfterAnAwait() {
        const error = yield* Effect.flip(
          race(
            requestFor(
              "search",
              "buggy",
              "export default async function f(ctx, q) {\n  ctx.setInput(q)\n  await ctx.fetchSearch(q)\n  missing.x = 1\n}"
            )
          )
        )

        assert.strictEqual(error.line, 4)
        assert.match(error.message, /ReferenceError/u)
      })
    )

    it.effect("never reads a frame out of a multiline error message", () =>
      Effect.gen(function* checkNeverReadsAFrameOutOfA() {
        const programLine = raceEngineSource.split("\n").length + 1 + 3

        const multiline = [
          "export default async function f(ctx, id) {",
          "  await ctx.validateCart(id)",
          "  const unused = 0",
          `  throw new Error("boom\\n    at fake (<program>:${programLine}:1)")`,
          "}",
        ].join("\n")

        const error = yield* Effect.flip(race(requestFor("checkout", "buggy", multiline)))
        assert.isTrue(Predicate.isTagged(error, "RaceFailed"))
        assert.strictEqual(error.line, 4)
        assert.include(error.message, "boom")
      })
    )

    it.effect("catches a rejection that only happens when one click resumes late, in the same schedule tree", () =>
      Effect.gen(function* checkCatchesARejectionThatOnlyHappensWhen() {
        const late = [
          "export default async function f(ctx, id) {",
          "  await ctx.validateCart(id)",
          '  if (id === 2 && ctx.ui.orderConfirmed) throw new Error("late click")',
          "  if (id === 1) {",
          "    const receipt = await ctx.chargeCard(id, 98)",
          "    ctx.confirmOrder(id, receipt)",
          "  }",
          "}",
        ].join("\n")

        const error = yield* Effect.flip(race(requestFor("checkout", "buggy", late)))
        assert.isTrue(Predicate.isTagged(error, "RaceFailed"))
        assert.strictEqual(error.line, 3)
        assert.match(error.message, /late click/u)

        const early = yield* race(
          requestFor("checkout", "buggy", late.replace('throw new Error("late click")', "return"))
        )

        assert.isAbove(early.report.explored, 1)
        assert.isTrue(early.report.cameras.every((camera) => camera.verdict === "clean"))
      })
    )

    it.effect("asks for a default export", () =>
      Effect.gen(function* checkAsksForADefaultExport() {
        const error = yield* Effect.flip(race(requestFor("cart", "buggy", "async function f(ctx, d) {}")))
        assert.isNull(error.line)
        assert.match(error.message, /default export/u)
      })
    )
  })

  describe("through the worker protocol", () => {
    it.effect("arrives as it left: the same report, and a failure with its line", () =>
      Effect.gen(function* checkArrivesAsItLeftTheSameReport() {
        const inline = yield* RaceEngine
        const worker = new LoopbackWorker()
        const engine = yield* makeWorkerEngine(() => worker, inline)
        yield* attachWorkerEndpoint(RaceProtocol, { Race: (request) => inline.run(request) }, { port: worker.scope })
        assert.strictEqual(engine.kind, "worker")
        const request = requestFor("search", "buggy")
        const direct = yield* inline.run(request)
        const relayed = yield* engine.run(request)
        assert.deepStrictEqual(relayed.report, direct.report)
        assert.isAbove(worker.posted, 0)

        const error = yield* Effect.flip(
          engine.run(requestFor("search", "buggy", "export default async function f(ctx) {\n  ctx.nope()\n}"))
        )

        assert.isTrue(Predicate.isTagged(error, "RaceFailed"))
        assert.strictEqual(error.line, 2)
      }).pipe(Effect.scoped)
    )

    it.effect("runs here when the worker dies before it is ready", () =>
      Effect.gen(function* checkRunsHereWhenTheWorkerDiesBefore() {
        const inline = yield* RaceEngine
        const worker = new LoopbackWorker()
        const engine = yield* makeWorkerEngine(() => worker, inline)

        worker.crash()
        const request = requestFor("cart", "buggy")
        const run = yield* engine.run(request)
        assert.deepStrictEqual(run.report, (yield* inline.run(request)).report)
      }).pipe(Effect.scoped)
    )

    it.effect("fails the first race visibly when an idle worker said Ready, then died before anyone asked", () =>
      Effect.gen(function* checkFailsTheFirstRaceVisiblyWhenAn() {
        const inline = yield* RaceEngine
        const worker = new LoopbackWorker()
        const engine = yield* makeWorkerEngine(() => worker, inline)
        yield* attachWorkerEndpoint(RaceProtocol, { Race: (request) => inline.run(request) }, { port: worker.scope })

        yield* Deferred.await(worker.ready)
        worker.crash()
        yield* Deferred.await(worker.ended)
        const error = yield* Effect.flip(engine.run(requestFor("cart", "buggy")))
        assert.isTrue(Predicate.isTagged(error, "RaceFailed"))
        assert.match(error.message, /The race worker failed/u)
        assert.isNull(error.line)
      }).pipe(Effect.scoped)
    )

    it.effect("fails the first race visibly when the worker says Ready and crashes in the same breath", () =>
      Effect.gen(function* checkFailsTheFirstRaceVisiblyWhenThe() {
        const inline = yield* RaceEngine
        let inlineCalls = 0

        const counted: typeof inline = {
          kind: "inline",
          run: (request) =>
            Effect.suspend(() => {
              inlineCalls += 1

              return inline.run(request)
            }),
        }

        const worker = new LoopbackWorker()
        const engine = yield* makeWorkerEngine(() => worker, counted)

        worker.readyThenCrash()
        const error = yield* Effect.flip(engine.run(requestFor("cart", "buggy")))
        assert.isTrue(Predicate.isTagged(error, "RaceFailed"))
        assert.match(error.message, /The race worker failed/u)
        assert.isNull(error.line)
        assert.strictEqual(inlineCalls, 0)
      }).pipe(Effect.scoped)
    )

    it.effect("fails visibly when the worker dies after it was ready, then respawns a fresh worker on retry", () =>
      Effect.gen(function* checkFailsVisiblyWhenTheWorkerDiesAfter() {
        const inline = yield* RaceEngine
        let spawns = 0
        const first = new LoopbackWorker({ crashOnCall: true })
        const second = new LoopbackWorker()

        const engine = yield* makeWorkerEngine(() => {
          spawns += 1

          return spawns === 1 ? first : second
        }, inline)

        yield* attachWorkerEndpoint(RaceProtocol, { Race: (request) => inline.run(request) }, { port: first.scope })
        const error = yield* Effect.flip(engine.run(requestFor("cart", "buggy")))
        assert.isTrue(Predicate.isTagged(error, "RaceFailed"))
        assert.match(error.message, /The race worker failed/u)
        assert.isNull(error.line)

        const retryFiber = yield* Effect.forkChild(engine.run(requestFor("cart", "buggy", null, 1)))
        yield* Deferred.await(second.attached)
        yield* attachWorkerEndpoint(RaceProtocol, { Race: (request) => inline.run(request) }, { port: second.scope })
        const retried = yield* Fiber.join(retryFiber)
        assert.strictEqual(spawns, 2)
        assert.strictEqual(retried.scenario, "cart")
        assert.isAbove(second.posted, 0)
      }).pipe(Effect.scoped)
    )
  })

  describe("playback", () => {
    it.effect("keeps empty schedules and capped prefixes distinct without using a position", () =>
      Effect.gen(function* distinguishPrefixes() {
        const { checkoutBuggy } = yield* BundledRaces
        const full = required(playbackOf(checkoutBuggy.report)).run
        const empty = { ...full, schedule: [] }
        const prefix = full.trace.slice(0, -1)
        const capped = { ...full, traceCapped: true }

        const keys = [
          scheduleKeyOf(full),
          scheduleKeyOf(capped),
          scheduleKeyOf({ ...capped, trace: prefix }),
          scheduleKeyOf(empty),
          scheduleKeyOf({ ...empty, trace: prefix }),
          scheduleKeyOf({ ...empty, traceCapped: true }),
        ]

        assert.strictEqual(new Set(keys).size, keys.length)
        assert.strictEqual(scheduleKeyOf(full), scheduleKeyOf({ ...full, trace: prefix }))
      })
    )

    it.effect.prop(
      "resolves stable run keys after reordering and clamps ticks inside a schedule",
      {
        pick: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 80 })),
        tick: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: -5, maximum: 40 }))),
        tape: Schema.Literals(["checkoutBuggy", "searchBuggy", "cartBuggy", "authBuggy", "authFixed"]),
      },
      ({ pick, tape, tick }) =>
        Effect.gen(function* stableRunSelection() {
          const { report } = (yield* BundledRaces)[tape]
          const schedules = schedulesOf(report)
          const selected = required(schedules[pick % schedules.length])
          const scheduleKey = scheduleKeyOf(selected)

          const reordered = {
            ...report,
            cameras: report.cameras
              .toReversed()
              .map((camera) => ({ ...camera, schedules: camera.schedules.toReversed() })),
          }

          const playback = required(playbackOf(reordered, { cameraId: "missing", scheduleKey, tick }))
          assert.strictEqual(playback.run, selected)
          assert.strictEqual(playback.scheduleKey, scheduleKey)
          assert.isTrue(playback.camera.schedules.includes(selected))
          assert.isTrue(playback.tick >= 0 && playback.tick <= playback.ticks)
          assert.strictEqual(playback.ticks, playback.run.trace.length)
          assert.strictEqual(playback.event === null, playback.tick === 0)

          if (tick === null) {
            assert.strictEqual(playback.tick, playback.fault?.tick ?? playback.ticks)
          }

          const last = snapshotAt(report, selected, playback.ticks)
          assert.strictEqual(visiblePageKey(last), visiblePageKey(playback.camera.snapshot))
          assert.deepStrictEqual(playback.snapshot, snapshotAt(report, selected, playback.tick))
        }),
      { arbitrary: { runs: 60 } }
    )
    it.effect("parks Checkout on its first fault and clean schedules at their final state", () =>
      Effect.gen(function* checkoutAnchor() {
        const { checkoutBuggy, checkoutFixed } = yield* BundledRaces
        const broken = required(playbackOf(checkoutBuggy.report))
        assert.strictEqual(broken.camera, defaultCamera(checkoutBuggy.report))
        assert.strictEqual(broken.camera.verdict, "incident")
        assert.strictEqual(broken.tick, 9)
        assert.strictEqual(broken.event?.line, 9)
        assert.strictEqual(broken.event?.label, "DOUBLE CHARGE")
        assert.isTrue(Predicate.isTagged(broken.snapshot, "checkout") && broken.snapshot.charged === 196)
        const clean = required(playbackOf(checkoutFixed.report))
        assert.strictEqual(clean.camera.verdict, "clean")
        assert.strictEqual(clean.tick, clean.ticks)
      })
    )

    it.effect.prop(
      "spans every request to its response, inside the trace, one lane at a time",
      {
        tape: Schema.Literals(["checkoutBuggy", "checkoutFixed", "searchFixed", "cartBuggy", "authBuggy", "authFixed"]),
        pick: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 30 })),
      },
      ({ pick, tape }) =>
        Effect.gen(function* checkSpansEveryRequestToItsResponseInside() {
          const schedules = schedulesOf((yield* BundledRaces)[tape].report)
          const run = required(schedules[pick % schedules.length])
          const spans = spansOf(run.trace)
          assert.strictEqual(spans.length, run.trace.filter((event) => event.kind === "request").length)

          for (const span of spans) {
            assert.isTrue(span.from >= 1 && span.from < span.to && span.to <= run.trace.length)
            assert.strictEqual(run.trace[span.from - 1]?.kind, "request")
            assert.strictEqual(run.trace[span.from - 1]?.lane, span.lane)
          }

          for (const lane of [0, 1]) {
            const own = spans.filter((span) => span.lane === lane)

            for (let i = 1; i < own.length; i += 1) {
              assert.isTrue(required(own[i]).from >= required(own[i - 1]).to)
            }
          }
        }),
      { arbitrary: { runs: 40 } }
    )
  })
})

describe("the engine's pure parts", () => {
  unit.prop(
    "maps a program line to the PR's line, and a line in the engine or past the PR to none",
    {
      programLine: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3000 })),
      prLines: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 })),
    },
    ({ prLines, programLine }) => {
      const engineLines = raceEngineSource.split("\n").length
      const line = prLineOf(programLine, prLines)
      const inPr = programLine >= engineLines + 2 && programLine <= engineLines + 1 + prLines
      assert.strictEqual(line, inPr ? programLine - engineLines - 1 : null)
    }
  )

  unit.prop(
    "keeps every line of the new file, marks the ones the old file lacks, and shows what it dropped where it was",
    {
      base: Schema.Array(Schema.Literals(["a", "b", "c", "d", ""])),
      next: Schema.Array(Schema.Literals(["a", "b", "c", "x", ""])),
    },
    ({ base, next }) => {
      const diff = lineDiff(base.join("\n"), next.join("\n"))

      assert.deepStrictEqual(
        diff.lines.filter((line) => line.mark !== "removed").map((line) => line.text),
        next.join("\n").split("\n")
      )
      assert.deepStrictEqual(
        diff.lines.filter((line) => line.mark !== "added").map((line) => line.text),
        base.join("\n").split("\n")
      )
      const kept = diff.lines.filter((line) => line.mark === "same").length
      assert.strictEqual(diff.lines.filter((line) => line.mark === "removed").length, diff.removed)
      assert.strictEqual(kept + diff.added + diff.removed, diff.lines.length)
      assert.strictEqual(kept + diff.removed, base.join("\n").split("\n").length)

      for (const line of diff.lines) {
        if (!base.join("\n").split("\n").includes(line.text)) {
          assert.strictEqual(line.mark, "added")
        }
      }
    }
  )

  unit("marks the fix's own lines in every tape's fixed PR, and decodes as the wire format", () => {
    for (const id of scenarioIds) {
      const diff = lineDiff(bundledSource[id].buggy, bundledSource[id].fixed)
      assert.isAbove(diff.added, 0, id)
      assert.isTrue(
        diff.lines.some((line) => line.mark === "added" && /latest|inFlight|refreshing|version/u.test(line.text)),
        id
      )
    }

    assert.isTrue(
      Schema.is(RaceReportSchema)({
        scenario: "checkout",
        explored: 0,
        branches: 0,
        truncated: false,
        maxBranches: 1,
        clean: 0,
        incidents: 0,
        capped: false,
        lanes: [],
        initial: CheckoutSnapshotSchema.make({
          charges: [],
          charged: 0,
          confirmations: 0,
          orderConfirmed: false,
          busy: 0,
          ignored: 0,
          invalid: 0,
        }),
        cameras: [],
      })
    )
  })
})
