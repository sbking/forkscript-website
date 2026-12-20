import { assert, describe, it } from "@effect/vitest"
// oxlint-disable-next-line anti-slop-effect/no-service-constructor-imports -- Direct guest VM verification of interactive STEP mode across all 4 programs.
import { makeGuestRuntime } from "@forkscript-website/forkscript-runtime"
import { Effect, Schema } from "effect"

import type { CodeScreenTab, HandlerKind, PatchTrace, PatchWiring, SingleBias } from "#domain/patchbay"
import {
  CableIdSchema,
  clampBudgetLimit,
  clampSamples,
  codeScreenTabs,
  ColorGraphEdges,
  ColorGraphNodes,
  ColorNodeOrder,
  connectCable,
  defaultWiring,
  disconnectCable,
  formatBudgetValue,
  formatHandlerSnippet,
  formatHostSnippet,
  handlerExpression,
  handlerModeSummary,
  InputJackIdSchema,
  isColorClipped,
  isColorConflict,
  isColorValid,
  isCompatibleConnection,
  isMazeDeadEnd,
  isMazeReached,
  isOddsClipped,
  isOddsKo,
  isOddsTimeUp,
  isOddsWin,
  isRaceFloorClip,
  isRaceOversell,
  isRaceSafe,
  MaxBudgetLimit,
  MaxSamples,
  MinBudgetLimit,
  MinSamples,
  oddsEndHp,
  OddsTotalBranchUnits,
  OutputJackIdSchema,
  parseColorTrace,
  PatchRunResultSchema,
  programIds,
  programSpecs,
  repatchHandler,
  resolvePatch,
  singleBiasLabel,
  summarizeOdds,
} from "#domain/patchbay"
import { highlightTypeScript } from "#domain/syntax"

import { applyGuardedStepChoice } from "../src/app.ts"
import { handlerSources, patchbayProgram } from "../src/guest/patchbay.guest.bundle.ts"
import { LandscapeLayout, PortraitLayout } from "../src/render/rack3d/layout.ts"
import type { PanelAtlasState } from "../src/render/rack3d/panel-atlas.ts"
import { panelAtlasDirtyRects, panelAtlasWidgetsForRects } from "../src/render/rack3d/panel-atlas.ts"
import { getPostitHitZones, PostitNoteCount } from "../src/render/rack3d/postit-art.ts"

const PatchStepSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("connect"),
    from: OutputJackIdSchema,
    to: InputJackIdSchema,
  }),
  Schema.Struct({
    kind: Schema.Literal("disconnect"),
    cable: CableIdSchema,
  }),
])

