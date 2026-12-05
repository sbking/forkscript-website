import { assert, describe, it, layer } from "@effect/vitest"
import {
  attachWorkerEndpoint,
  type WorkerEndpointPort,
  type WorkerPort,
  type WorkerPortEvent,
} from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect, Fiber, Layer, Schema } from "effect"

/**
 * The race engine on the real ForkScript VM. Each bundled PR must explore exactly the interleavings its awaits allow,
 * and no more: the buggy PRs must reach their incidents in exactly the schedules that interleave the two calls' awaits
 * badly, the fixed PRs in none. Every response must land where its lane really resumed, edits must change the
 * schedules the way their awaits do and be judged on what they really did, failures in any interleaving must point at
 * the PR's own line, and a race through the worker protocol must arrive as it left, or run here when the worker never
 * came up.
 */
import { lineDiff } from "#domain/Diff"
import { defaultCameraIndex, playbackOf, snapshotAt, spansOf } from "#domain/Playback"
import { type RaceReport, RaceReport as RaceReportSchema, type ScheduleRun, visiblePageKey } from "#domain/Race"
import { RaceProtocol } from "#domain/RaceProtocol"
import { scenarioIds, scenarioMeta } from "#domain/Scenarios"

import { searchAlert, searchStaleness } from "../src/components/MiniScreens.ts"
import type { TraceEvent } from "../src/domain/Race.ts"
import { raceEngineSource } from "../src/guest/race.guest.bundle.ts"
import { bundledSource, makeWorkerEngine, MAX_BRANCHES, prLineOf, RaceEngine } from "../src/services/RaceEngine.ts"
import { BundledRaces, race, requestFor } from "./fixtures.ts"

/** Every schedule of a report, in camera order. */
const schedulesOf = (report: RaceReport): ReadonlyArray<ScheduleRun> =>
  report.cameras.flatMap((camera) => camera.schedules)

/** The bookkeeping every report keeps, whatever the PR. */
const assertBookkeeping = (report: RaceReport) => {
  const schedules = schedulesOf(report)
  assert.strictEqual(schedules.length, report.explored)
  assert.strictEqual(report.clean + report.incidents, report.explored)
  assert.strictEqual(
    report.cameras.filter((camera) => camera.verdict === "clean").reduce((n, camera) => n + camera.schedules.length, 0),
    report.clean
  )
  // Each schedule is a distinct path through the scheduler's choices.
  assert.strictEqual(new Set(schedules.map((run) => JSON.stringify(run.schedule))).size, schedules.length)
  // Clean cameras come first, and no two cameras end on the same page.
  const verdicts = report.cameras.map((camera) => camera.verdict)
  assert.deepStrictEqual(
    verdicts,
    [...verdicts].sort((a, b) => (a === b ? 0 : a === "clean" ? -1 : 1))
  )
  assert.strictEqual(
    new Set(report.cameras.map((camera) => JSON.stringify(camera.snapshot))).size,
    report.cameras.length
  )
  report.cameras.forEach((camera, index) => {
    assert.strictEqual(camera.id, `CAM ${String(index + 1).padStart(2, "0")}`)
    for (const run of camera.schedules) {
      // Every step is numbered in order, and the last step's visible page matches the camera's page.
      run.trace.forEach((event, i) => assert.strictEqual(event.tick, i + 1))
      assert.strictEqual(visiblePageKey(run.trace.at(-1)?.snapshot ?? report.initial), visiblePageKey(camera.snapshot))
      assert.strictEqual(run.traceCapped, run.trace.at(-1)?.kind === "cap")
      assertResumptions(run.trace)
    }
  })
  assert.strictEqual(
    report.capped,
    schedules.some((run) => run.traceCapped)
  )
  // The VM ran at least one branch per schedule: the rest differed only in where the driver's bookkeeping ran.
  assert.isAtLeast(report.branches, report.explored)
}

/**
 * Every schedule a Checkout report reached starts exactly the `expected` calls, answers each of them, and ends with no
 * call busy.
 */
const assertAllAnswered = (report: RaceReport, expected: ReadonlyArray<string>) => {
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
    const last = run.trace.at(-1)!.snapshot
    assert.isTrue(last._tag === "checkout" && last.busy === 0, `busy at the end ${at}`)
  }
}

/**
 * Every response answers one earlier request of its own lane, once, and lands inside the continuation that resumed
 * on it: before any later step of its lane. (A lane that reads its answer and then parks on an await of its own, a
 * shared refresh, makes no step there, so the next step may be another lane's.)
 */
const assertResumptions = (trace: ReadonlyArray<TraceEvent>) => {
  const requests = new Map<number, TraceEvent>()
  const answered = new Set<number>()
  trace.forEach((event) => {
    if (event.kind === "request") {
      assert.isNotNull(event.call, `t${event.tick} request without a call`)
      requests.set(event.call!, event)
    }
    if (event.kind !== "response") return
    const request = requests.get(event.call ?? -1)
    assert.isDefined(request, `t${event.tick} answers no request`)
    assert.isBelow(request!.tick, event.tick)
    assert.strictEqual(request!.lane, event.lane)
    assert.isFalse(answered.has(event.call!), `t${event.tick} answers call ${event.call} twice`)
    answered.add(event.call!)
    // No step of the lane between its request and the response: the lane was suspended on it.
    const between = trace
      .slice(request!.tick, event.tick - 1)
      .filter((step) => step.lane === event.lane && step.kind !== "fault")
    for (const step of between) {
      assert.isTrue(
        step.kind === "request" || step.kind === "response",
        `t${step.tick} runs lane ${event.lane} while call ${event.call} is open`
      )
    }
  })
}

