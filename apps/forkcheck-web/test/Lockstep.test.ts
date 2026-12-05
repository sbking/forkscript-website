import { assert, describe, it } from "@effect/vitest"
import { TraceEvent } from "@forkscript-website/forkcheck-core"
import { Effect, Option, Schema } from "effect"

/**
 * The helpers that keep the views in lockstep with one selected trace event, against the real cache race: the live
 * frames the pins and stacks show, the lanes they color by, the line the editor marks, the Find All budget, the URL
 * flag, the verdict's tally, and the VM Peek dialog's clauses and explanation.
 */
import { pinRows, pinTitle } from "#components/EditorPane"
import { tallyOf } from "#components/VerdictHeader"
import {
  activeClauses,
  explainEvent,
  failureOriginOf,
  handlerLinesOf,
  MOBILE_LINE_MAX,
  REPLAYED_SEPARATELY,
} from "#components/VmPeekModal"
import {
  activeTraceWithSourceOf,
  bundledSource,
  checkOptionsOf,
  defaultSearchOptions,
  FIND_ALL_COUNTEREXAMPLES,
  fingerprintOf,
  initialExploration,
  laneActorsOf,
  liveFramesAt,
  scheduledActorAt,
  sourceLineOfEvent,
} from "#domain/StudioState"

import { AppRoute } from "../src/routes.ts"
import { BundledRuns, cacheScenario, findAllOptions } from "./fixtures.ts"

const decodeEvent = Schema.decodeUnknownSync(TraceEvent)

/** A `choice` event: option `index` of `count`, valued `value`. */
const choice = (count: number, value: string, index: number, line?: number) =>
  decodeEvent({
    kind: "choice",
    label: "flag",
    index,
    value,
    optionsCount: count,
    ...(line === undefined ? {} : { line }),
  })

/** A model whose line 2 calls `m.maybe("flag")` and line 3 `m.choose("flag", ...)`. */
const flagModel = `export default function flags(m: CheckAPI) {
  const maybe = m.maybe("flag")
  const pick = m.choose("flag", ["a", "b", "c"])
}
`

const asyncEvent = decodeEvent({ kind: "async", schedule: [1, 0], value: '"2,1"' })

describe("the Find All budget", () => {
  it("asks the engine for up to 64 counterexamples, and leaves the default search alone", () => {
    assert.deepStrictEqual(checkOptionsOf(defaultSearchOptions), { strategy: "bfs", maxBranches: 4096, maxDepth: 48 })
    assert.deepStrictEqual(checkOptionsOf(findAllOptions), {
      strategy: "bfs",
      maxBranches: 4096,
      maxDepth: 48,
      findAll: true,
      maxCounterexamples: FIND_ALL_COUNTEREXAMPLES,
    })
  })

  it("tells the two searches of one source apart", () => {
    assert.notStrictEqual(fingerprintOf("m", defaultSearchOptions), fingerprintOf("m", findAllOptions))
  })

  it("reads `findAll` from the URL, and leaves it out when it is off", () => {
    const on = Option.getOrThrow(AppRoute.parse("/?model=cache-stampede&findAll=true"))
    assert.isTrue(on._tag === "Studio" && on.search.findAll)
    const off = Option.getOrThrow(AppRoute.parse("/?findAll=nonsense"))
    assert.isTrue(off._tag === "Studio" && !off.search.findAll)
    assert.strictEqual(
      AppRoute.Studio.href({ search: { model: "cache-stampede", findAll: true } }),
      "/?model=cache-stampede&findAll=true"
    )
    assert.strictEqual(
      AppRoute.Studio.href({ search: { model: "cache-stampede", findAll: false } }),
      "/?model=cache-stampede"
    )
  })
})