describe("Patchbay cable graph", () => {
  it("resolves default daisy-chain CODE -> BUDGET CAP -> BRANCH ALL", () => {
    const resolved = resolvePatch(defaultWiring)
    assert.deepStrictEqual(resolved, {
      status: "patched",
      handler: "branchAll",
      middleware: "budgetCap",
    })
    assert.strictEqual(
      handlerExpression({ wiring: defaultWiring, programId: "maze", budgetLimit: 40, samples: 24, traceScope: false }),
      "Fx.use(branchAll).use(budgetCap(40)).run(findExit)"
    )
    assert.strictEqual(
      handlerExpression({ wiring: defaultWiring, programId: "maze", budgetLimit: 40, samples: 24, traceScope: true }),
      "Fx.use(branchAll).use(budgetCap(40)).use(trace()).run(findExit)"
    )
    assert.strictEqual(
      handlerExpression({
        wiring: { orange: "single-in", cyan: null },
        programId: "maze",
        budgetLimit: 40,
        samples: 24,
        singleBias: "random",
        traceScope: true,
      }),
      'Fx.use(singleRun("random")).use(trace()).run(findExit)'
    )
    assert.strictEqual(
      handlerExpression({
        wiring: { orange: "single-in", cyan: null },
        programId: "maze",
        budgetLimit: 40,
        samples: 24,
        singleBias: "step",
        traceScope: true,
      }),
      "Fx.use(singleStep()).use(trace()).run(findExit)"
    )
    assert.strictEqual(
      handlerExpression({
        wiring: { orange: "single-in", cyan: null },
        programId: "race",
        budgetLimit: 0,
        samples: 24,
        singleBias: "step",
        stepDepth: 2,
        traceScope: false,
      }),
      "Fx.use(singleStep(2)).run(withdrawTwice)"
    )
    assert.strictEqual(
      handlerExpression({
        wiring: { orange: "single-in", cyan: null },
        programId: "maze",
        budgetLimit: 40,
        samples: 24,
        singleBias: "first",
        traceScope: false,
      }),
      'Fx.use(singleRun("first")).run(findExit)'
    )
  })

  it("repatches cyan plug from BRANCH ALL to MONTE CARLO while keeping BUDGET CAP", () => {
    const next = connectCable(defaultWiring, "cap-thru", "mc-in")
    assert.deepStrictEqual(next, { orange: "cap-in", cyan: "mc-in" })
    assert.deepStrictEqual(resolvePatch(next), {
      status: "patched",
      handler: "monteCarlo",
      middleware: "budgetCap",
    })
    assert.strictEqual(
      handlerExpression({ wiring: next, programId: "maze", budgetLimit: 55, samples: 32 }),
      "Fx.use(monteCarlo(32)).use(budgetCap(55)).run(findExit)"
    )
  })

  it("bypasses BUDGET CAP when orange cable plugs directly into a handler", () => {
    const direct = connectCable(defaultWiring, "code-out", "branch-in")
    assert.deepStrictEqual(direct, { orange: "branch-in", cyan: null })
    assert.deepStrictEqual(resolvePatch(direct), {
      status: "patched",
      handler: "branchAll",
      middleware: "none",
    })
    assert.strictEqual(
      handlerExpression({ wiring: direct, programId: "odds", budgetLimit: 8, samples: 24 }),
      "Fx.use(branchAll).run(dragonStrike)"
    )
    assert.strictEqual(
      handlerExpression({ wiring: direct, programId: "color", budgetLimit: 18, samples: 24 }),
      "Fx.use(branchAll).run(colorGraph)"
    )
  })

  it("reports dangling-thru and unpatched states cleanly", () => {
    const dangling = disconnectCable(defaultWiring, "cyan")
    assert.strictEqual(resolvePatch(dangling).status, "dangling-thru")

    const unpatched = disconnectCable(defaultWiring, "orange")
    assert.strictEqual(resolvePatch(unpatched).status, "unpatched")
  })

  it("rejects self-loop cap-thru -> cap-in", () => {
    assert.isFalse(isCompatibleConnection("cap-thru", "cap-in"))
    assert.deepStrictEqual(connectCable(defaultWiring, "cap-thru", "cap-in"), defaultWiring)
  })

  it.prop(
    "maintains single-occupant input jacks across arbitrary patch sequences",
    [Schema.Array(PatchStepSchema)],
    ([steps]) => {
      let wiring: PatchWiring = defaultWiring

      for (const step of steps) {
        wiring =
          step.kind === "connect" ? connectCable(wiring, step.from, step.to) : disconnectCable(wiring, step.cable)

        if (wiring.orange !== null && wiring.cyan !== null) {
          assert.notStrictEqual(wiring.orange, wiring.cyan)
        }

        assert.notStrictEqual(wiring.cyan, "cap-in")
      }
    }
  )

  it("clamps knob values inside hardware ranges and repatches handlers cleanly", () => {
    assert.strictEqual(clampBudgetLimit(-50), MinBudgetLimit)
    assert.strictEqual(clampBudgetLimit(999), MaxBudgetLimit)
    assert.strictEqual(clampSamples(1), MinSamples)
    assert.strictEqual(clampSamples(500), MaxSamples)

    const mcDirect = repatchHandler("monteCarlo", false)
    assert.deepStrictEqual(mcDirect, { orange: "mc-in", cyan: null })
  })
})

const ccw = (
  a: { readonly x: number; readonly y: number },
  b: { readonly x: number; readonly y: number },
  c: { readonly x: number; readonly y: number }
): boolean => (c.y - a.y) * (b.x - a.x) > (b.y - a.y) * (c.x - a.x)

const tapTextOf = (
  line: ReturnType<typeof highlightTypeScript>[number] | undefined,
  kind: "primary" | "middleware"
): string => {
  let text = ""

  for (const token of line?.tokens ?? []) {
    if (token.tap === kind) {
      text += token.text
    }
  }

  return text
}

const traceWith = (status: PatchTrace["status"], balance: number, log: readonly string[] = []): PatchTrace => ({
  id: 0,
  status,
  balance,
  log,
  points: [],
  setupRuns: 1,
  clipAt: status === "clipped" ? 1 : null,
})

const handlerKinds: readonly HandlerKind[] = ["branchAll", "monteCarlo", "singleRun"]

const biases: readonly SingleBias[] = ["step", "first", "random", "low", "high"]