/** Each step's line holds the call the step names: the line instrumentation is the PR's own. */
const assertLines = (report: RaceReport, source: string) => {
  const lines = source.split("\n")
  for (const run of schedulesOf(report)) {
    for (const event of run.trace) {
      if (event.line === null) continue
      const text = lines[event.line - 1] ?? ""
      const call = /^(?:[\w ]*?)(\w+)\(/.exec(event.label)?.[1]
      if (event.kind === "request" && call !== undefined && /^[a-z]/.test(call) && !event.label.startsWith("GET")) {
        assert.include(text, `ctx.${call}`, `t${event.tick} ${event.label}`)
      }
      // A watched read sits on the line the VM read it on.
      if (event.kind === "guard" && /^(ui|session)\./.test(event.label)) {
        assert.isNotNull(event.line, `t${event.tick} ${event.label}`)
        assert.include(text, event.label.split(" ")[0]!, `t${event.tick} ${event.label}`)
      }
    }
  }
}

layer(Layer.mergeAll(RaceEngine.layerInline, BundledRaces.layer), {
  timeout: "300 seconds",
  excludeTestServices: true,
})("RaceEngine", (it) => {
  describe("01 Checkout", () => {
    it.effect("finds the double charge in exactly the 4 of 6 schedules where both clicks pass the check", () =>
      Effect.gen(function* () {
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
        const incident = report.cameras[1]!
        assert.deepStrictEqual(incident.snapshot, {
          _tag: "checkout",
          charges: [98, 98],
          charged: 196,
          confirmations: 2,
          orderConfirmed: true,
          busy: 0,
          ignored: 0,
          invalid: 0,
        })
        // In every incident both clicks read orderConfirmed as false, on line 11, before either confirmed.
        for (const run of incident.schedules) {
          const reads = run.trace.filter((event) => event.kind === "guard")
          assert.deepStrictEqual(
            reads.map((event) => event.label),
            ["ui.orderConfirmed → false", "ui.orderConfirmed → false"]
          )
          // In every incident both clicks read orderConfirmed as false, on line 8, before either confirmed.
          assert.deepStrictEqual(
            reads.map((event) => event.line),
            [8, 8]
          )
          assert.strictEqual(run.trace.filter((event) => event.kind === "fault").length, 1)
        }
      })
    )

    it.effect("records each response where its click really resumed: the double charge never answers Click #2", () =>
      Effect.gen(function* () {
        const { report } = (yield* BundledRaces).checkoutBuggy
        const incident = report.cameras[1]!
        assert.strictEqual(incident.id, "CAM 02")
        // The first schedule explored: the scheduler takes the oldest ready job at every choice.
        const run = incident.schedules.find((candidate) => candidate.schedule.slice(0, 3).join() === "0,0,0")
        assert.isDefined(run)
        const steps = run!.trace.map((event) => [event.tick, event.lane, event.kind, event.label, event.line])
        assert.deepStrictEqual(steps, [
          [1, 0, "request", "validateCart(#1)", 7],
          [2, 1, "request", "validateCart(#2)", 7],
          [3, 0, "response", "validateCart ✓ $98.00", 7],
          [4, 0, "guard", "ui.orderConfirmed → false", 8],
          [5, 0, "request", "chargeCard(#1, $98.00)", 9],
          [6, 1, "response", "validateCart ✓ $98.00", 7],
          [7, 1, "guard", "ui.orderConfirmed → false", 8],
          [8, 1, "request", "chargeCard(#2, $98.00)", 9],
          // Click #2 is still inside chargeCard: the fault is the world's, and answers nothing.
          [9, 1, "fault", "DOUBLE CHARGE", 9],
          [10, 0, "response", "chargeCard ✓ rcpt_1", 9],
          [11, 0, "state", "confirmOrder(#1)", 10],
          [12, 1, "response", "chargeCard ✓ rcpt_2", 9],
          [13, 1, "state", "confirmOrder(#2)", 10],
        ])
        // Each response pairs with its own request by call, not by lane.
        const calls = run!.trace.filter((event) => event.call !== null).map((event) => [event.kind, event.call])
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
      Effect.gen(function* () {
        const { report } = (yield* BundledRaces).checkoutFixed
        assertBookkeeping(report)
        assertLines(report, bundledSource.checkout.fixed)
        assert.strictEqual(report.explored, 1)
        assert.strictEqual(report.incidents, 0)
        const trace = report.cameras[0]!.schedules[0]!.trace
        assert.include(
          trace.map((event) => event.label),
          "ignoreClick(#2)"
        )
      })
    )

    it.effect("brings the double charge back when an edit moves the lock after the first await", () =>
      Effect.gen(function* () {
        const late = bundledSource.checkout.fixed.replace(
          "  inFlight = true\n  try {\n    const cart = await ctx.validateCart(clickId)\n",
          "  try {\n    const cart = await ctx.validateCart(clickId)\n    inFlight = true\n"
        )
        assert.notStrictEqual(late, bundledSource.checkout.fixed)
        const { edited, report } = yield* race(requestFor("checkout", "fixed", late))
        assert.isTrue(edited)
        assertBookkeeping(report)
        // The lock is per branch: each interleaving starts with its own `inFlight = false`.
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
      Effect.gen(function* () {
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
            // Both requests are recorded before either response: the lane received nothing while it started them.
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
        Effect.gen(function* () {
          const both = [
            "export default async function f(ctx, id) {",
            "  const [, receipt] = await Promise.all([ctx.validateCart(id), ctx.chargeCard(id, 98)])",
            "  return receipt.amount",
            "}",
          ].join("\n")
          const { report } = yield* race(requestFor("checkout", "buggy", both))
          assertBookkeeping(report)
          // Two settling `validateCart`s under `Promise.all` spend the branch budget on microtask orderings (as in the
          // two-`validateCart` test above), so this checks every schedule it did reach rather than `truncated`.
          assertAllAnswered(report, ["validateCart", "validateCart", "chargeCard", "chargeCard"])
          // Both clicks charged and neither confirmed: the summary says so rather than claim a confirmed order.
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
      Effect.gen(function* () {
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
      Effect.gen(function* () {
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
      Effect.gen(function* () {
        const last = ["export default async function f(ctx, id) {", "  await ctx.validateCart(id)", "}"].join("\n")
        const { report } = yield* race(requestFor("checkout", "buggy", last))
        assertBookkeeping(report)
        assertAllAnswered(report, ["validateCart", "validateCart"])
        assert.isFalse(report.truncated)
      })
    )

    it.effect("never answers a request while the lane is still evaluating the next one's arguments", () =>
      Effect.gen(function* () {
        // Reading `ctx.session.accessToken` for /profile runs after /billing started, in the same synchronous run.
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
      Effect.gen(function* () {
        const unrelated = bundledSource.search.buggy.replace(
          "ctx.setResults(query, items)",
          'ctx.setResults("effect", ["unrelated"])'
        )
        assert.notStrictEqual(unrelated, bundledSource.search.buggy)
        const { report } = yield* race(requestFor("search", "buggy", unrelated))
        assertBookkeeping(report)
        assert.deepStrictEqual([report.explored, report.clean, report.incidents], [6, 0, 6])
        assert.lengthOf(report.cameras, 1)
        const camera = report.cameras[0]!
        assert.strictEqual(camera.verdictLabel, "WRONG ITEMS · “effect”")
        assert.include(camera.summary, "the dropdown items do not match the current query")
        for (const run of camera.schedules) {
          for (const write of run.trace.filter((event) => event.label.startsWith("setResults"))) {
            assert.strictEqual(write.detail, "The dropdown now shows 1 item under “effect”.")
          }
        }
        assert.notInclude(camera.summary, "older response")
        const snapshot = camera.snapshot
        assert.isTrue(snapshot._tag === "search")
        if (snapshot._tag !== "search") return
        assert.deepInclude(snapshot, { input: "effect", resultsFor: "effect", items: ["unrelated"] })
        const alert = (s: typeof snapshot) => searchAlert(s, searchStaleness(s).listOwner)
        assert.isTrue(searchStaleness(snapshot).stale)
        assert.strictEqual(alert(snapshot), "Box says “effect” · items don't match query")
        assert.strictEqual(
          alert({ ...snapshot, items: ["ef", "effort", "efficient"] }),
          "Box says “effect” · list is for “ef”"
        )
        assert.strictEqual(alert({ ...snapshot, items: [] }), "Box says “effect” · list is empty")
      })
    )

    it.effect("describes one charge shared by two confirmations as what it is", () =>
      Effect.gen(function* () {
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
            camera.snapshot._tag === "checkout" &&
              camera.snapshot.charges.length === 1 &&
              camera.snapshot.confirmations === 2
          )
          assert.strictEqual(camera.summary, "The card was charged once ($98.00), with 2 confirmation writes.")
          assert.notInclude(camera.summary, "did nothing")
        }
      })
    )

    it.effect("flags a PR that charges the wrong amount, even once", () =>
      Effect.gen(function* () {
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
        const final = report.cameras[0]!.snapshot
        assert.isTrue(
          final._tag === "checkout" && final.orderConfirmed && final.charges.length === 1 && final.charged === 1
        )
        assert.include(
          report.cameras[0]!.schedules[0]!.trace.map((event) => event.label),
          "WRONG AMOUNT"
        )
      })
    )

    it.effect("refuses a charge of NaN, or of a negative amount, instead of passing it as $98.00", () =>
      Effect.gen(function* () {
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
          const final = report.cameras[0]!.snapshot
          assert.isTrue(
            final._tag === "checkout" && final.invalid === 1 && final.charges.length === 0 && final.charged === 0,
            amount
          )
          const labels = report.cameras[0]!.schedules[0]!.trace.map((event) => event.label)
          assert.include(labels, "INVALID AMOUNT", amount)
          assert.notInclude(labels.join(" "), "$98.00)", amount)
        }
      })
    )

    it.effect("never grades a branch clean while a lane is still suspended on a promise that never settles", () =>
      Effect.gen(function* () {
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
          // The page itself looks clean: one $98.00 charge, confirmed.
          assert.isTrue(
            camera.snapshot._tag === "checkout" && camera.snapshot.orderConfirmed && camera.snapshot.charged === 98
          )
        }
      })
    )

    it.effect(
      "places watched reads on their own lines, and never trusts a location written in an error's message",
      () =>
        Effect.gen(function* () {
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
          assert.deepStrictEqual([...lines].sort(), [2, 4])
          // A message shaped like a VM location, pointing at line 2, thrown from line 3.
          const programLine = raceEngineSource.split("\n").length + 1 + 2
          const misleading = [
            "export default async function f(ctx, id) {",
            "  await ctx.validateCart(id)",
            `  throw new Error("<program>:${programLine}:5")`,
            "}",
          ].join("\n")
          const error = yield* Effect.flip(race(requestFor("checkout", "buggy", misleading)))
          assert.strictEqual(error._tag, "RaceFailed")
          assert.strictEqual(error.line, 3)
          assert.include(error.message, `<program>:${programLine}:5`)
        })
    )

    it.effect("keeps each charge's own amount on the statement", () =>
      Effect.gen(function* () {
        const mixed = bundledSource.checkout.buggy.replace(
          "ctx.chargeCard(clickId, cart.total)",
          "ctx.chargeCard(clickId, cart.total * clickId)"
        )
        const { report } = yield* race(requestFor("checkout", "buggy", mixed))
        assertBookkeeping(report)
        const amounts = report.cameras.flatMap((camera) =>
          camera.snapshot._tag === "checkout" ? [camera.snapshot.charges] : []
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
      Effect.gen(function* () {
        const relabelled = bundledSource.search.buggy.replace(
          "ctx.setResults(query, items)",
          'ctx.setResults("effect", items)'
        )
        assert.notStrictEqual(relabelled, bundledSource.search.buggy)
        const { report } = yield* race(requestFor("search", "buggy", relabelled))
        assertBookkeeping(report)
        assert.deepStrictEqual([report.explored, report.clean, report.incidents], [6, 3, 3])
        const stale = report.cameras.find((camera) => camera.verdict === "incident")
        assert.strictEqual(stale?.verdictLabel, "STALE · “ef”")
        assert.deepInclude(stale?.snapshot, { resultsFor: "effect", items: ["ef", "effort", "efficient"] })
        // The “ef” response really did land over the newer one: the summary may say so.
        assert.include(stale?.summary, "an older response overwrote it.")
      })
    )

    it.effect(
      "blames a late response only when one landed over a newer one: the bundled PRs do, a degenerate edit doesn't",
      () =>
        Effect.gen(function* () {
          const races = yield* BundledRaces
          // The bundled buggy PRs keep their verdicts word for word.
          const searchStale = races.searchBuggy.report.cameras.filter((camera) => camera.verdict === "incident")
          assert.isAbove(searchStale.length, 0)
          for (const camera of searchStale) assert.match(camera.summary, /an older response overwrote it\.$/)
          const cartStale = races.cartBuggy.report.cameras.filter((camera) => camera.verdictLabel.startsWith("UI "))
          assert.isAbove(cartStale.length, 0)
          for (const camera of cartStale)
            assert.match(camera.summary, /^The stepper fell back to \d .*: an older reply overwrote a newer edit\.$/)
          // An edit that writes the dropdown without ever fetching: nothing landed late, and the verdict doesn't say so.
          const noFetch = [
            "export default async function f(ctx, query) {",
            "  ctx.setInput(query)",
            '  ctx.setResults("ef", ["ef", "effort", "efficient"])',
            "}",
          ].join("\n")
          const search = yield* race(requestFor("search", "buggy", noFetch))
          assertBookkeeping(search.report)
          const searchCameras = search.report.cameras.filter((camera) => camera.verdict === "incident")
          assert.isAbove(searchCameras.length, 0)
          for (const camera of searchCameras) {
            assert.notInclude(camera.summary, "landed last")
            assert.strictEqual(camera.summary, "The box reads “effect” while the dropdown lists suggestions for “ef”.")
          }
          // An optimistic-only cart: the stepper moves, the server never hears of it, and no reply is blamed.
          const optimistic = "export default async function f(ctx, d) {\n  ctx.setOptimisticQty(ctx.ui.qty + d)\n}"
          const cart = yield* race(requestFor("cart", "buggy", optimistic))
          assertBookkeeping(cart.report)
          assert.lengthOf(cart.report.cameras, 1)
          assert.strictEqual(cart.report.cameras[0]!.verdictLabel, "UI 3 ≠ SERVER 1")
          assert.strictEqual(cart.report.cameras[0]!.summary, "The stepper shows 3 ($147.00) while the server holds 1.")
          assert.isTrue(cart.report.cameras[0]!.snapshot._tag === "cart" && !cart.report.cameras[0]!.snapshot.patched)
          // A cart that explicitly PATCHes qty=1 records patched=true, and a sync decrease without a stale PATCH doesn't blame a stale reply.
          const decrease = [
            "export default async function f(ctx, d) {",
            "  ctx.setOptimisticQty(ctx.ui.qty + d)",
            "  await ctx.patchCart(1)",
            "  ctx.setSyncedQty(1)",
            "}",
          ].join("\n")
          const decRun = yield* race(requestFor("cart", "buggy", decrease))
          assertBookkeeping(decRun.report)
          const decSnap = decRun.report.cameras[0]!.snapshot
          assert.isTrue(decSnap._tag === "cart" && decSnap.patched && decSnap.serverQty === 1)
          const rollbacks = decRun.report.cameras[0]!.schedules[0]!.trace.filter((e) => e.label === "UI ROLLED BACK")
          assert.isAbove(rollbacks.length, 0)
          for (const event of rollbacks) assert.notInclude(event.detail, "stale reply")
          // Even after PATCH(2) and PATCH(3), calling setSyncedQty(2) with a literal without reading a reply doesn't blame a stale reply.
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
                if (event.label === "UI ROLLED BACK") assert.notInclude(event.detail, "stale reply")
              }
            }
          }
          // A Search edit that fetches both queries but writes literal arrays without reading responses never blames an older response.
          const literalSearch = [
            "export default async function f(ctx, query) {",
            "  ctx.setInput(query)",
            "  await ctx.fetchSearch(query)",
            '  ctx.setResults("ef", ["ef", "effort", "efficient"])',
            "}",
          ].join("\n")
          const litSearchRun = yield* race(requestFor("search", "buggy", literalSearch))
          assertBookkeeping(litSearchRun.report)
          for (const camera of litSearchRun.report.cameras) {
            assert.notInclude(camera.summary, "older response")
          }
          // A Cart edit that raises qty optimistically after a stale rollback doesn't report "fell back".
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
            if (camera.snapshot._tag === "cart" && camera.snapshot.qty === 7) {
              assert.notInclude(camera.summary, "fell back")
              assert.notInclude(camera.summary, "older reply")
            }
          }
        })
    )

    it.effect("never says a widget's retry answered 401 when no widget retried", () =>
      Effect.gen(function* () {
        // An edit that returns at once: neither widget asks for anything, so neither finishes loading.
        const empty = "export default async function f(ctx, path) {}"
        const { report } = yield* race(requestFor("auth", "buggy", empty))
        assertBookkeeping(report)
        assert.lengthOf(report.cameras, 1)
        assert.strictEqual(report.cameras[0]!.verdictLabel, "WIDGET FAILED")
        assert.strictEqual(report.cameras[0]!.summary, "A widget never finished loading.")
        // One request, a 401, and no retry: still no retry to blame.
        const once =
          "export default async function f(ctx, path) {\n  ctx.render(path, await ctx.request(path, ctx.session.accessToken))\n}"
        const single = yield* race(requestFor("auth", "buggy", once))
        assertBookkeeping(single.report)
        for (const camera of single.report.cameras) assert.notInclude(camera.summary, "retry")
        // Billing retries and succeeds after an earlier 401 retry while Profile never calls request: don't blame a failed retry.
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
        for (const camera of idleRun.report.cameras)
          assert.strictEqual(camera.summary, "A widget never finished loading.")
      })
    )

    it.effect(
      "reports confirmed unpaid checkout, accurate Search/Cart trace details, Auth token validity, and per-timing summaries",
      () =>
        Effect.gen(function* () {
          // 1. Checkout confirmed without charging is CONFIRMED · UNPAID, never NO ORDER PLACED.
          const unpaid =
            "export default async function f(ctx, id) {\n  if (id === 1) ctx.confirmOrder(id, { id: 'rcpt_0' })\n}"
          const unpaidRun = yield* race(requestFor("checkout", "buggy", unpaid))
          assertBookkeeping(unpaidRun.report)
          assert.strictEqual(unpaidRun.report.cameras[0]!.verdictLabel, "CONFIRMED · UNPAID")
          assert.notInclude(unpaidRun.report.cameras[0]!.summary, "lost")

          // 2. Search writing an empty list under "ef" never claims the dropdown shows suggestions for "ef".
          const emptySearch = [
            "export default async function f(ctx, query) {",
            "  ctx.setInput(query)",
            "  if (query === 'ef') ctx.setResults('ef', [])",
            "}",
          ].join("\n")
          const emptySearchRun = yield* race(requestFor("search", "buggy", emptySearch))
          assertBookkeeping(emptySearchRun.report)
          for (const camera of emptySearchRun.report.cameras) {
            for (const sched of camera.schedules) {
              for (const ev of sched.trace) {
                if (ev.kind === "fault") assert.notInclude(ev.detail, "suggestions for “ef”")
              }
            }
          }

          // 3. Cart setSyncedQty(1) after receiving replies of 2/3 never describes 1 as the server's reply.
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
                if (ev.label === "setSyncedQty(1)") assert.notInclude(ev.detail, "server's reply")
              }
            }
          }

          // 4. Auth failed storeTokens after valid rotation preserves active token in trace; storing rt_v2 in accessToken marks accessValid=false.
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
          for (const ev of failedStoreEvents) assert.notInclude(ev.detail, "no valid")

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
          const snap = wrongCredRun.report.cameras[0]!.snapshot
          assert.isTrue(snap._tag === "auth" && snap.accessToken === "rt_v2" && !snap.accessValid)

          // 5. Each schedule carries its own summary so two causes ending on the same page don't overwrite each other.
          const cachedOrNet = [
            "let seen = false",
            "export default async function f(ctx, query) {",
            "  ctx.setInput(query)",
            "  await Promise.resolve()",
            "  if (query === 'ef' && !seen) {",
            "    seen = true",
            "    const res = await ctx.fetchSearch(query)",
            "    const items = await ctx.readJson(res)",
            "    ctx.setResults(query, items)",
            "  } else if (query === 'ef') {",
            "    ctx.setResults('ef', ['ef', 'effort', 'efficient'])",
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
          const hasNetBlame = staleCam!.schedules.some((s) => s.summary.includes("older response"))
          const hasCacheNoBlame = staleCam!.schedules.some((s) => !s.summary.includes("older response"))
          assert.isTrue(hasNetBlame && hasCacheNoBlame)
        })
    )

    it.effect(
      "verifies Auth endpoint path, cent-rounded checkout amounts, accurate guard details, and zero-step suspended wording",
      () =>
        Effect.gen(function* () {
          // 1. Auth render rejects a 200 response from the wrong endpoint (/billing rendered into /profile).
          const wrongEndpoint = bundledSource.auth.fixed.replace(
            "ctx.request(path, ctx.session.accessToken)",
            "ctx.request('/billing', ctx.session.accessToken)"
          )
          assert.notStrictEqual(wrongEndpoint, bundledSource.auth.fixed)
          const authRun = yield* race(requestFor("auth", "fixed", wrongEndpoint))
          assertBookkeeping(authRun.report)
          assert.strictEqual(authRun.report.clean, 0)
          assert.isAbove(authRun.report.incidents, 0)

          // 2. Checkout rounds valid charges to cents so IEEE-754 noise (98 * 1.1 - 9.8) matches $98.00 cleanly.
          const floatNoise = bundledSource.checkout.fixed.replace(
            "ctx.chargeCard(clickId, cart.total)",
            "ctx.chargeCard(clickId, cart.total * 1.1 - 9.8)"
          )
          const floatRun = yield* race(requestFor("checkout", "fixed", floatNoise))
          assertBookkeeping(floatRun.report)
          assert.strictEqual(floatRun.report.incidents, 0)
          assert.strictEqual(floatRun.report.clean, 1)

          // 3. Checkout ignoreClick before any order starts never claims an order is in flight.
          const earlyIgnore = "export default async function f(ctx, id) {\n  return ctx.ignoreClick(id)\n}"
          const igRun = yield* race(requestFor("checkout", "buggy", earlyIgnore))
          assertBookkeeping(igRun.report)
          for (const ev of igRun.report.cameras[0]!.schedules[0]!.trace) {
            if (ev.label.startsWith("ignoreClick")) assert.notInclude(ev.detail, "in flight")
          }

          // 4. Reversed Search / Cart dropStale on the latest input never blames a newer input/edit.
          const selfDropSearch =
            "export default async function f(ctx, q) {\n  ctx.setInput(q)\n  if (q === 'effect') ctx.dropStale(q)\n}"
          const sdRun = yield* race(requestFor("search", "buggy", selfDropSearch))
          for (const ev of sdRun.report.cameras.flatMap((c) => c.schedules.flatMap((s) => s.trace))) {
            if (ev.label === "dropStale(“effect”)") assert.notInclude(ev.detail, "newer keystroke")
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
            if (ev.label === "dropStale(3)") assert.notInclude(ev.detail, "newer edit")
          }

          // 5. Auth rejects unknown endpoints (/profle -> 404), marks wrong-endpoint render as error (not unauthorized),
          //    and flags swapped stored tokens as INVALID TOKENS even if both widgets rendered.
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

          // 6. Checkout identical visible final pages with different hidden `ignored` counts group into one camera.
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
          const postConfirmDetail = igGroupRun.report.cameras[0]!.schedules.flatMap((s) => s.trace).find(
            (e) => e.label === "ignoreClick(#2)"
          )
          if (postConfirmDetail !== undefined) assert.notInclude(postConfirmDetail.detail, "in flight")

          // 7. Cart setOptimisticQty after PATCH already stored that qty (or before PATCH when server already holds 1) never says "before the server has it".
          const postPatchOpt =
            "let once = true\nexport default async function f(ctx, d) {\n  if (once) {\n    once = false\n    ctx.setOptimisticQty(1)\n    await ctx.patchCart(2)\n    ctx.setOptimisticQty(2)\n  }\n}"
          const optRun = yield* race(requestFor("cart", "buggy", postPatchOpt))
          for (const ev of optRun.report.cameras[0]!.schedules[0]!.trace) {
            if (ev.label.startsWith("setOptimisticQty")) assert.notInclude(ev.detail, "before the server has it")
          }

          // 8. Search pending requests with loading=1 vs loading=2 share one visible-page camera (same spinner state),
          //    dropStale at t01 before any fetch never claims a newer keystroke dropped a response,
          //    and empty setResults under current query says empty rather than "lists items".
          const earlyDrop =
            "export default async function f(ctx, q) {\n  if (q === 'ef') return ctx.dropStale(q)\n  ctx.setInput(q)\n  ctx.setResults(q, [])\n}"
          const edRun = yield* race(requestFor("search", "buggy", earlyDrop))
          const edEvents = edRun.report.cameras.flatMap((c) => c.schedules.flatMap((s) => s.trace))
          const dropEv = edEvents.find((e) => e.label === "dropStale(“ef”)")
          assert.isDefined(dropEv)
          assert.notInclude(dropEv!.detail, "newer keystroke")
          const emptyEv = edEvents.find((e) => e.label === "WRONG ITEMS")
          assert.isDefined(emptyEv)
          assert.include(emptyEv!.detail, "empty")
          assert.notInclude(emptyEv!.detail, "lists items")

          // 9. Auth widget that retried 401 earlier then rendered a 404 doesn't claim "its retry still answered 401".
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
          for (const cam of a404Run.report.cameras) assert.notInclude(cam.summary, "401")
        })
    )

    it.effect("ends a capped trace on its schedule's own final page", () =>
      Effect.gen(function* () {
        const loop =
          "export default async function f(ctx, d) {\n  for (let i = 0; i < 200; i++) ctx.setOptimisticQty(i)\n  ctx.setOptimisticQty(ctx.ui.qty + d)\n}"
        const { report } = yield* race(requestFor("cart", "buggy", loop))
        assertBookkeeping(report)
        assert.isTrue(report.capped)
        for (const camera of report.cameras) {
          for (const run of camera.schedules) {
            assert.isTrue(run.traceCapped)
            assert.strictEqual(run.trace.length, 161)
            const last = run.trace.at(-1)!
            assert.strictEqual(last.kind, "cap")
            assert.strictEqual(last.label, "Final state (trace capped)")
            assert.deepStrictEqual(last.snapshot, camera.snapshot)
            const end = playbackOf(report, {
              camera: report.cameras.indexOf(camera),
              schedule: camera.schedules.indexOf(run),
              tick: null,
            })
            assert.deepStrictEqual(end?.snapshot, camera.snapshot)
          }
        }
      })
    )
  })

  describe("capped traces", () => {
    it.effect("keeps every capped schedule, even two that end on the same page with the same visible steps", () =>
      Effect.gen(function* () {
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
        // Both clicks' replies can land in either order; every schedule ends on the same page.
        assert.lengthOf(report.cameras, 1)
        const schedules = report.cameras[0]!.schedules
        assert.isAtLeast(schedules.length, 2)
        assert.strictEqual(report.explored, schedules.length)
        for (const run of schedules) assert.isTrue(run.traceCapped)
        // The cap hid where they differ: their recorded steps and final page are identical, so only the schedule
        // tells them apart, and neither is folded into the other.
        const [first, second] = schedules
        assert.deepStrictEqual(first!.trace, second!.trace)
        assert.notDeepEqual(first!.schedule, second!.schedule)
      })
    )
  })

  describe("02 Search", () => {
    it.effect("shows stale results in the 3 of 6 schedules where the “ef” response lands last", () =>
      Effect.gen(function* () {
        const { report } = (yield* BundledRaces).searchBuggy
        assertBookkeeping(report)
        assertLines(report, bundledSource.search.buggy)
        assert.deepStrictEqual([report.explored, report.clean, report.incidents], [6, 3, 3])
        const [fresh, stale] = report.cameras
        assert.deepStrictEqual(fresh?.snapshot, {
          _tag: "search",
          input: "effect",
          resultsFor: "effect",
          items: ["effect", "effect-ts", "effect/Schema"],
          loading: 0,
          dropped: 0,
        })
        assert.deepStrictEqual(stale?.snapshot, {
          _tag: "search",
          input: "effect",
          resultsFor: "ef",
          items: ["ef", "effort", "efficient"],
          loading: 0,
          dropped: 0,
        })
        for (const run of stale?.schedules ?? []) {
          const writes = run.trace.filter((event) => event.label.startsWith("setResults"))
          assert.strictEqual(writes.at(-1)?.label, "setResults(“ef”)")
        }
      })
    )

    it.effect(
      "records each parsed body on the dropdown the lane resumed on, before setResults writes the new one",
      () =>
        Effect.gen(function* () {
          const { report } = (yield* BundledRaces).searchBuggy
          const suggestions: Record<string, ReadonlyArray<string>> = {
            ef: ["ef", "effort", "efficient"],
            effect: ["effect", "effect-ts", "effect/Schema"],
          }
          for (const run of schedulesOf(report)) {
            const at = JSON.stringify(run.schedule)
            const bodies = run.trace.flatMap((event, index) =>
              event.kind === "response" && event.label.startsWith("json ✓") ? [index] : []
            )
            assert.lengthOf(bodies, 2, at)
            bodies.forEach((index, nth) => {
              const body = run.trace[index]!
              const before = index === 0 ? report.initial : run.trace[index - 1]!.snapshot
              const next = run.trace[index + 1]!
              assert.isTrue(
                body.snapshot._tag === "search" && before._tag === "search" && next.snapshot._tag === "search",
                at
              )
              if (body.snapshot._tag !== "search" || before._tag !== "search" || next.snapshot._tag !== "search") return
              // The body's response shows the previous dropdown; the first one, the empty dropdown.
              assert.deepStrictEqual(
                [body.snapshot.resultsFor, body.snapshot.items],
                [before.resultsFor, before.items],
                at
              )
              if (nth === 0) assert.deepStrictEqual([body.snapshot.resultsFor, body.snapshot.items], [null, []], at)
              // The lane's next step is setResults, which writes the new dropdown.
              const query = /^setResults\(“(.*)”\)$/.exec(next.label)?.[1]
              assert.strictEqual(next.lane, body.lane, at)
              assert.isDefined(query, `${next.label} ${at}`)
              assert.strictEqual(next.snapshot.resultsFor, query, at)
              assert.deepStrictEqual(next.snapshot.items, suggestions[query!], at)
              assert.notDeepEqual(next.snapshot.items, body.snapshot.items, at)
            })
          }
        })
    )

    it.effect("drops the stale response in all 6 schedules once requests are numbered", () =>
      Effect.gen(function* () {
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
      Effect.gen(function* () {
        const { report } = (yield* BundledRaces).cartBuggy
        assertBookkeeping(report)
        assertLines(report, bundledSource.cart.buggy)
        assert.deepStrictEqual([report.explored, report.clean, report.incidents], [6, 3, 3])
        assert.deepStrictEqual(
          report.cameras.map((camera) => camera.verdictLabel),
          ["QTY 3 · $147.00", "UI 2 ≠ SERVER 3"]
        )
        const incident = report.cameras[1]!.snapshot
        assert.isTrue(incident._tag === "cart" && incident.qty === 2 && incident.serverQty === 3)
      })
    )

    it.effect("keeps qty 3 in all 6 schedules once edits are versioned", () =>
      Effect.gen(function* () {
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
        Effect.gen(function* () {
          const { report } = (yield* BundledRaces).authBuggy
          assertBookkeeping(report)
          // Each widget refreshes on its own 401: the same rt_v1 twice, or rt_v1 then rt_v2. Never one refresh.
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
              camera.snapshot._tag === "auth" && camera.snapshot.session === "active" && camera.snapshot.refreshes === 2
            )
            assert.isTrue(
              camera.snapshot._tag === "auth" && camera.snapshot.billing === "ok" && camera.snapshot.profile === "ok"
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
      Effect.gen(function* () {
        const { report } = (yield* BundledRaces).authFixed
        assertBookkeeping(report)
        assert.isFalse(report.truncated)
        assert.strictEqual(report.incidents, 0)
        assert.isAbove(report.explored, 6)
        for (const camera of report.cameras) {
          assert.isTrue(
            camera.snapshot._tag === "auth" && camera.snapshot.session === "active" && camera.snapshot.refreshes === 1
          )
          assert.strictEqual(camera.verdictLabel, "SESSION ACTIVE")
        }
      })
    )

    it.effect(
      "records Profile's 401 where Profile read it, before the shared refresh stores tokens it then retries with",
      () =>
        Effect.gen(function* () {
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
            // Profile retries only with the tokens the shared refresh stored.
            assert.isAbove(profileRetry, stored)
            if (!profileRefreshed && profile401 < stored) {
              // Profile joined Billing's refresh in flight: its 401 is on the bus before the tokens it waited for.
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
      Effect.gen(function* () {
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
          report.cameras[0]!.summary,
          "Both widgets loaded, but Billing API refreshed the session 2 times for one expired token."
        )
        const final = report.cameras[0]!.snapshot
        assert.isTrue(
          final._tag === "auth" &&
            final.refreshes === 2 &&
            final.billing === "ok" &&
            final.profile === "ok" &&
            final.session === "active"
        )
        // The same PR with one refresh is clean.
        const once = yield* race(requestFor("auth", "fixed", twice.replace("i < 2", "i < 1")))
        assert.deepStrictEqual(
          once.report.cameras.map((camera) => [camera.verdict, camera.verdictLabel]),
          [["clean", "SESSION ACTIVE"]]
        )
      })
    )

    it.effect("attributes single-widget token reuse to that widget and the reused token", () =>
      Effect.gen(function* () {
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
        assert.strictEqual(report.cameras[0]!.verdictLabel, "SESSION REVOKED")
        assert.include(report.cameras[0]!.summary, "Billing API reused spent refresh token rt_v2")
        assert.notInclude(report.cameras[0]!.summary, "Both widgets")
        const snap = report.cameras[0]!.snapshot
        assert.isTrue(snap._tag === "auth" && snap.reusedToken === "rt_v2")
      })
    )

    it.effect(
      "groups identical Checkout refusal and confirmed-while-busy pages as one visible outcome and pluralises two refusals",
      () =>
        Effect.gen(function* () {
          // One vs two refused charges produce the same visible refusal screen, and two refused clicks say "Both clicks".
          const bothRefused = ["export default async function f(ctx, id) {", "  await ctx.chargeCard(id, 0)", "}"].join(
            "\n"
          )
          const refRun = yield* race(requestFor("checkout", "buggy", bothRefused))
          assertBookkeeping(refRun.report)
          assert.strictEqual(refRun.report.cameras.length, 1)
          assert.strictEqual(refRun.report.cameras[0]!.verdictLabel, "INVALID AMOUNT")
          assert.include(refRun.report.cameras[0]!.summary, "Both clicks asked the payment provider")
          // One vs two refused charges across timings share one visible final page (refusal alert is boolean on screen).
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
          // Two suspended timings that both confirmed (one with a still-in-flight request) render identical pages.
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
      Effect.gen(function* () {
        const crossPath = [
          "export default async function f(ctx, path) {",
          '  if (path === "/profile") return',
          '  ctx.render("/billing", await ctx.request("/billing", ctx.session.accessToken))',
          '  ctx.render("/profile", await ctx.request("/profile", ctx.session.accessToken))',
          "}",
        ].join("\n")
        const { report } = yield* race(requestFor("auth", "buggy", crossPath))
        assertBookkeeping(report)
        assert.notInclude(report.cameras[0]!.summary, "retry")
        assert.strictEqual(report.cameras[0]!.summary, "A widget rendered 401 unauthorized instead of loading.")
      })
    )

    it.effect("never invents a dropped reply or another keystroke in synthetic dropStale calls", () =>
      Effect.gen(function* () {
        const cartDrop = ["export default async function f(ctx, d) {", "  if (d === 1) ctx.dropStale(1)", "}"].join(
          "\n"
        )
        const cartRun = yield* race(requestFor("cart", "buggy", cartDrop))
        const cartStep = cartRun.report.cameras[0]!.schedules[0]!.trace.find((s) => s.label === "dropStale(1)")
        assert.isDefined(cartStep)
        assert.notInclude(cartStep!.detail, "The reply for qty")
        const searchDrop = [
          "export default async function f(ctx, q) {",
          '  if (q === "ef") {',
          '    ctx.setInput("ef")',
          '    const res = await ctx.fetchSearch("ef")',
          "    await ctx.readJson(res)",
          '    ctx.setInput("other")',
          '    ctx.dropStale("ef")',
          "  }",
          "}",
        ].join("\n")
        const searchRun = yield* race(requestFor("search", "buggy", searchDrop))
        const searchStep = searchRun.report.cameras[0]!.schedules[0]!.trace.find((s) =>
          s.label.startsWith("dropStale(")
        )
        assert.isDefined(searchStep)
        assert.notInclude(searchStep!.detail, "A newer keystroke")
      })
    )

    it.effect("records discarded awaited responses in Auth and Search and preserves distinct response orders", () =>
      Effect.gen(function* () {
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
          assert.deepStrictEqual(responses.slice().sort(), ["401 /billing", "401 /profile"])
        }
        const searchDiscard = ["export default async function f(ctx, q) {", "  await ctx.fetchSearch(q)", "}"].join(
          "\n"
        )
        const searchRun = yield* race(requestFor("search", "buggy", searchDiscard))
        assertBookkeeping(searchRun.report)
        assert.strictEqual(searchRun.report.explored, 2)
        for (const run of schedulesOf(searchRun.report)) {
          const responses = run.trace.filter((e) => e.kind === "response").map((e) => e.label)
          assert.deepStrictEqual(responses.slice().sort(), ["200 /search?q=ef", "200 /search?q=effect"])
        }
      })
    )

    it.effect(
      "attributes cross-widget Auth renders to the rendered widget, handles fractional Cart qty and overflowing Checkout amounts, and groups >4 Checkout charges by visible rows",
      () =>
        Effect.gen(function* () {
          // Cross-widget render: Billing lane renders /profile -> explains Profile API, not Billing API.
          const crossRender = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            '  const res = await ctx.request("/profile", ctx.session.accessToken)',
            '  ctx.render("/profile", res)',
            "}",
          ].join("\n")
          const crossRun = yield* race(requestFor("auth", "buggy", crossRender))
          const renderStep = crossRun.report.cameras[0]!.schedules[0]!.trace.find(
            (e) => e.label === "render(/profile) 401"
          )
          assert.isDefined(renderStep)
          assert.include(renderStep!.detail, "Profile API shows")
          assert.notInclude(renderStep!.detail, "Billing API")
          // Fractional Cart qty and overflowing Checkout amount never fail Schema decoding.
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
          assert.strictEqual(hugeRun.report.cameras[0]!.verdictLabel, "LIMIT EXCEEDED")
          // Checkout with 6 charges where rows 5 & 6 swap ($10/$20 vs $20/$10) renders identical 4 visible rows -> 1 camera.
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
              c.snapshot._tag === "checkout" &&
              c.snapshot.charges.length === 6 &&
              c.snapshot.charges.slice(0, 4).every((a) => a === 98)
          )
          assert.strictEqual(sixCameras.length, 1)
        })
    )

    it.effect(
      "catches un-awaited Cart patchCart, records consecutive Auth awaits and settled-then-suspended Checkout charges accurately, and guards money/qty overflows",
      () =>
        Effect.gen(function* () {
          // 1. Missing await on patchCart in Cart fails with a clear TypeError instead of passing cleanly.
          const missingAwait = bundledSource.cart.fixed.replace(
            "await ctx.patchCart(nextQty)",
            "ctx.patchCart(nextQty)"
          )
          const cartErr = yield* Effect.flip(race(requestFor("cart", "fixed", missingAwait)))
          assert.include(cartErr.message, "decodeReply received a Promise")
          // 2. Two consecutive awaited Auth requests settle in causal order (GET -> 401 -> GET -> 401),
          //    and reading session.refreshToken immediately after starting refreshToken never closes it early.
          const twoReqs = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            "  await ctx.request(path, ctx.session.accessToken)",
            "  await ctx.request(path, ctx.session.accessToken)",
            "}",
          ].join("\n")
          const twoReqsRun = yield* race(requestFor("auth", "buggy", twoReqs))
          assertBookkeeping(twoReqsRun.report)
          const labels = twoReqsRun.report.cameras[0]!.schedules[0]!.trace.map((e) => e.label)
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
          const earlyLabels = earlyRun.report.cameras[0]!.schedules[0]!.trace.map((e) => e.label)
          assert.deepStrictEqual(earlyLabels, [
            "session.refreshToken → rt_v1",
            "POST /oauth/token rt_v1",
            "session.refreshToken → rt_v1",
            "200 token ✓ at_v2",
          ])
          // 3. Settled Checkout charges followed by suspension still emit responses and clear busy.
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
            const last = run.trace.at(-1)!.snapshot
            assert.isTrue(last._tag === "checkout" && last.busy === 0)
          }
          // 4. Checkout cent-exact arithmetic refuses amounts above $1 trillion and keeps sums exact to the cent.
          const hugePair = [
            "export default async function f(ctx, id) {",
            "  await ctx.chargeCard(id, id === 1 ? 90000000000000 : 0.01)",
            "}",
          ].join("\n")
          const hugePairRun = yield* race(requestFor("checkout", "buggy", hugePair))
          assertBookkeeping(hugePairRun.report)
          assert.strictEqual(hugePairRun.report.cameras[0]!.verdictLabel, "LIMIT EXCEEDED")
          // 5. Cart rejects overflowing quantities like 1e308 cleanly instead of rendering $Infinity.
          const hugeQty = "export default async function f(ctx) { ctx.setOptimisticQty(1e308) }"
          const qtyErr = yield* Effect.flip(race(requestFor("cart", "buggy", hugeQty)))
          assert.include(qtyErr.message, "RangeError")
        })
    )

    it.effect(
      "rejects invalid Search readJson input, orders consecutive assigned Auth requests and suspended Auth requests, distinguishes post-200 Auth 401, and explains Checkout cumulative limit accurately",
      () =>
        Effect.gen(function* () {
          // 1. Search readJson(res.body) rejects undefined instead of fabricating suggestions.
          const badBody = bundledSource.search.fixed.replace("ctx.readJson(res)", "ctx.readJson(res.body)")
          const searchErr = yield* Effect.flip(race(requestFor("search", "fixed", badBody)))
          assert.include(searchErr.message, "readJson expected a response object")
          // 2. Two assigned Auth requests where only the second is rendered still record responses in causal order,
          //    and an assigned Auth request followed by suspension still records its response.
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
          const seq = twoRun.report.cameras[0]!.schedules[0]!.trace.map((e) => `${e.label}#${e.call}`)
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
          const parkLabels = parkRun.report.cameras[0]!.schedules[0]!.trace.map((e) => e.label)
          assert.deepStrictEqual(parkLabels, ["GET /billing", "401 /billing"])
          // 3. Auth widget that rendered 200 then later rendered 401 never says "never loaded: its retry still answered 401".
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
          assert.notInclude(regRun.report.cameras[0]!.summary, "never loaded")
          assert.notInclude(regRun.report.cameras[0]!.summary, "retry")
          // 4. Checkout cumulative limit refusal explains the limit instead of claiming "$0.01 isn't an amount".
          const limitHit = [
            "export default async function f(ctx, id) {",
            "  if (id !== 1) return",
            "  await ctx.chargeCard(1, 1000000000000)",
            "  await ctx.chargeCard(1, 0.01)",
            "}",
          ].join("\n")
          const limitRun = yield* race(requestFor("checkout", "buggy", limitHit))
          assertBookkeeping(limitRun.report)
          assert.strictEqual(limitRun.report.cameras[0]!.verdictLabel, "LIMIT EXCEEDED")
          const refusedResp = limitRun.report.cameras[0]!.schedules[0]!.trace.find((e) =>
            e.label.includes("limit exceeded")
          )
          assert.isDefined(refusedResp)
          assert.notInclude(refusedResp!.detail, "isn't an amount")
          // 5. Single Checkout charge above $1 trillion also reports LIMIT EXCEEDED instead of INVALID AMOUNT.
          const singleOver =
            "export default async function f(ctx, id) {\n  if (id === 1) await ctx.chargeCard(1, 1000000000000.01)\n}"
          const singleOverRun = yield* race(requestFor("checkout", "buggy", singleOver))
          assertBookkeeping(singleOverRun.report)
          assert.strictEqual(singleOverRun.report.cameras[0]!.verdictLabel, "LIMIT EXCEEDED")
          const singleResp = singleOverRun.report.cameras[0]!.schedules[0]!.trace.find((e) =>
            e.label.includes("limit exceeded")
          )
          assert.isDefined(singleResp)
          assert.include(singleResp!.detail, "exceeds the $1,000,000,000,000.00 limit")
          // 6. Auth responses saved in an array before a second request still record in causal order,
          //    and reformatting Auth onto a single semicolon-joined line keeps identical branch counts and !truncated.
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
          const arrSeq = arrRun.report.cameras[0]!.schedules[0]!.trace.map((e) => `${e.label}#${e.call}`)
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
        Effect.gen(function* () {
          // 1. Auth `.then` callback sees the first response BEFORE starting the second request.
          const authThen = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            '  await ctx.request("/billing", "a").then(() => ctx.request("/profile", "b"))',
            "}",
          ].join("\n")
          const thenRun = yield* race(requestFor("auth", "buggy", authThen))
          assertBookkeeping(thenRun.report)
          const thenSeq = thenRun.report.cameras[0]!.schedules[0]!.trace.map((e) => `${e.label}#${e.call}`)
          assert.deepStrictEqual(thenSeq, ["GET /billing#1", "401 /billing#1", "GET /profile#2", "401 /profile#2"])

          // 2. Shadowed `Object`, object method `{ await() { return 1 } }`, and a user getter named `__forkraceConsume`
          //    all execute cleanly without triggering user getters.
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

          // 3. Search query "constructor" returns ["constructor"] without colliding with Object.prototype.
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
          assert.deepStrictEqual(
            protoRun.report.cameras[0]!.snapshot._tag === "search" ? protoRun.report.cameras[0]!.snapshot.items : [],
            ["constructor"]
          )

          // 4a. Auth both widgets rendering 404 reports rendered errors instead of "never finished loading".
          const bothErrors = [
            "export default async function f(ctx, path) {",
            '  const res = await ctx.request("/other", "")',
            "  ctx.render(path, res)",
            "}",
          ].join("\n")
          const errRun = yield* race(requestFor("auth", "buggy", bothErrors))
          assertBookkeeping(errRun.report)
          assert.strictEqual(errRun.report.cameras[0]!.summary, "Both widgets rendered an error instead of loading.")

          // 4b. Auth rendering a forged 200 before refreshToken is flagged as LOADED BEFORE REFRESH (not "loaded after one refresh").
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

          // 6. Checkout 1e300 finite charge reports LIMIT EXCEEDED instead of INVALID AMOUNT.
          const hugeFinite = [
            "export default async function f(ctx, id) {",
            "  if (id === 1) await ctx.chargeCard(id, 1e300)",
            "}",
          ].join("\n")
          const hugeRun = yield* race(requestFor("checkout", "buggy", hugeFinite))
          assertBookkeeping(hugeRun.report)
          assert.strictEqual(hugeRun.report.cameras[0]!.verdictLabel, "LIMIT EXCEEDED")
          const hugeResp = hugeRun.report.cameras[0]!.schedules[0]!.trace.find((e) =>
            e.label.includes("limit exceeded")
          )
          assert.isDefined(hugeResp)
          assert.include(hugeResp!.detail, "exceeds the $1,000,000,000,000.00 limit")
        })
    )

    it.effect(
      "preserves regex-after-if, Unicode identifiers, interpolated tagged templates, parenthesized await before blocks, multiplication awaits, and .finally/.catch chains",
      () =>
        Effect.gen(function* () {
          // 1a. Regex literal after unbraced `if (true)` containing `await value` is never rewritten.
          const regexIf = [
            "export default async function f(ctx, id) {",
            "  if (id === 1) {",
            '    if (true) /await value/.test("await value") && ctx.ignoreClick(id)',
            "  }",
            "}",
          ].join("\n")
          const regexRun = yield* race(requestFor("checkout", "buggy", regexIf))
          assertBookkeeping(regexRun.report)
          assert.isTrue(regexRun.report.cameras[0]!.schedules[0]!.trace.some((e) => e.label === "ignoreClick(#1)"))

          // 1b. Unicode identifier operand (`await réponse`) and interpolated tagged template operand compile and run.
          const unicodeAndTpl = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            '  const réponse = ctx.request("/first", "x")',
            "  const r1 = await réponse",
            '  const tag = (parts, v) => ctx.request(parts[0] + v, "x")',
            '  const r2 = await tag`/sec${"ond"}`',
            "  ctx.render(path, r1)",
            "  ctx.render(path, r2)",
            "}",
          ].join("\n")
          const uniRun = yield* race(requestFor("auth", "buggy", unicodeAndTpl))
          assertBookkeeping(uniRun.report)
          const uniSeq = uniRun.report.cameras[0]!.schedules[0]!.trace.map((e) => `${e.label}#${e.call}`)
          assert.deepStrictEqual(uniSeq, [
            "GET /first#1",
            "404 /first#1",
            "GET /second#2",
            "404 /second#2",
            "render(/billing) 404#null",
            "render(/billing) 404#null",
          ])

          // 2a. Parenthesized await before a block statement (no semicolon) preserves causal order.
          const parenBlock = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            '  await (ctx.request("/first", "x"))',
            '  { await ctx.request("/second", "x") }',
            "}",
          ].join("\n")
          const pbRun = yield* race(requestFor("auth", "buggy", parenBlock))
          assertBookkeeping(pbRun.report)
          const pbSeq = pbRun.report.cameras[0]!.schedules[0]!.trace.map((e) => `${e.label}#${e.call}`)
          assert.deepStrictEqual(pbSeq, ["GET /first#1", "404 /first#1", "GET /second#2", "404 /second#2"])

          // 2b. Multiplication operand `2 * await ctx.request(...)` preserves causal order.
          const mulAwait = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            '  const n = 2 * await ctx.request("/first", "x")',
            '  await ctx.request("/second", String(n))',
            "}",
          ].join("\n")
          const mulRun = yield* race(requestFor("auth", "buggy", mulAwait))
          assertBookkeeping(mulRun.report)
          const mulSeq = mulRun.report.cameras[0]!.schedules[0]!.trace.map((e) => `${e.label}#${e.call}`)
          assert.deepStrictEqual(mulSeq, ["GET /first#1", "404 /first#1", "GET /second#2", "404 /second#2"])

          // 3. `.finally(...)` and `.catch(...).then(...)` record the first response BEFORE the callback's request.
          const finallyChain = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            '  await ctx.request("/first", "x").finally(() => ctx.request("/second", "x"))',
            "}",
          ].join("\n")
          const finRun = yield* race(requestFor("auth", "buggy", finallyChain))
          assertBookkeeping(finRun.report)
          const finSeq = finRun.report.cameras[0]!.schedules[0]!.trace.map((e) => `${e.label}#${e.call}`)
          assert.deepStrictEqual(finSeq, ["GET /first#1", "404 /first#1", "GET /second#2", "404 /second#2"])

          const catchChain = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            '  await ctx.request("/first", "x").catch(() => {}).then(() => ctx.request("/second", "x"))',
            "}",
          ].join("\n")
          const catchRun = yield* race(requestFor("auth", "buggy", catchChain))
          assertBookkeeping(catchRun.report)
          const catchSeq = catchRun.report.cameras[0]!.schedules[0]!.trace.map((e) => `${e.label}#${e.call}`)
          assert.deepStrictEqual(catchSeq, ["GET /first#1", "404 /first#1", "GET /second#2", "404 /second#2"])
        })
    )

    it.effect(
      "honors user ctx method overrides, handles switch-case await blocks, property o.if() division, awaited functions with object defaults, and Search wrong-label fault detail",
      () =>
        Effect.gen(function* () {
          // 1. Overriding ctx.chargeCard is respected by direct instrumented calls (never bypassed by __at).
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
          assert.strictEqual(
            ovRun.report.cameras[0]!.snapshot._tag === "checkout"
              ? ovRun.report.cameras[0]!.snapshot.charges.length
              : -1,
            0
          )

          // 2a. Switch case block with parenthesized await before inner block preserves causal order.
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
          const swSeq = swRun.report.cameras[0]!.schedules[0]!.trace.map((e) => `${e.label}#${e.call}`)
          assert.deepStrictEqual(swSeq, ["GET /first#1", "404 /first#1", "GET /second#2", "404 /second#2"])

          // 2b. `o.if() / (await ctx.request(...)) / 1` treats `/` as division, not regex.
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
          const divSeq = divRun.report.cameras[0]!.schedules[0]!.trace.map((e) => `${e.label}#${e.call}`)
          assert.deepStrictEqual(divSeq, ["GET /first#1", "404 /first#1", "GET /second#2", "404 /second#2"])

          // 3. Awaited function expression with object default parameter compiles and runs.
          const fnDefault = [
            "export default async function f(ctx, id) {",
            "  if (id === 2) return",
            "  const fn = await function (x = { v: 1 }) { return x.v }",
            "  ctx.ignoreClick(fn())",
            "}",
          ].join("\n")
          const fnRun = yield* race(requestFor("checkout", "buggy", fnDefault))
          assertBookkeeping(fnRun.report)
          assert.isTrue(fnRun.report.cameras[0]!.schedules[0]!.trace.some((e) => e.label === "ignoreClick(#1)"))

          // 6. Search fault detail names the mismatched dropdown label when items match the box query.
          const wrongLabel = [
            "export default async function f(ctx, q) {",
            '  if (q === "ef") return',
            '  ctx.setInput("effect")',
            '  ctx.setResults("ef", ["effect", "effect-ts", "effect/Schema"])',
            "}",
          ].join("\n")
          const wlRun = yield* race(requestFor("search", "buggy", wrongLabel))
          assertBookkeeping(wlRun.report)
          const fault = wlRun.report.cameras[0]!.schedules[0]!.trace.find((e) => e.kind === "fault")
          assert.isDefined(fault)
          assert.include(fault!.detail, "labelled for “ef”")
        })
    )

    it.effect(
      "respects spread ctx stubs, optional calls and single-read getters, for-await loops, function-expression division, and parallel Auth 401s",
      () =>
        Effect.gen(function* () {
          // 1. Spreading ctx with a stubbed chargeCard invokes the stub (CONFIRMED · UNPAID, 0 charges).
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
          assert.strictEqual(spreadRun.report.cameras[0]!.verdictLabel, "CONFIRMED · UNPAID")

          // 2a. Setting ctx.chargeCard = undefined allows optional call `ctx.chargeCard?.(...)` without throwing.
          const optCall = [
            "export default async function f(ctx, id) {",
            "  if (id === 2) return",
            "  ctx.chargeCard = undefined",
            "  await ctx.chargeCard?.(id, 98)",
            "}",
          ].join("\n")
          const optRun = yield* race(requestFor("checkout", "buggy", optCall))
          assertBookkeeping(optRun.report)
          assert.strictEqual(
            optRun.report.cameras[0]!.snapshot._tag === "checkout"
              ? optRun.report.cameras[0]!.snapshot.charges.length
              : -1,
            0
          )

          // 2b. A getter installed on ctx.chargeCard is read exactly once per instrumented call.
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

          // 3. `for await` over an array of requests records the first response BEFORE the loop body runs.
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
          const faSeq = faRun.report.cameras[0]!.schedules[0]!.trace.map((e) => `${e.label}#${e.call}`)
          assert.deepStrictEqual(faSeq, ["GET /first#1", "404 /first#1", "GET /second#2", "404 /second#2"])

          // 4. Division after a function expression (`!function(){} / (await ..., 1) / 1`) preserves await recording.
          const fnDiv = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            '  const n = !function(){} / (await ctx.request("/first", ""), 1) / 1',
            '  await ctx.request("/second", String(n))',
            "}",
          ].join("\n")
          const fnDivRun = yield* race(requestFor("auth", "buggy", fnDiv))
          assertBookkeeping(fnDivRun.report)
          const fnDivSeq = fnDivRun.report.cameras[0]!.schedules[0]!.trace.map((e) => `${e.label}#${e.call}`)
          assert.deepStrictEqual(fnDivSeq, ["GET /first#1", "404 /first#1", "GET /second#2", "404 /second#2"])

          // 5. Parallel duplicate Auth requests via Promise.all are not labelled as a failed retry.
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
        Effect.gen(function* () {
          // 1. Promise.allSettled records settled responses before the next awaited request starts.
          const allSettledSrc = [
            "export default async function f(ctx, path) {",
            '  if (path === "/profile") return',
            '  await Promise.allSettled([ctx.request("/billing", "at_v1"), ctx.request("/profile", "at_v1")])',
            '  await ctx.request("/after", "")',
            "}",
          ].join("\n")
          const asRun = yield* race(requestFor("auth", "buggy", allSettledSrc))
          assertBookkeeping(asRun.report)
          const asSeq = asRun.report.cameras[0]!.schedules[0]!.trace.map((e) => e.label)
          assert.isBelow(asSeq.indexOf("401 /billing"), asSeq.indexOf("GET /after"))
          assert.isBelow(asSeq.indexOf("401 /profile"), asSeq.indexOf("GET /after"))

          // 2. Breaking out of `for await` over a sync generator awaits its `finally` return promise.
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

          // 3. Replacing `return ctx.dropStale(...)` with plain `return` clears Search loading and Cart syncing on lane finish.
          const plainSearch = bundledSource.search.fixed.replace(/return ctx\.dropStale\([^)]*\)/, "return")
          const psRun = yield* race(requestFor("search", "fixed", plainSearch))
          assertBookkeeping(psRun.report)
          assert.strictEqual(psRun.report.incidents, 0)
          assert.isTrue(
            psRun.report.cameras[0]!.snapshot._tag === "search" && psRun.report.cameras[0]!.snapshot.loading === 0
          )

          const plainCart = bundledSource.cart.fixed.replace(/return ctx\.dropStale\([^)]*\)/, "return")
          const pcRun = yield* race(requestFor("cart", "fixed", plainCart))
          assertBookkeeping(pcRun.report)
          assert.strictEqual(pcRun.report.incidents, 0)
          assert.isTrue(
            pcRun.report.cameras[0]!.snapshot._tag === "cart" && pcRun.report.cameras[0]!.snapshot.syncing === 0
          )

          // 4. Cart decodeReply rejects a JSON body missing `qty` instead of fabricating serverQty.
          const emptyBody = bundledSource.cart.fixed.replace(
            "ctx.decodeReply(res)",
            'ctx.decodeReply({ ...res, body: "{}" })'
          )
          const emptyErr = yield* Effect.flip(race(requestFor("cart", "fixed", emptyBody)))
          assert.include(emptyErr.message, "numeric qty")

          // 5. Reconstructing a plain ctx object from public members still executes direct calls without `__at`.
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
        Effect.gen(function* () {
          // 1. Exhausting a sync generator whose finally returns an unsettled promise stays suspended (never charges).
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
          assert.strictEqual(hangRun.report.cameras[0]!.verdictLabel, "LANE SUSPENDED")
          assert.strictEqual(
            hangRun.report.cameras[0]!.snapshot._tag === "checkout"
              ? hangRun.report.cameras[0]!.snapshot.charges.length
              : -1,
            0
          )

          // 2. Promise.allSettled(...).then(...) and Promise.all(...).then(...) record settled responses BEFORE the callback request.
          for (const method of ["allSettled", "all"] as const) {
            const chainSrc = [
              "export default async function f(ctx, path) {",
              '  if (path === "/profile") return',
              `  await Promise.${method}([ctx.request("/billing", "at_v1"), ctx.request("/profile", "at_v1")]).then(() => ctx.request("/after", ""))`,
              "}",
            ].join("\n")
            const chainRun = yield* race(requestFor("auth", "buggy", chainSrc))
            assertBookkeeping(chainRun.report)
            const seq = chainRun.report.cameras[0]!.schedules[0]!.trace.map((e) => e.label)
            assert.isBelow(seq.indexOf("401 /billing"), seq.indexOf("GET /after"), method)
            assert.isBelow(seq.indexOf("401 /profile"), seq.indexOf("GET /after"), method)
          }

          // 3. Cart decodeReply rejects asynchronously so `.catch(...)` recovers cleanly instead of throwing synchronously.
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
        Effect.gen(function* () {
          // 1. patchCart(undefined) rejects asynchronously so `.catch(...)` runs instead of fabricating optimistic qty.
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
          assert.isTrue(
            upRun.report.cameras[0]!.snapshot._tag === "cart" && upRun.report.cameras[0]!.snapshot.qty === 1
          )

          // 2a. Search readJson flushes a settled preload fetch before incrementing loading (so t04 has loading === 0).
          const preloadSearch = [
            "export default async function f(ctx, query) {",
            '  if (query === "ef") return',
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
            return pIdx >= 0 && rIdx > pIdx
          })
          assert.isAbove(matchedSearch.length, 0)
          for (const tr of matchedSearch) {
            const preloadResp = tr.find((e) => e.label === "200 /search?q=preload")!
            assert.isTrue(preloadResp.snapshot._tag === "search" && preloadResp.snapshot.loading === 0)
          }

          // 2b. Cart decodeReply flushes a settled background patch before incrementing syncing.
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
            return pIdx >= 0 && rIdx > pIdx
          })
          assert.isAbove(matchedCart.length, 0)
          for (const tr of matchedCart) {
            const bgResp = tr.find((e) => e.label === "200 PATCH qty=3")!
            assert.isTrue(bgResp.snapshot._tag === "cart" && bgResp.snapshot.syncing === 0)
          }
        })
    )
  })

  it.effect("reports the bounds it explored under, and never truncates a bundled PR", () =>
    Effect.gen(function* () {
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
      // Every fixed PR is clean everywhere; every buggy one has an incident.
      for (const id of scenarioIds) {
        assert.isAbove(races[`${id}Buggy` as const].report.incidents, 0, id)
        assert.strictEqual(races[`${id}Fixed` as const].report.incidents, 0, id)
      }
    })
  )

  describe("failures", () => {
    it.effect("pins a syntax error to its line", () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(
          race(
            requestFor(
              "checkout",
              "buggy",
              "export default async function f(ctx, id) {\n  await ctx.validateCart(id\n}"
            )
          )
        )
        assert.strictEqual(error._tag, "RaceFailed")
        assert.strictEqual(error.line, 3)
      })
    )

    it.effect("pins a call to a method the API doesn't have to its line, without the compiler's instrumentation", () =>
      Effect.gen(function* () {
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
        assert.match(error.message, /TypeError: ctx\.nope is not a function/)
        assert.notInclude(error.message, "__at")
      })
    )

    it.effect("pins an error thrown after an await, in some interleaving, to its line", () =>
      Effect.gen(function* () {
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
        assert.match(error.message, /ReferenceError/)
      })
    )

    it.effect("never reads a frame out of a multiline error message", () =>
      Effect.gen(function* () {
        // A message whose second line looks exactly like a VM frame on the PR's line 3, thrown from line 4.
        const programLine = raceEngineSource.split("\n").length + 1 + 3
        const multiline = [
          "export default async function f(ctx, id) {",
          "  await ctx.validateCart(id)",
          "  const unused = 0",
          `  throw new Error("boom\\n    at fake (<program>:${programLine}:1)")`,
          "}",
        ].join("\n")
        const error = yield* Effect.flip(race(requestFor("checkout", "buggy", multiline)))
        assert.strictEqual(error._tag, "RaceFailed")
        assert.strictEqual(error.line, 4)
        assert.include(error.message, "boom")
      })
    )

    it.effect("catches a rejection that only happens when one click resumes late, in the same schedule tree", () =>
      Effect.gen(function* () {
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
        assert.strictEqual(error._tag, "RaceFailed")
        assert.strictEqual(error.line, 3)
        assert.match(error.message, /late click/)
        // Click #2 rejects only in the schedules where it resumes after Click #1 confirmed; the rest are clean.
        const early = yield* race(
          requestFor("checkout", "buggy", late.replace('throw new Error("late click")', "return"))
        )
        assert.isAbove(early.report.explored, 1)
        assert.isTrue(early.report.cameras.every((camera) => camera.verdict === "clean"))
      })
    )

    it.effect("asks for a default export", () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(race(requestFor("cart", "buggy", "async function f(ctx, d) {}")))
        assert.isNull(error.line)
        assert.match(error.message, /default export/)
      })
    )
  })

  describe("through the worker protocol", () => {
    it.effect("arrives as it left: the same report, and a failure with its line", () =>
      Effect.gen(function* () {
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
        assert.strictEqual(error._tag, "RaceFailed")
        assert.strictEqual(error.line, 2)
      }).pipe(Effect.scoped)
    )

    it.effect("runs here when the worker dies before it is ready", () =>
      Effect.gen(function* () {
        const inline = yield* RaceEngine
        const worker = new LoopbackWorker()
        const engine = yield* makeWorkerEngine(() => worker, inline)
        // The worker script never loads: no endpoint, an error event, and no Ready.
        worker.crash()
        const request = requestFor("cart", "buggy")
        const run = yield* engine.run(request)
        assert.deepStrictEqual(run.report, (yield* inline.run(request)).report)
      }).pipe(Effect.scoped)
    )

    it.effect("fails the first race visibly when an idle worker said Ready, then died before anyone asked", () =>
      Effect.gen(function* () {
        const inline = yield* RaceEngine
        const worker = new LoopbackWorker()
        const engine = yield* makeWorkerEngine(() => worker, inline)
        yield* attachWorkerEndpoint(RaceProtocol, { Race: (request) => inline.run(request) }, { port: worker.scope })
        // The page hydrated from the server's render: no race yet. The worker says Ready, and the engine hears it.
        yield* Effect.sleep("20 millis")
        worker.crash()
        yield* Effect.sleep("20 millis")
        const error = yield* Effect.flip(engine.run(requestFor("cart", "buggy")))
        assert.strictEqual(error._tag, "RaceFailed")
        assert.match(error.message, /The race worker failed/)
        assert.isNull(error.line)
      }).pipe(Effect.scoped)
    )

    it.effect("fails the first race visibly when the worker says Ready and crashes in the same breath", () =>
      Effect.gen(function* () {
        const inline = yield* RaceEngine
        let inlineCalls = 0
        const counted: typeof inline = {
          kind: "inline",
          run: (request) =>
            Effect.suspend(() => {
              inlineCalls++
              return inline.run(request)
            }),
        }
        const worker = new LoopbackWorker()
        const engine = yield* makeWorkerEngine(() => worker, counted)
        // Ready, then the crash, dispatched back to back before any fiber runs: no sleep between, no race yet.
        worker.readyThenCrash()
        const error = yield* Effect.flip(engine.run(requestFor("cart", "buggy")))
        assert.strictEqual(error._tag, "RaceFailed")
        assert.match(error.message, /The race worker failed/)
        assert.isNull(error.line)
        assert.strictEqual(inlineCalls, 0)
      }).pipe(Effect.scoped)
    )

    it.effect("fails visibly when the worker dies after it was ready, then respawns a fresh worker on retry", () =>
      Effect.gen(function* () {
        const inline = yield* RaceEngine
        let spawns = 0
        const first = new LoopbackWorker({ crashOnCall: true })
        const second = new LoopbackWorker()
        const engine = yield* makeWorkerEngine(() => (spawns++ === 0 ? first : second), inline)
        yield* attachWorkerEndpoint(RaceProtocol, { Race: (request) => inline.run(request) }, { port: first.scope })
        const error = yield* Effect.flip(engine.run(requestFor("cart", "buggy")))
        assert.strictEqual(error._tag, "RaceFailed")
        assert.match(error.message, /The race worker failed/)
        assert.isNull(error.line)
        // Retry after a terminal worker failure spawns a fresh worker channel and succeeds once its endpoint is ready.
        const retryFiber = yield* Effect.forkChild(engine.run(requestFor("cart", "buggy", null, 1)))
        yield* Effect.sleep("20 millis")
        yield* attachWorkerEndpoint(RaceProtocol, { Race: (request) => inline.run(request) }, { port: second.scope })
        const retried = yield* Fiber.join(retryFiber)
        assert.strictEqual(spawns, 2)
        assert.strictEqual(retried.scenario, "cart")
        assert.isAbove(second.posted, 0)
      }).pipe(Effect.scoped)
    )
  })

  describe("playback", () => {
    it.effect.prop(
      "clamps any selection into the report, and ends every schedule on its camera's page",
      {
        camera: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: -3, maximum: 9 }))),
        schedule: Schema.Int.check(Schema.isBetween({ minimum: -3, maximum: 40 })),
        tick: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: -5, maximum: 40 }))),
        tape: Schema.Literals(["checkoutBuggy", "searchBuggy", "cartBuggy", "authBuggy", "authFixed"]),
      },
      ({ camera, schedule, tape, tick }) =>
        Effect.gen(function* () {
          const { report } = (yield* BundledRaces)[tape]
          const playback = playbackOf(report, { camera, schedule, tick })
          assert.isNotNull(playback)
          if (playback === null) return
          assert.isTrue(playback.cameraIndex >= 0 && playback.cameraIndex < report.cameras.length)
          assert.strictEqual(playback.camera, report.cameras[playback.cameraIndex])
          if (camera === null) assert.strictEqual(playback.cameraIndex, defaultCameraIndex(report))
          assert.isTrue(playback.scheduleIndex >= 0 && playback.scheduleIndex < playback.camera.schedules.length)
          assert.isTrue(playback.tick >= 0 && playback.tick <= playback.ticks)
          assert.strictEqual(playback.ticks, playback.run.trace.length)
          assert.strictEqual(playback.event === null, playback.tick === 0)
          if (tick === null) {
            assert.strictEqual(playback.tick, playback.ticks)
            assert.deepStrictEqual(playback.snapshot, playback.camera.snapshot)
          }
          assert.deepStrictEqual(playback.snapshot, snapshotAt(report, playback.run, playback.tick))
        }),
      { arbitrary: { runs: 60 } }
    )

    it.effect("lands a fresh selection on the first incident, at its last step", () =>
      Effect.gen(function* () {
        const races = yield* BundledRaces
        const buggy = playbackOf(races.checkoutBuggy.report, { camera: null, schedule: 0, tick: null })
        assert.strictEqual(buggy?.camera.verdict, "incident")
        assert.strictEqual(buggy?.tick, buggy?.ticks)
        assert.strictEqual(
          playbackOf(races.checkoutFixed.report, { camera: null, schedule: 0, tick: null })?.cameraIndex,
          0
        )
      })
    )

    it.effect.prop(
      "spans every request to its response, inside the trace, one lane at a time",
      {
        tape: Schema.Literals(["checkoutBuggy", "checkoutFixed", "searchFixed", "cartBuggy", "authBuggy", "authFixed"]),
        pick: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 30 })),
      },
      ({ pick, tape }) =>
        Effect.gen(function* () {
          const schedules = schedulesOf((yield* BundledRaces)[tape].report)
          const run = schedules[pick % schedules.length]!
          const spans = spansOf(run.trace)
          assert.strictEqual(spans.length, run.trace.filter((event) => event.kind === "request").length)
          for (const span of spans) {
            assert.isTrue(span.from >= 1 && span.from < span.to && span.to <= run.trace.length)
            assert.strictEqual(run.trace[span.from - 1]?.kind, "request")
            assert.strictEqual(run.trace[span.from - 1]?.lane, span.lane)
          }
          // A lane never has two requests open at once.
          for (const lane of [0, 1]) {
            const own = spans.filter((span) => span.lane === lane)
            for (let i = 1; i < own.length; i++) assert.isTrue(own[i]!.from >= own[i - 1]!.to)
          }
        }),
      { arbitrary: { runs: 40 } }
    )
  })
})