it.layer(BundledRuns.layer, { timeout: 120_000 })("lockstep on the cache race", (it) => {
  const traceOf = Effect.map(BundledRuns, ({ cacheBuggy }) => ({ run: cacheBuggy, trace: cacheBuggy.spine!.trace }))

  it.effect("marks the line the guest recorded for each event", () =>
    Effect.gen(function* () {
      const { trace } = yield* traceOf
      const source = bundledSource(cacheScenario.meta.id, "buggy")
      const lines = source.split("\n")
      for (const event of trace) {
        const line = sourceLineOfEvent(source, event)
        assert.strictEqual(line, event.line)
      }
      // The violation is the model's `check.assert(` call, the reader's yield its `check.yield(`.
      assert.include(lines[sourceLineOfEvent(source, trace[trace.length - 1]) - 1], "check.assert(")
      assert.include(lines[sourceLineOfEvent(source, trace[2]) - 1], "check.yield(")
      // A trace without lines still finds a step by its text.
      const { line: _, ...unlocated } = trace[1]!
      assert.include(lines[sourceLineOfEvent(source, unlocated) - 1], "check.step(")
    })
  )

  it.effect("colors the lanes in swimlane order, and keeps the recorded status at a scheduler pick", () =>
    Effect.gen(function* () {
      const { run, trace } = yield* traceOf
      assert.deepStrictEqual(laneActorsOf(trace, run.result.actors), ["reader", "writer", "cache"])
      assert.deepStrictEqual(laneActorsOf([], ["writer", "reader"]), ["writer", "reader"])
      const picked = trace[3]!
      assert.strictEqual(picked.kind, "schedule")
      // The guest records the frames just before the pick resumes the writer: the studio shows exactly those, the
      // writer still yielded, and names the writer as the pick's actor beside them.
      assert.strictEqual(picked.frames?.find((frame) => frame.actor === "writer")?.status, "yielded")
      const frames = liveFramesAt(trace, 3)
      assert.deepStrictEqual(frames, picked.frames)
      assert.deepStrictEqual(
        frames.map((frame) => [frame.actor, frame.line, frame.status]),
        [
          ["reader", 23, "yielded"],
          ["writer", 30, "yielded"],
        ]
      )
      const pickedId = picked.kind === "schedule" ? picked.actorId : -1
      assert.strictEqual(scheduledActorAt(trace, 3), pickedId)
      assert.strictEqual(frames.find((frame) => frame.actorId === pickedId)?.actor, "writer")
      assert.isNull(
        scheduledActorAt(
          trace,
          trace.findIndex((event) => event.kind !== "schedule")
        )
      )
      assert.deepStrictEqual(
        frames[0]?.locals?.map((local) => `${local.name}: ${local.value}`),
        ['loaded: {"value": "v1", "version": 1}']
      )
      assert.deepStrictEqual(liveFramesAt(trace, 1000), [])
    })
  )

  it.effect("rows the pins by line, live actors first, with their locals in the tooltip", () =>
    Effect.gen(function* () {
      const { trace } = yield* traceOf
      const actors = ["reader", "writer", "cache"]
      assert.deepStrictEqual(
        pinRows(liveFramesAt(trace, 3), actors).map((row) => [row.line, row.frames.map((frame) => frame.actor)]),
        [
          [23, ["reader"]],
          [30, ["writer"]],
        ]
      )
      const shared = liveFramesAt(trace, 3).map((frame) => ({ ...frame, line: 22 }))
      const done = { ...shared[0]!, status: "done" as const }
      assert.deepStrictEqual(
        pinRows([done, shared[1]!], actors)[0]?.frames.map((frame) => frame.actor),
        ["writer", "reader"]
      )
      assert.deepStrictEqual(pinRows([{ ...done, line: 0 }], actors), [])
      assert.strictEqual(
        pinTitle(liveFramesAt(trace, 3)[0]!),
        'reader · suspended at check.yield · Ln 23\nloaded: {"value": "v1", "version": 1}'
      )
    })
  )

  it.effect("tallies a Find All search's failing and passing paths, and nothing else's", () =>
    Effect.gen(function* () {
      const { cacheBuggy, cacheFindAll } = yield* BundledRuns
      assert.strictEqual(tallyOf(cacheFindAll.result, true), "2 failing paths · 8 passed")
      assert.isNull(tallyOf(cacheBuggy.result, false))
      assert.isNull(tallyOf(null, true))
      // A search the counterexample cap stopped says its count is a floor.
      const capped = { ...cacheFindAll.result, truncated: true }
      assert.strictEqual(tallyOf(capped, true), "2+ failing paths · 8 passed (capped)")
      const one = {
        ...capped,
        counterexamples: capped.counterexamples.slice(0, 1),
        prefixStats: { "": { ...capped.prefixStats[""]!, fail: 1 } },
      }
      assert.strictEqual(tallyOf(one, true), "1+ failing paths · 8 passed (capped)")
      assert.strictEqual(tallyOf({ ...one, truncated: false }, true), "1 failing path · 8 passed")
    })
  )

  it.effect("lights the handler clauses each event went through, and says what the VM did", () =>
    Effect.gen(function* () {
      const { trace } = yield* traceOf
      const clauses = (event: TraceEvent | undefined) => [...activeClauses(event)].sort()
      // A fork goes through `Fx.use(Fx.handler(Search, ...))`, so its handle line lights with the clause that ran.
      assert.deepStrictEqual(clauses(trace[0]), ["branch", "handle", "resume", "schedule"])
      // The reader's cache miss is a plain step; its load is an `m.yield` that parks it, as the guest recorded.
      assert.deepStrictEqual(clauses(trace[1]), ["step"])
      assert.isTrue(trace[2]?.kind === "step" && trace[2].fromYield === true)
      assert.deepStrictEqual(clauses(trace[2]), ["spawn", "yield"])
      assert.deepStrictEqual(clauses(trace[trace.length - 1]), ["assert", "handle", "prune"])
      assert.deepStrictEqual(clauses(undefined), [])
      // Every clause an event can light is in the handler code, whichever the strategy.
      for (const strategy of ["bfs", "dfs"] as const) {
        const drawn = new Set(handlerLinesOf(strategy).map((line) => line.clause))
        for (const event of [...trace, choice(2, "true", 1), choice(3, "b", 1), asyncEvent]) {
          for (const clause of activeClauses(event)) assert.isTrue(drawn.has(clause), `${strategy}: ${clause}`)
        }
      }
      assert.match(explainEvent(trace[3]), /resumed it with writer \(option 0\)/)
      assert.match(explainEvent(trace[2]), /^reader logged "loaded v1 from DB" and called Actor\.yield/)
      assert.match(explainEvent(trace[1]), /needs no handler/)
      assert.match(explainEvent(trace[trace.length - 1]), /^check\.assert failed/)
      assert.match(explainEvent(undefined), /^Run a check/)
    })
  )

  it("draws idiomatic ForkScript handler code for the run's strategy and fits mobile lines", () => {
    const text = (strategy: "bfs" | "dfs") =>
      handlerLinesOf(strategy)
        .map((line) => line.text)
        .join("\n")
    const mobileText = (strategy: "bfs" | "dfs") =>
      handlerLinesOf(strategy)
        .map((line) => line.mobile ?? line.text)
        .join("\n")
    for (const strategy of ["bfs", "dfs"] as const) {
      const shown = text(strategy)
      assert.include(
        shown,
        "const Search = Fx.define<{\n  branch(request: BranchRequest): number\n  prune(): never\n}>("
      )
      assert.include(shown, '}>("Search", { lexical: true })')
      assert.notMatch(shown, /defineEffect|returns<|Handlers\./u)
      assert.include(shown, "Fx.use(Fx.handler(Search,")
      assert.notMatch(shown, /Effect\.perform|Effect\.handle\b|ops\.(branch|prune|yield)|effscript/i)
      for (const line of handlerLinesOf(strategy)) {
        const mobile = line.mobile ?? line.text
        assert.isAtMost(mobile.length, MOBILE_LINE_MAX, `${strategy}: ${mobile}`)
        assert.notMatch(mobile, /Effect\.perform|Effect\.handle\b|ops\.(branch|prune|yield)|effscript/i)
      }
    }
    assert.include(text("bfs"), "queue.value.push(")
    assert.include(text("bfs"), "Fx.shared")
    assert.include(text("bfs"), "return(): void {},")
    assert.include(text("dfs"), "function expand(")
    assert.notInclude(text("dfs"), "queue.value.push(")
    assert.include(text("dfs"), "return(): void {},")
    // Both desktop and phone BFS/DFS listings use Fx.shared, stop flag, branch budget, increment, and clean resume.
    for (const listing of [text("bfs"), mobileText("bfs"), text("dfs"), mobileText("dfs")]) {
      assert.include(listing, "Fx.shared")
      assert.include(listing, "stopped.value")
      assert.include(listing, "branches.value >= maxBranches")
      assert.include(listing, "branches.value++")
      assert.include(listing, ".resume(i)")
      assert.notMatch(listing, /;\s*item\./)
    }
  })

  it("never misattributes an unlocated assertion after m.exploreAsync to the async check callback", () => {
    const bracketSource = `export default function model(m: CheckAPI) {
  m.exploreAsync(async () => 1, () => null)
  m["assert"](false, "boom")
}
`
    const destructuredSource = `export default function model(m: CheckAPI) {
  const { exploreAsync, assert } = m
  exploreAsync(async () => 1, () => null)
  assert(false, "boom")
}
`
    const stepAfterAsyncSource = `export default function model(m: CheckAPI) {
  const { assert } = m
  m.exploreAsync(async () => 1, () => null)
  m.step("after")
  assert(false, "boom")
}
`
    const locatedAsync = decodeEvent({ kind: "async", schedule: [0], value: "1", line: 2 })
    const unlocatedAsync = decodeEvent({ kind: "async", schedule: [0], value: "1" })
    const stepAfter = decodeEvent({ kind: "step", actor: "main", event: "after", line: 4 })
    const unlocatedFail = decodeEvent({ kind: "assert", message: "boom" })
    assert.strictEqual(failureOriginOf(unlocatedFail, locatedAsync, bracketSource), "invariant")
    assert.strictEqual(failureOriginOf(unlocatedFail, unlocatedAsync, destructuredSource), "invariant")
    assert.strictEqual(failureOriginOf(unlocatedFail, stepAfter, stepAfterAsyncSource), "invariant")
    assert.deepStrictEqual([...activeClauses(unlocatedFail, "invariant")].sort(), ["handle", "prune"])
  })

  it.effect(
    "keeps replay trace and provenance together when a replayed spine diverges from a search counterexample",
    () =>
      Effect.gen(function* () {
        const { cacheBuggy } = yield* BundledRuns
        const base = initialExploration(cacheBuggy)
        const spine = base.spine
        assert.isNotNull(spine)
        const divergentTrace = spine.trace.map((event) =>
          event.kind === "assert" ? decodeEvent({ kind: "step", actor: "reader", event: "passed on replay" }) : event
        )
        const divergent = {
          ...base,
          spine: {
            ...spine,
            terminal: { ...spine.terminal, kind: "pass" as const, message: "All assertions passed on this branch." },
            trace: divergentTrace,
          },
        }
        const selected = activeTraceWithSourceOf(divergent, cacheBuggy.result)
        assert.strictEqual(selected.source, "inspect")
        assert.strictEqual(selected.trace, divergentTrace)

        // Even with identical terminal kind, message, length, and event kinds, differing step payloads stay on replay.
        const payloadDivergentTrace = spine.trace.map((event, index) =>
          index === 1 && event.kind === "step" ? { ...event, detail: "0.42" } : event
        )
        const payloadDivergent = {
          ...base,
          spine: { ...spine, trace: payloadDivergentTrace },
        }
        const payloadSelected = activeTraceWithSourceOf(payloadDivergent, cacheBuggy.result)
        assert.strictEqual(payloadSelected.source, "inspect")
        assert.strictEqual(payloadSelected.trace, payloadDivergentTrace)
      })
  )

  it.effect("handles linear path replays, trace provenance, and truncated BFS/Find All explanations truthfully", () =>
    Effect.gen(function* () {
      const { cacheBuggy, firstFixed } = yield* BundledRuns
      // Recorded counterexample paths use the search's own trace (`source: "search"`).
      const buggyTrace = activeTraceWithSourceOf(initialExploration(cacheBuggy), cacheBuggy.result)
      assert.strictEqual(buggyTrace.source, "search")
      assert.strictEqual(buggyTrace.trace, cacheBuggy.result.counterexamples[0]?.trace)
      // Passing or separately inspected paths carry `source: "inspect"`.
      const fixedTrace = activeTraceWithSourceOf(initialExploration(firstFixed), firstFixed.result)
      assert.strictEqual(fixedTrace.source, "inspect")
      assert.strictEqual(fixedTrace.trace, firstFixed.spine?.trace)

      const fork = choice(3, "b", 1, 3)
      const schedule = cacheBuggy.result.counterexamples[0]?.trace.find((event) => event.kind === "schedule")
      assert.deepStrictEqual([...activeClauses(fork, "assert", true)].sort(), ["handle"])
      assert.deepStrictEqual([...activeClauses(schedule, "assert", true)].sort(), ["handle"])
      assert.deepStrictEqual([...activeClauses(asyncEvent, "assert", true)].sort(), ["async", "handle"])

      const replayed = explainEvent(fork, {
        findAll: false,
        strategy: "bfs",
        origin: "assert",
        replayedPath: true,
        source: flagModel,
      })
      assert.include(replayed, "replayed linearly via inspectPath")
      assert.notInclude(replayed, "resumed k(")

      // A separately replayed failure under a bounded Find All run never claims no other branch was explored.
      const replayedFindAllAssert = explainEvent({ kind: "assert", message: "boom" } as unknown as TraceEvent, {
        findAll: true,
        strategy: "bfs",
        origin: "assert",
        branches: 1,
        replayedPath: true,
      })
      assert.include(replayedFindAllAssert, REPLAYED_SEPARATELY)
      assert.notInclude(replayedFindAllAssert, "no other branch was explored")
      const replayedFindAllDeadlock = explainEvent(
        { kind: "assert", message: "Deadlock: join() can't finish" } as unknown as TraceEvent,
        { findAll: true, strategy: "bfs", origin: "deadlock", branches: 1, replayedPath: true }
      )
      assert.include(replayedFindAllDeadlock, REPLAYED_SEPARATELY)
      assert.notInclude(replayedFindAllDeadlock, "No other branch was explored.")

      const truncatedFail = explainEvent({ kind: "assert", message: "boom" } as unknown as TraceEvent, {
        findAll: false,
        strategy: "bfs",
        origin: "assert",
        firstFailure: true,
        truncated: true,
      })
      assert.include(truncatedFail, "first counterexample found within budget")
      assert.notInclude(truncatedFail, "shortest counterexample")
      const truncatedFindAll = explainEvent(fork, {
        findAll: true,
        strategy: "bfs",
        origin: "assert",
        truncated: true,
      })
      assert.include(truncatedFindAll, "may be explored on separate copy-on-write branches within budget.")
    })
  )

  it("explains a choice and an async fork, with the right count of other options", () => {
    assert.deepStrictEqual([...activeClauses(choice(3, "b", 1))].sort(), ["branch", "choice", "handle", "resume"])
    assert.deepStrictEqual([...activeClauses(asyncEvent)].sort(), ["async", "branch", "handle", "resume"])
    // The choice's own line says it is an `m.maybe`; the one other option is said once, not as "1 option(s)".
    const maybe = explainEvent(choice(2, "true", 1, 2), {
      findAll: false,
      strategy: "bfs",
      origin: "assert",
      source: flagModel,
    })
    assert.match(maybe, /^m\.maybe\("flag"\) called Search\.branch; this branch resumed k\(1\) with true\. /)
    // A search that stops at its first counterexample may never run the other option: it says so.
    assert.include(
      maybe,
      "The other option only runs on a separate copy-on-write branch if the search has not already stopped on a " +
        "counterexample."
    )
    assert.notInclude(maybe, "option(s)")
    const choose = explainEvent(choice(3, "b", 1, 3), {
      findAll: false,
      strategy: "bfs",
      origin: "assert",
      source: flagModel,
    })
    assert.match(choose, /^m\.choose\("flag"\)/)
    assert.include(
      explainEvent(choice(3, "b", 1), { findAll: true, strategy: "bfs", origin: "assert" }),
      "The other 2 options are scheduled on separate copy-on-write branches within budget."
    )
    assert.include(
      explainEvent(choice(3, "b", 1), { findAll: false, strategy: "bfs", origin: "assert", status: "PASS" }),
      "The other 2 options ran on separate copy-on-write branches."
    )
    assert.include(explainEvent(asyncEvent), 'took schedule [1, 0], resolving to "2,1"')
    assert.match(
      explainEvent(asyncEvent),
      /^check\.exploreAsync explored promise microtask orders within the branch budget/
    )
  })
})