const handlerTabs = codeScreenTabs.filter(
  (tab): tab is Exclude<CodeScreenTab, "code" | "host"> => tab !== "code" && tab !== "host"
)

const observationClause = {
  maze: "step: (ev, energy, k) =>",
  race: "trace: (ev, balance, k) =>",
  odds: "log: (ev, heroHp, k) =>",
  color: "paint: (ev, budget, k) =>",
} as const

describe("Patchbay truthfulness", () => {
  it("classifies MAZE exits/dead-ends, RACE double-spends/guards, and ODDS weights accurately", () => {
    const floorClip = traceWith("clipped", 40)
    const oversellClip = traceWith("clipped", -20)
    const oversellSettled = traceWith("settled", -20)
    const safe = traceWith("settled", 40)

    assert.isFalse(isRaceOversell(floorClip))
    assert.isTrue(isRaceFloorClip(floorClip))
    assert.isFalse(isRaceSafe(floorClip))

    assert.isTrue(isRaceOversell(oversellClip))
    assert.isFalse(isRaceFloorClip(oversellClip))

    assert.isTrue(isRaceOversell(oversellSettled))
    assert.isFalse(isRaceSafe(oversellSettled))

    assert.isFalse(isRaceOversell(safe))
    assert.isFalse(isRaceFloorClip(safe))
    assert.isTrue(isRaceSafe(safe))

    assert.isTrue(isMazeReached(traceWith("settled", 70, ["B1", "B2", "B3", "C3", "D3", "D4"])))
    assert.isTrue(isMazeDeadEnd(traceWith("settled", 0, ["B1", "C1", "D1"])))

    const slainCrit: PatchTrace = {
      ...traceWith("settled", 24, ["CRIT!"]),
      points: [24, 24],
      rolls: [20, 5, 4],
    }

    const slainHit: PatchTrace = {
      ...traceWith("settled", 24, ["HIT"]),
      points: [24, 24],
      rolls: [14, 6],
    }

    const timeUpTrace: PatchTrace = {
      ...traceWith("settled", 0, ["MISS", "BREATH"]),
      points: [24, 24, 2],
      rolls: [7],
    }

    const koTrace: PatchTrace = {
      ...traceWith("settled", 0, ["NAT 1", "BREATH"]),
      points: [24, 12, 0],
      rolls: [1],
    }

    const clippedOddsTrace: PatchTrace = {
      ...traceWith("clipped", 2, ["MISS", "BREATH"]),
      points: [24, 24, 2],
      rolls: [5],
    }

    assert.isTrue(isOddsWin(slainCrit))
    assert.isTrue(isOddsWin(slainHit))
    assert.isFalse(isOddsWin(koTrace))
    assert.isTrue(isOddsTimeUp(timeUpTrace))
    assert.isFalse(isOddsKo(timeUpTrace))
    assert.strictEqual(oddsEndHp(timeUpTrace), 2)
    assert.isTrue(isOddsKo(koTrace))
    assert.isFalse(isOddsTimeUp(koTrace))
    assert.isTrue(isOddsClipped(clippedOddsTrace))
    assert.strictEqual(oddsEndHp(clippedOddsTrace), 2)

    const oddsSummary = summarizeOdds([slainCrit, slainHit, timeUpTrace, koTrace, clippedOddsTrace], "branchAll")

    assert.strictEqual(oddsSummary.winUnits, 7)
    assert.strictEqual(oddsSummary.timeUpUnits, 36)
    assert.strictEqual(oddsSummary.koUnits, 36)
    assert.strictEqual(oddsSummary.clippedUnits, 36)
    assert.strictEqual(oddsSummary.totalUnits, OddsTotalBranchUnits)

    const colorValidTrace = traceWith("settled", 29, [
      "b=R2",
      "c=R3",
      "d=R2",
      "e=R1",
      "f=R1",
      "g=R2",
      "h=R1",
      "i=R2",
      "j=R2",
      "k=R3",
      "l=R1",
      "m=R1",
      "n=R2",
    ])

    const colorClashTrace = traceWith("settled", 0, ["b!=R1"])

    const colorClipTrace = traceWith("clipped", 14, [
      "b=R3",
      "c=R2",
      "d=R3",
      "e=R1",
      "f=R1",
      "g=R3",
      "h=R1",
      "i=R2",
      "j=R2",
      "k=R1",
      "l=R3",
      "m=R3",
      "n=R2",
    ])

    assert.isTrue(isColorValid(colorValidTrace))
    assert.isTrue(isColorConflict(colorClashTrace))
    assert.isTrue(isColorClipped(colorClipTrace))
    assert.deepStrictEqual(parseColorTrace(colorClashTrace).conflictNeighbors, ["a"])
    assert.strictEqual(parseColorTrace(colorValidTrace).regs.n, "R2")

    assert.strictEqual(ColorNodeOrder.length, 14)
    assert.strictEqual(ColorGraphNodes.length, 14)
    assert.strictEqual(ColorGraphEdges.length, 26)

    const nodeById = new Map(ColorGraphNodes.map((n) => [n.id, n]))

    for (let i = 0; i < ColorGraphEdges.length; i += 1) {
      const e1 = ColorGraphEdges[i]

      if (e1 === undefined) {
        continue
      }

      for (let j = i + 1; j < ColorGraphEdges.length; j += 1) {
        const e2 = ColorGraphEdges[j]

        if (e2 === undefined) {
          continue
        }

        if (e1[0] === e2[0] || e1[0] === e2[1] || e1[1] === e2[0] || e1[1] === e2[1]) {
          continue
        }

        const p1 = nodeById.get(e1[0])
        const p2 = nodeById.get(e1[1])
        const p3 = nodeById.get(e2[0])
        const p4 = nodeById.get(e2[1])

        if (p1 !== undefined && p2 !== undefined && p3 !== undefined && p4 !== undefined) {
          const intersects = ccw(p1, p3, p4) !== ccw(p2, p3, p4) && ccw(p1, p2, p3) !== ccw(p1, p2, p4)
          assert.isFalse(intersects, `crossing ${e1.join("-")} x ${e2.join("-")}`)
        }
      }
    }

    const tapLines = highlightTypeScript(
      "const x = Color.pick(regs)\nColor.paint(step, budget)\nk.resume(x)\nk.abort(r)"
    )

    assert.strictEqual(tapTextOf(tapLines[0], "primary"), "Color.pick")
    assert.strictEqual(tapTextOf(tapLines[1], "middleware"), "Color.paint")
    assert.strictEqual(tapTextOf(tapLines[2], "primary"), "k.resume")
    assert.strictEqual(tapTextOf(tapLines[3], "middleware"), "k.abort")

    assert.strictEqual(formatBudgetValue("maze", 70), "70⚡")
    assert.strictEqual(formatBudgetValue("race", -20), "-$20")
    assert.strictEqual(formatBudgetValue("race", 40), "$40")
    assert.strictEqual(formatBudgetValue("odds", 24), "24 HP")
    assert.strictEqual(formatBudgetValue("color", 29), "29 pt")
  })

  it("describes every handler mode cleanly with zero banned jargon", () => {
    const summaries = programIds.flatMap((programId) =>
      handlerKinds.flatMap((handler) =>
        biases.map((singleBias) => handlerModeSummary({ programId, handler, samples: 24, singleBias }))
      )
    )

    for (const summary of summaries) {
      assert.notMatch(summary, /p99|geqo|genetic|greedy|effscript/iu, summary)
    }

    assert.strictEqual(programSpecs.odds.scopeTitle, "5e / d20 ODDS SCOPE")
    assert.strictEqual(
      handlerModeSummary({ programId: "odds", handler: "branchAll", samples: 24, singleBias: "low" }),
      "Every 5e / d20 + d6 encounter"
    )
    assert.strictEqual(
      handlerModeSummary({ programId: "maze", handler: "monteCarlo", samples: 24, singleBias: "low" }),
      "24 seeded random maze walks"
    )
    assert.strictEqual(
      handlerModeSummary({ programId: "odds", handler: "monteCarlo", samples: 32, singleBias: "low" }),
      "32 seeded random 5e / d20 encounters"
    )

    for (const summary of summaries) {
      assert.notInclude(summary, "D&D", summary)
    }

    assert.strictEqual(
      handlerModeSummary({ programId: "odds", handler: "singleRun", samples: 24, singleBias: "high" }),
      "1 nat-20 strike"
    )
    assert.strictEqual(
      handlerModeSummary({ programId: "color", handler: "branchAll", samples: 24, singleBias: "low" }),
      "Every Color.pick register assignment"
    )
    assert.deepStrictEqual(
      programIds.map((programId) => [singleBiasLabel(programId, "low"), singleBiasLabel(programId, "high")]),
      [
        ["south-first", "east-first"],
        ["A-first", "B-first"],
        ["nat-1", "nat-20"],
        ["R1-first", "R3-first"],
      ]
    )
  })

  it("shows the selected frontier and the actual middleware stack for every A* program", () => {
    for (const programId of programIds) {
      const spec = programSpecs[programId]

      const options = {
        programId,
        branchMode: "astar",
        activeHandler: "branchAll",
        budgetLimit: 40,
        samples: 24,
        singleBias: "first",
      } as const

      assert.strictEqual(
        handlerExpression({ ...options, wiring: defaultWiring, traceScope: true }),
        `Fx.use(aStar).use(budgetCap(40)).use(trace()).run(${spec.fnName})`
      )
      assert.strictEqual(
        handlerExpression({ ...options, wiring: repatchHandler("monteCarlo", false), traceScope: false }),
        `Fx.use(monteCarlo(24)).run(${spec.fnName})`
      )
      assert.include(formatHandlerSnippet("cap", handlerSources.cap, options), "Fx.use(aStar)")

      for (const capActive of [true, false]) {
        for (const traceScope of [true, false]) {
          const code = formatHandlerSnippet("branch", handlerSources.aStar, { ...options, capActive, traceScope })
          assert.include(code, `const aStar = Fx.handler(${spec.effectName}, {`)
          assert.include(code, `  ${spec.recordMethod}: `)
          assert.include(code, `.run(${spec.fnName})`)
          assert.strictEqual(code.includes(".use(budgetCap(40))"), capActive)
          assert.strictEqual(code.includes(".use(trace())"), traceScope)
          assert.include(code, "Fx.use(aStar)")
          assert.include(code, "popMin()")
          assert.include(code, "k.resume(choice)")
          assert.isAtLeast(code.split("\n").length, 20)
          assert.isAtMost(code.split("\n").length, 26)

          for (const line of code.split("\n")) {
            assert.isAtMost(line.length, 48, line)
          }

          if (programId === "odds") {
            assert.include(code, "d20: (k) => enqueue(d20Sides, k)")
            assert.include(code, "d6: (k) => enqueue(d6Sides, k)")
          } else {
            assert.include(code, `${spec.forkMethod}: enqueue`)
          }
        }
      }
    }
  })

  it("keeps both host examples in sync with the wiring and inside the CRT", () => {
    const settings = [
      ["branchAll", "all", "step"],
      ["branchAll", "astar", "step"],
      ["monteCarlo", "all", "step"],
      ["singleRun", "all", "step"],
      ["singleRun", "all", "first"],
      ["singleRun", "all", "random"],
      ["singleRun", "all", "high"],
    ] as const

    for (const programId of programIds) {
      for (const [handler, branchMode, singleBias] of settings) {
        for (const hostStyle of ["plain", "effect"] as const) {
          for (const cap of [true, false]) {
            const options = {
              hostStyle,
              programId,
              wiring: repatchHandler(handler, cap),
              branchMode,
              samples: MaxSamples,
              budgetLimit: 83,
              singleBias,
              stepDepth: 12,
              traceScope: true,
            }

            const code = formatHostSnippet(options)
            const { fnName } = programSpecs[programId]
            assert.include(code, "Host.fn")
            assert.notInclude(code, `${fnName}: Host.fn`)
            assert.include(code.replaceAll(/\s+/gu, ""), handlerExpression(options))
            assert.strictEqual(code.includes("budgetCap"), cap)

            if (hostStyle === "effect") {
              assert.include(code, "extends Context.Service<")
              assert.include(code, "Effect.Effect<number>")
              assert.notInclude(code, "Promise")
              assert.notInclude(code, "await")
            } else {
              assert.include(code, "await runtime.run")
              assert.notInclude(code, "forkscript/effect")
            }

            const lines = code.split("\n")
            assert.isAtMost(lines.length, 22)

            for (const line of lines) {
              assert.isAtMost(line.length, 54, line)
            }
          }
        }
      }
    }
  })

  it("renders self-contained handler tabs for every program", () => {
    for (const programId of programIds) {
      const spec = programSpecs[programId]

      for (const tab of handlerTabs) {
        for (const capActive of [false, true]) {
          const snippet = formatHandlerSnippet(tab, handlerSources[tab], {
            programId,
            budgetLimit: 55,
            samples: 48,
            singleBias: "high",
            capActive,
            activeHandler: "monteCarlo",
          })

          const label = `${programId}/${tab}/cap=${String(capActive)}`

          const expectedApi = tab === "cap" ? `Fx.handler(${spec.effectName}, {` : `Fx.collector(${spec.effectName}, {`

          assert.include(snippet, expectedApi, label)
          assert.notInclude(snippet, "Effect.", label)
          assert.notInclude(snippet, "Handlers.", label)
          assert.notInclude(snippet, "() => ({", label)
          assert.include(snippet, "\n\n", label)
          assert.include(snippet, `run(${spec.fnName})`, label)
          assert.notInclude(snippet, "forks.value", label)

          for (const line of snippet.split("\n")) {
            assert.isAtMost(line.length, 64, `${label}: ${line}`)
          }

          if (capActive) {
            assert.include(snippet, ".use(budgetCap(55))", label)
          } else {
            assert.notInclude(snippet, ".use(budgetCap(", label)

            if (tab === "cap") {
              assert.include(snippet, `Fx.use(monteCarlo(48))\n  .run(${spec.fnName})`, label)
            } else {
              assert.notInclude(snippet, "budgetCap(", label)
            }
          }

          if (tab !== "cap") {
            if (programId === "odds") {
              assert.include(snippet, "d20: (k) =>", label)
              assert.include(snippet, "d6: (k) =>", label)
            } else {
              assert.include(snippet, `${spec.forkMethod}: (choices, k) => {`, label)
            }
          }
        }
      }

      const monte = formatHandlerSnippet("mc", handlerSources.mc, {
        programId,
        budgetLimit: 55,
        samples: 48,
        singleBias: "low",
      })

      assert.include(monte, observationClause[programId], programId)
      assert.include(monte, "monteCarlo(48)", programId)
      assert.include(monte, "if (!first)", programId)

      const capUnplugged = formatHandlerSnippet("cap", handlerSources.cap, {
        programId,
        budgetLimit: 55,
        samples: 24,
        singleBias: "low",
        capActive: false,
        activeHandler: null,
        wiringStatus: "unpatched",
      })

      assert.notInclude(capUnplugged, "branchAll")
      assert.include(capUnplugged, `unpatched(${spec.fnName})`)

      for (const mode of ["step", "first", "random"] as const) {
        const singleSnippet = formatHandlerSnippet("single", handlerSources.single, {
          programId,
          budgetLimit: 40,
          samples: 24,
          singleBias: mode,
          stepDepth: mode === "step" ? 2 : 0,
          capActive: true,
        })

        for (const line of singleSnippet.split("\n")) {
          assert.isAtMost(line.length, 64, `${programId}/single/${mode}: ${line}`)
        }

        if (mode === "step") {
          assert.include(singleSnippet, 'k.abort("await_choice")', programId)
          assert.include(singleSnippet, "singleStep(2)", programId)
        } else {
          assert.include(singleSnippet, `singleRun("${mode}")`, programId)
        }

        const tracedSingle = formatHandlerSnippet("single", handlerSources.single, {
          programId,
          budgetLimit: 40,
          samples: 24,
          singleBias: mode,
          stepDepth: mode === "step" ? 2 : 0,
          capActive: true,
          traceScope: true,
        })

        assert.include(tracedSingle, `.use(budgetCap(40)).use(trace()).run(${spec.fnName})`, `${programId}/${mode}`)

        for (const line of tracedSingle.split("\n")) {
          assert.isAtMost(line.length, 64, `${programId}/single/${mode}/traced: ${line}`)
        }
      }

      for (const capActive of [false, true]) {
        const tracedCap = formatHandlerSnippet("cap", handlerSources.cap, {
          programId,
          budgetLimit: 40,
          samples: 24,
          singleBias: "step",
          capActive,
          traceScope: true,
          activeHandler: "branchAll",
        })

        const expectedTail = capActive
          ? `.use(budgetCap(40)).use(trace()).run(${spec.fnName})`
          : `.use(trace()).run(${spec.fnName})`

        assert.include(tracedCap, expectedTail, `${programId}/cap/traced=${String(capActive)}`)

        for (const line of tracedCap.split("\n")) {
          assert.isAtMost(line.length, 64, `${programId}/cap/traced: ${line}`)
        }
      }
    }
  })

  it("guards STEP choice submission against rapid double-click duplicate depth races", () => {
    const singleWiring = repatchHandler("singleRun", true)
    let choices: readonly number[] = []

    const first = applyGuardedStepChoice({
      wiring: singleWiring,
      singleBias: "step",
      stepChoices: choices,
      choiceIndex: 0,
      expectedDepth: 0,
    })

    assert.deepStrictEqual(first, [0])

    if (first !== null) {
      choices = first
    }

    const duplicateClick = applyGuardedStepChoice({
      wiring: singleWiring,
      singleBias: "step",
      stepChoices: choices,
      choiceIndex: 0,
      expectedDepth: 0,
    })

    assert.isNull(duplicateClick)
    assert.deepStrictEqual(choices, [0])

    const wrongMode = applyGuardedStepChoice({
      wiring: singleWiring,
      singleBias: "first",
      stepChoices: [],
      choiceIndex: 0,
      expectedDepth: 0,
    })

    assert.isNull(wrongMode)

    const wrongHandler = applyGuardedStepChoice({
      wiring: defaultWiring,
      singleBias: "step",
      stepChoices: [],
      choiceIndex: 0,
      expectedDepth: 0,
    })

    assert.isNull(wrongHandler)

    const afterSingleRewind = choices.slice(0, -1)
    assert.deepStrictEqual(afterSingleRewind, [])
  })

  it("narrows dirty-region atlas painting to only the affected widgets", () => {
    const base: PanelAtlasState = {
      layout: LandscapeLayout,
      programId: "maze",
      wiring: defaultWiring,
      budgetLimit: 40,
      samples: 24,
      singleBias: "step",
      traceScope: true,
      audioEnabled: true,
      guideOpen: false,
      mobileCodeOpen: false,
      run: null,
    }

    const widgetsFor = (next: PanelAtlasState) => {
      const dirty = panelAtlasDirtyRects(base, next)
      assert.isNotNull(dirty)

      return dirty === null ? [] : panelAtlasWidgetsForRects(next.layout, dirty)
    }

    assert.deepStrictEqual(widgetsFor({ ...base, budgetLimit: 41 }), ["cap", "pipeline"])
    assert.deepStrictEqual(widgetsFor({ ...base, samples: 28 }), ["mc", "pipeline"])
    assert.deepStrictEqual(widgetsFor({ ...base, branchMode: "astar" }), ["branch", "pipeline"])
    assert.deepStrictEqual(widgetsFor({ ...base, singleBias: "first" }), ["single", "pipeline"])

    const portraitBase: PanelAtlasState = { ...base, layout: PortraitLayout }
    const portraitCapDirty = panelAtlasDirtyRects(portraitBase, { ...portraitBase, budgetLimit: 41 })
    assert.isNotNull(portraitCapDirty)

    if (portraitCapDirty !== null) {
      assert.deepStrictEqual(panelAtlasWidgetsForRects(PortraitLayout, portraitCapDirty), ["cap", "pipeline"])
    }
  })

  it.effect("steps, pauses, and rewinds 01 MAZE and 02 RACE live continuations", () =>
    Effect.gen(function* verifyMazeAndRaceStep() {
      const decode = Schema.decodeUnknownEffect(PatchRunResultSchema)

      const execStep = (programId: "maze" | "race", stepChoices: readonly number[]) =>
        makeGuestRuntime({ timeout: "5 seconds", maxOutputBytes: 1024 * 1024 })
          .execute(patchbayProgram, {
            bindings: {
              config: {
                programId,
                handler: "singleRun",
                middleware: "none",
                budgetLimit: 0,
                samples: 24,
                seed: 42,
                singleBias: "step",
                stepChoices: [...stepChoices],
                traceScope: false,
              },
            },
          })
          .pipe(Effect.flatMap(decode))

      const maze0 = yield* execStep("maze", [])
      assert.strictEqual(maze0.traces[0]?.status, "paused")
      assert.strictEqual(maze0.pendingStep?.focusTarget, "A1")
      assert.deepStrictEqual(
        maze0.pendingStep?.choices.map((c) => c.label),
        ["A2", "B1"]
      )

      const maze1 = yield* execStep("maze", [1])
      assert.strictEqual(maze1.traces[0]?.status, "paused")
      assert.strictEqual(maze1.traces[0]?.balance, 95)
      assert.strictEqual(maze1.pendingStep?.focusTarget, "B1")
      assert.deepStrictEqual(
        maze1.pendingStep?.choices.map((c) => c.label),
        ["B2", "C1"]
      )

      const mazeDone = yield* execStep("maze", [1, 0, 0, 0, 1, 0])
      assert.strictEqual(mazeDone.traces[0]?.status, "settled")
      assert.strictEqual(mazeDone.traces[0]?.balance, 70)
      assert.isNull(mazeDone.pendingStep)

      const race0 = yield* execStep("race", [])
      assert.strictEqual(race0.traces[0]?.status, "paused")
      assert.deepStrictEqual(
        race0.pendingStep?.choices.map((c) => `${c.label}:${c.detail}`),
        ["TX A:read", "TX B:read"]
      )

      const raceOversell = yield* execStep("race", [0, 1, 0, 1, 0, 0])
      assert.strictEqual(raceOversell.traces[0]?.status, "settled")
      assert.strictEqual(raceOversell.traces[0]?.balance, -20)
      assert.isNull(raceOversell.pendingStep)

      const raceSafe = yield* execStep("race", [0, 0, 0, 0, 0])
      assert.strictEqual(raceSafe.traces[0]?.status, "settled")
      assert.strictEqual(raceSafe.traces[0]?.balance, 40)
    })
  )

  it.effect("steps, pauses, and rewinds 03 ODDS and 04 COLOR live continuations", () =>
    Effect.gen(function* verifyOddsAndColorStep() {
      const decode = Schema.decodeUnknownEffect(PatchRunResultSchema)

      const execStep = (programId: "odds" | "color", stepChoices: readonly number[]) =>
        makeGuestRuntime({ timeout: "5 seconds", maxOutputBytes: 1024 * 1024 })
          .execute(patchbayProgram, {
            bindings: {
              config: {
                programId,
                handler: "singleRun",
                middleware: "none",
                budgetLimit: 0,
                samples: 24,
                seed: 42,
                singleBias: "step",
                stepChoices: [...stepChoices],
                traceScope: false,
              },
            },
          })
          .pipe(Effect.flatMap(decode))

      const odds0 = yield* execStep("odds", [])
      assert.strictEqual(odds0.pendingStep?.effectCall, "Dice.d20()")

      const oddsCrit = yield* execStep("odds", [19])
      assert.strictEqual(oddsCrit.pendingStep?.effectCall, "Dice.d6()")
      assert.strictEqual(oddsCrit.pendingStep?.focusTarget, "d6-1")

      const oddsCrit2 = yield* execStep("odds", [19, 5])
      assert.strictEqual(oddsCrit2.pendingStep?.focusTarget, "d6-2")

      const oddsSlain = yield* execStep("odds", [19, 5, 5])
      assert.strictEqual(oddsSlain.traces[0]?.status, "settled")
      assert.strictEqual(oddsSlain.traces[0]?.balance, 24)
      assert.isNull(oddsSlain.pendingStep)

      const color0 = yield* execStep("color", [])
      assert.strictEqual(color0.pendingStep?.focusTarget, "b")

      const colorClash = yield* execStep("color", [0])
      assert.strictEqual(colorClash.traces[0]?.status, "settled")
      assert.strictEqual(colorClash.traces[0]?.balance, 0)
      assert.isNull(colorClash.pendingStep)

      const colorOk = yield* execStep("color", [1])
      assert.strictEqual(colorOk.traces[0]?.status, "paused")
      assert.strictEqual(colorOk.traces[0]?.balance, 94)
      assert.strictEqual(colorOk.pendingStep?.focusTarget, "c")
    })
  )

  it("exposes valid normalized hit zones across all 4 Sharpie Post-it notes", () => {
    assert.strictEqual(PostitNoteCount, 4)

    const allHrefs: string[] = []

    for (let i = 0; i < PostitNoteCount; i += 1) {
      const zones = getPostitHitZones(i)
      assert.isAbove(zones.length, 1)
      assert.isTrue(zones.some((z) => z.kind === "peel"))

      for (const z of zones) {
        assert.isAtLeast(z.u0, 0)
        assert.isAtMost(z.u1, 1)
        assert.isAbove(z.u1, z.u0)
        assert.isAtLeast(z.v0, 0)
        assert.isAtMost(z.v1, 1)
        assert.isAbove(z.v1, z.v0)

        if (z.kind === "link") {
          assert.isDefined(z.href)

          if (z.href !== undefined) {
            allHrefs.push(z.href)
          }
        }
      }
    }

    assert.isTrue(getPostitHitZones(0).some((z) => z.kind === "copy-npm"))
    assert.isTrue(getPostitHitZones(0).some((z) => z.kind === "copy-cargo"))
    assert.include(allHrefs, "https://github.com/sbking/forkscript")
    assert.include(allHrefs, "https://www.npmjs.com/package/forkscript")
    assert.include(allHrefs, "https://crates.io/crates/forkscript")
    assert.include(allHrefs, "https://github.com/sbking/forkscript/blob/main/interpreter-support.md")
    assert.include(allHrefs, "https://github.com/anomalyco/psychoscript")
    assert.notInclude(allHrefs, "https://anoma.ly")
  })
})