describe("the engine's pure parts", () => {
  it.prop(
    "maps a program line to the PR's line, and a line in the engine or past the PR to none",
    {
      programLine: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3_000 })),
      prLines: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 })),
    },
    ({ prLines, programLine }) => {
      const engineLines = raceEngineSource.split("\n").length
      const line = prLineOf(programLine, prLines)
      const inPr = programLine >= engineLines + 2 && programLine <= engineLines + 1 + prLines
      assert.strictEqual(line, inPr ? programLine - engineLines - 1 : null)
    }
  )

  it.prop(
    "keeps every line of the new file, marks the ones the old file lacks, and shows what it dropped where it was",
    {
      base: Schema.Array(Schema.Literals(["a", "b", "c", "d", ""])),
      next: Schema.Array(Schema.Literals(["a", "b", "c", "x", ""])),
    },
    ({ base, next }) => {
      const diff = lineDiff(base.join("\n"), next.join("\n"))
      // Read without the removed lines it is the new file; read without the added ones, the old file.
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
      // Lines the old file never had are always marked added.
      for (const line of diff.lines)
        if (!base.join("\n").split("\n").includes(line.text)) assert.strictEqual(line.mark, "added")
    }
  )

  it("marks the fix's own lines in every tape's fixed PR, and decodes as the wire format", () => {
    for (const id of scenarioIds) {
      const diff = lineDiff(bundledSource[id].buggy, bundledSource[id].fixed)
      assert.isAbove(diff.added, 0, id)
      assert.isTrue(
        diff.lines.some((line) => line.mark === "added" && /latest|inFlight|refreshing|version/.test(line.text)),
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
        initial: {
          _tag: "checkout",
          charges: [],
          charged: 0,
          confirmations: 0,
          orderConfirmed: false,
          busy: 0,
          ignored: 0,
          invalid: 0,
        },
        cameras: [],
      })
    )
  })
})

/** A Worker and its scope in one object: what the page posts arrives inside, and what the worker posts arrives back. */
class LoopbackWorker implements WorkerPort {
  posted = 0
  private readonly page = new EventTarget()
  private readonly inside = new EventTarget()

  /** `crashOnCall`: the worker dies on the first call the page sends it. */
  private readonly options: { readonly crashOnCall?: boolean }

  constructor(options: { readonly crashOnCall?: boolean } = {}) {
    this.options = options
  }

  /** The worker raises `error`, as one whose script failed to load or threw. */
  crash(): void {
    queueMicrotask(() => this.page.dispatchEvent(new Event("error")))
  }

  /** The worker says `Ready` and raises `error` at once, synchronously and back to back, as one that dies on start. */
  readyThenCrash(): void {
    this.page.dispatchEvent(new MessageEvent("message", { data: { _tag: "Ready" } }))
    this.page.dispatchEvent(new Event("error"))
  }

  readonly scope: WorkerEndpointPort = {
    postMessage: (message) => {
      const data = structuredClone(message)
      queueMicrotask(() => this.page.dispatchEvent(new MessageEvent("message", { data })))
    },
    addEventListener: (type, listener) => this.inside.addEventListener(type, (event) => listener(asPortEvent(event))),
    removeEventListener: () => {},
  }

  postMessage(message: unknown): void {
    this.posted++
    if (this.options.crashOnCall === true && (message as { readonly _tag?: unknown })._tag === "Call")
      return this.crash()
    const data = structuredClone(message)
    queueMicrotask(() => this.inside.dispatchEvent(new MessageEvent("message", { data })))
  }
  terminate(): void {}
  addEventListener(type: "message" | "messageerror" | "error", listener: (event: WorkerPortEvent) => void): void {
    this.page.addEventListener(type, (event) => listener(asPortEvent(event)))
  }
  removeEventListener(): void {}
}

const asPortEvent = (event: Event): WorkerPortEvent =>
  event instanceof MessageEvent ? { type: event.type, data: event.data } : { type: event.type }
