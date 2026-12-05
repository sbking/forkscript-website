/**
 * The solver end to end in the ForkScript VM: every sheet's own generator at the default seed backtracks, then
 * verifies; every impossible switch is proved unsatisfiable by exhausting the worlds, and a search that only sampled
 * its options never claims a proof; edited generators run in a scope of their own under the same handler, with their
 * errors pointed at a line of the edit, and never prove a plate impossible. The host's verifier rejects a forged
 * plate. Then invariants over seeds and over every combination of the constraint switches.
 */
import { assert, describe, layer } from "@effect/vitest"
import { Effect, Schema } from "effect"

import {
  backtrackLog,
  captionOf,
  conflictCount,
  conflictGroups,
  enclosingReason,
  lastStep,
  reasonGroup,
  stepView,
} from "#domain/Replay"
import { type Constraints, defaultConstraints, defaultSeed, sheetIds, type SheetId, sheets } from "#domain/Sheet"
import { maxNodes, proofKind, type Snapshot, type SolveReport, type SolveRequest } from "#domain/Solve"
import { hopsOf, verify } from "#domain/Verify"

import { SolverClient } from "../src/services/SolverClient.ts"
import { generatorCode } from "../src/services/SolverEngine.ts"

const impossibleKey = (sheet: SheetId) => sheets[sheet].constraints.find((spec) => spec.impossible)!.key

const requestOf = (sheet: SheetId, overrides: Partial<SolveRequest> = {}): SolveRequest => ({
  sheet,
  seed: defaultSeed,
  constraints: defaultConstraints(sheet),
  code: null,
  ...overrides,
})

const impossibleRequest = (sheet: SheetId, seed = defaultSeed): SolveRequest =>
  requestOf(sheet, { seed, constraints: { ...defaultConstraints(sheet), [impossibleKey(sheet)]: true } })

const solve = (request: SolveRequest) =>
  Effect.gen(function* () {
    const solver = yield* SolverClient
    return yield* solver.solve(request)
  })

/**
 * A hand-drawn 10 × 8 PCB plate: each net a straight trace along its own row (A on row 1, B on 2, C on 3, D on 7, E on
 * 8), the central keep-out filled. `routes` replaces a net's polyline; `paint` writes cells over the board.
 */
const pcbPlate = (
  routes: Readonly<Record<string, ReadonlyArray<number>>> = {},
  paint: Readonly<Record<number, string>> = {}
): Snapshot => {
  const rows: Readonly<Record<string, number>> = { A: 0, B: 1, C: 2, D: 6, E: 7 }
  const cells = Array.from({ length: 80 }, () => ".")
  for (const cell of [34, 35, 44, 45]) cells[cell] = "#"
  const marks: Record<string, number> = {}
  const paths = "ABCDE".split("").map((net) => {
    const path = routes[net] ?? [0, 1, 2, 3, 4, 5].map((x) => rows[net]! * 10 + x)
    path.forEach((cell, index) => {
      if (index > 0 && index < path.length - 1) cells[cell] = net
    })
    cells[path[0]!] = net.toLowerCase()
    cells[path[path.length - 1]!] = net.toLowerCase()
    marks[`${net}1`] = path[0]!
    marks[`${net}2`] = path[path.length - 1]!
    return [...path]
  })
  for (const [cell, char] of Object.entries(paint)) cells[Number(cell)] = char
  return { cells: cells.join(""), paths, marks }
}

const failing = (verification: { readonly checks: ReadonlyArray<{ readonly label: string; readonly ok: boolean }> }) =>
  verification.checks.filter((check) => !check.ok).map((check) => check.label)

/** The fastest of three runs, so a busy test machine doesn't decide a timing check. */
const fastest = (request: SolveRequest) =>
  Effect.map(
    Effect.forEach([0, 1, 2], () => solve(request)),
    (reports) => reports.reduce((best, report) => (report.elapsedMs < best.elapsedMs ? report : best))
  )

/** What every finished search must say about itself, whatever it found. */
const assertBookkeeping = (report: SolveReport) => {
  const kinds = report.events.map((event) => event.k)
  assert.isAtMost(report.nodes, maxNodes)
  assert.strictEqual(report.forks, report.nodes)
  assert.strictEqual(kinds.filter((kind) => kind === "rewind").length, report.backtracks)
  assert.strictEqual(kinds.filter((kind) => kind === "decide").length, report.nodes)
  assert.isAtLeast(report.undone, 0)
  for (const event of report.events) assert.isBelow(event.s, report.snaps.length)
  assert.isBelow(report.final, report.snaps.length)
  const ending = kinds.at(-1)
  assert.strictEqual(
    ending,
    report.status === "solved" ? "solved" : report.status === "unsatisfiable" ? "exhausted" : "budget"
  )
  assert.strictEqual(report.exhausted, report.status === "unsatisfiable")
  if (report.status !== "unsatisfiable") assert.strictEqual(report.complete, report.status === "solved")
  // A search that didn't solve ends on the board its live world held: after an exhausted search, the board before its
  // first choice, never a branch a rewind discarded.
  const first = report.events[0]
  if (report.status === "unsatisfiable" && first?.k === "decide") assert.strictEqual(report.final, first.s)
  // A conflict explains one rewind: the one right after it. A rewind with no conflict of its own closes a choice
  // whose every sub-option rewound first, and says so instead of borrowing an older conflict.
  const entries = backtrackLog(report)
  for (const entry of entries) {
    assert.strictEqual(report.events[entry.rewind]?.k, "rewind")
    if (entry.reason === enclosingReason) {
      assert.strictEqual(entry.step, entry.rewind)
      assert.strictEqual(report.events[entry.rewind - 1]?.k, "rewind")
    } else {
      assert.strictEqual(entry.step, entry.rewind - 1)
      assert.strictEqual(report.events[entry.step]?.k, "fail")
    }
  }
  assert.strictEqual(
    new Set(entries.map((entry) => entry.step)).size,
    entries.length,
    "no conflict explains two rewinds"
  )
  // The conflict total is the heatmap's.
  assert.strictEqual(
    conflictCount(report),
    Object.values(report.heat).reduce((sum, count) => sum + count, 0)
  )
  // Only a complete search of a sheet's own generator proves anything, and it says how.
  assert.strictEqual(
    proofKind(report),
    report.status === "unsatisfiable" && report.complete && !report.custom
      ? report.sampled
        ? "contradiction"
        : "exhausted"
      : "none"
  )
  // The replay's last step is the plate the search ended on.
  assert.deepStrictEqual(stepView(report, lastStep(report)).snapshot, report.snaps[report.final])
}

/** How each sheet's impossible switch is proved at the default seed. */
const expectedProof: Readonly<Record<SheetId, "exhausted" | "contradiction">> = {
  dungeon: "exhausted",
  wfc: "contradiction",
  pcb: "contradiction",
  roster: "exhausted",
}

layer(SolverClient.layerInline, { timeout: "120 seconds", excludeTestServices: true })("Solver", (it) => {
  describe("each sheet's own generator at the default seed", () => {
    for (const sheet of sheetIds) {
      it.effect(`${sheets[sheet].number} ${sheets[sheet].tab}: backtracks, then solves a plate the host verifies`, () =>
        Effect.gen(function* () {
          const report = yield* fastest(requestOf(sheet))
          assertBookkeeping(report)
          assert.strictEqual(report.status, "solved")
          assert.isFalse(report.custom)
          assert.isAbove(report.backtracks, 0, "the default seed has to rewind at least once")
          assert.isAbove(report.undone, 0)
          assert.isTrue(report.verification.ok, JSON.stringify(report.verification.checks))
          assert.isAbove(report.verification.checks.length, 1)
          assert.isNotNull(report.caption)
          assert.isBelow(report.elapsedMs, 150)
          assert.strictEqual(proofKind(report), "none")
        })
      )

      it.effect(`${sheets[sheet].number} ${sheets[sheet].tab}: the impossible switch is proved impossible`, () =>
        Effect.gen(function* () {
          const report = yield* fastest(impossibleRequest(sheet))
          assertBookkeeping(report)
          assert.strictEqual(report.status, "unsatisfiable")
          assert.isTrue(report.exhausted)
          assert.isTrue(report.complete, "an impossible switch is a proof, not a sample")
          // Dungeon and roster test every branch; pipes and circuit sample a choice, so they prove a contradiction.
          assert.strictEqual(proofKind(report), expectedProof[sheet])
          assert.strictEqual(report.sampled, expectedProof[sheet] === "contradiction")
          assert.match(
            captionOf(report, stepView(report, lastStep(report))),
            /^∎ Impossible under these constraints — \d+ automatic rewinds\.$/
          )
          assert.isBelow(report.nodes, maxNodes, "exhausted every world inside the budget")
          assert.isAbove(report.backtracks, 0)
          assert.isFalse(report.verification.ok)
          assert.isBelow(report.elapsedMs, 100)
        })
      )
    }
  })

  describe("why the search rewound", () => {
    it.effect("groups failure reasons without the coordinates, shifts and names that differ between dead ends", () =>
      Effect.sync(() => {
        // Sentence case, the plate's entities in capitals.
        assert.strictEqual(reasonGroup("no corridor reaches GATE H6"), "No corridor reaches GATE")
        assert.strictEqual(reasonGroup("VAULT E6 walled off"), "VAULT walled off")
        assert.strictEqual(reasonGroup("KEY E6 walled off"), "KEY walled off")
        assert.strictEqual(reasonGroup("no bend on the way to VAULT"), "No bend on the way to VAULT")
        assert.strictEqual(reasonGroup("KEY C3 lies past the GATE"), "KEY lies past the GATE")
        assert.strictEqual(reasonGroup("sealed hall: no way past H3"), "Sealed hall: no way past the GATE")
        assert.strictEqual(reasonGroup("path 12 moves, under 14"), "Path shorter than 14 moves")
        assert.strictEqual(reasonGroup("no tile fits C4 by C3"), "No tile fits")
        assert.strictEqual(reasonGroup("pipe joint C3|C4 doesn't meet"), "Pipe joint doesn't meet")
        assert.strictEqual(reasonGroup("flow cut after D5: outlet dry"), "Flow cut: outlet dry")
        assert.strictEqual(reasonGroup("3 dry pipes loop by B2"), "Dry pipes loop")
        assert.strictEqual(reasonGroup("net A blocked north: B2 → H2"), "North detour blocked")
        assert.strictEqual(reasonGroup("net E blocked via: B6 → J6"), "Via route blocked")
        assert.strictEqual(reasonGroup("net E can't cross net A: H1 → H8"), "Net E can't cross net A")
        assert.strictEqual(reasonGroup("Tue Night: no ICU crew (Nurse Okafor out)"), "No ICU crew")
        assert.strictEqual(reasonGroup("lookahead · Wed Day: no LEAD crew (Dr. Chen out)"), "No LEAD crew next shift")
      })
    )

    for (const sheet of sheetIds) {
      it.effect(
        `${sheets[sheet].number} ${sheets[sheet].tab}: at most five groups, every conflict counted once, each jumping to a conflict`,
        () =>
          Effect.gen(function* () {
            const report = yield* solve(requestOf(sheet))
            const groups = conflictGroups(report)
            assert.isAtMost(groups.length, 5)
            assert.isAtLeast(groups.length, 1)
            assert.strictEqual(
              groups.reduce((sum, group) => sum + group.count, 0),
              conflictCount(report)
            )
            for (const [index, group] of groups.entries()) {
              assert.strictEqual(report.events[group.step]?.k, "fail", group.label)
              // Most first; a closing "other dead ends" row gathers the rarest reasons, whatever their total.
              const other = index === groups.length - 1 && group.label.endsWith("other reasons")
              if (index > 0 && !other) assert.isAtMost(group.count, groups[index - 1]!.count)
              assert.notMatch(group.label, /\b[A-P](?:1[0-6]|[1-9])\b/, "no coordinate left in a group's label")
            }
          })
      )
    }
  })

  describe("what the default seed's plates say", () => {
    it.effect(
      "dungeon seed 58: 169 rewinds, 95 caused by a conflict, 74 closing a choice whose sub-options all failed",
      () =>
        Effect.gen(function* () {
          const report = yield* solve(requestOf("dungeon"))
          const entries = backtrackLog(report)
          assert.strictEqual(entries.length, 169)
          assert.strictEqual(conflictCount(report), 95)
          assert.strictEqual(entries.filter((entry) => entry.reason !== enclosingReason).length, 95)
          assert.strictEqual(entries.filter((entry) => entry.reason === enclosingReason).length, 74)
          // The path's length is in moves: 26 cells walked is 25 moves.
          assert.match(report.caption ?? "", /^25 moves · key\u00A0[A-K]\d · gate\u00A0[A-K]\d$/)
          assert.strictEqual(report.snaps[report.final]!.paths[0]!.length - 1, 25)
        })
    )

    it.effect("roster: fourteen shifts staffed by two people each", () =>
      Effect.gen(function* () {
        const report = yield* solve(requestOf("roster"))
        assert.match(report.caption ?? "", /^14 shifts staffed \(28 assignments\) · \d max each$/)
      })
    )

    it.effect("roster with Full Lead + ICU Coverage off never blames a LEAD or ICU crew: it says who is short", () =>
      Effect.gen(function* () {
        const constraints = { noBackToBack: true, leadIcuCoverage: false, restAfterNight: true, capOneShift: true }
        const report = yield* solve(requestOf("roster", { constraints }))
        const reasons = report.events.flatMap((event) => (event.k === "fail" ? [event.r] : []))
        assert.isAbove(reasons.length, 0, "capping everyone at one shift runs out of staff")
        for (const reason of reasons) {
          assert.notMatch(reason, /\b(?:LEAD|ICU)\b/, reason)
          assert.include(reason, "fewer than two staff available", reason)
        }
        for (const group of conflictGroups(report)) {
          assert.match(group.label, /^Fewer than two staff available( next shift)?$/, group.label)
        }
      })
    )
  })

  describe("proofs and samples", () => {
    it.effect("dungeon seed 3 finds its verified route instead of starving on a two-room sample", () =>
      Effect.gen(function* () {
        const report = yield* solve(requestOf("dungeon", { seed: 3 }))
        assertBookkeeping(report)
        assert.strictEqual(report.status, "solved")
        assert.isTrue(report.verification.ok, JSON.stringify(report.verification.checks))
      })
    )

    it.effect("a search that exhausts a heuristic sample says so, and never claims a proof", () =>
      Effect.gen(function* () {
        // PCB routes are a sample of route shapes; some seeds exhaust it.
        let sampled: SolveReport | undefined
        for (let seed = 1; seed <= 120 && sampled === undefined; seed++) {
          const report = yield* solve(requestOf("pcb", { seed }))
          if (report.status === "unsatisfiable") sampled = report
        }
        assert.isDefined(sampled, "a PCB seed in 1–120 exhausts its sample")
        assertBookkeeping(sampled!)
        assert.isTrue(sampled!.exhausted)
        assert.isFalse(sampled!.complete)
        const caption = captionOf(sampled!, stepView(sampled!, lastStep(sampled!)))
        assert.strictEqual(
          caption,
          `∅ NO SOLUTION IN SAMPLE: tried ${sampled!.forks} branches · no solution in sample — a wider search may solve it`
        )
        assert.notInclude(caption, "PROVED")
      })
    )

    it.effect("WFC: blocking the inlet is impossible even with the flow switch off", () =>
      Effect.gen(function* () {
        const constraints = { ...defaultConstraints("wfc"), continuousFlow: false, blockInlet: true }
        for (const seed of [defaultSeed, 12, 301]) {
          const report = yield* solve(requestOf("wfc", { seed, constraints }))
          assertBookkeeping(report)
          assert.strictEqual(report.status, "unsatisfiable", `seed ${seed}`)
          assert.isTrue(report.complete)
        }
      })
    )

    it.effect("PCB: Max 1 Via holds per net with Strict Non-Crossing off", () =>
      Effect.gen(function* () {
        const constraints = { ...defaultConstraints("pcb"), strictNonCrossing: false, maxOneVia: true }
        let solved = 0
        for (let seed = 1; seed <= 40; seed++) {
          const report = yield* solve(requestOf("pcb", { seed, constraints }))
          if (report.status !== "solved") continue
          solved++
          assert.isTrue(report.verification.ok, `seed ${seed}: ${JSON.stringify(report.verification.checks)}`)
          const plate = report.snaps[report.final]!
          for (const path of plate.paths) assert.isAtMost(hopsOf(path, sheets.pcb.width).length, 1, `seed ${seed}`)
        }
        assert.isAbove(solved, 20)
      })
    )
  })

  describe("the host verifier", () => {
    it.effect("rejects a forged PCB plate: emptied cells, or paths with no copper under them", () =>
      Effect.gen(function* () {
        const report = yield* solve(requestOf("pcb"))
        const plate = report.snaps[report.final]!
        const constraints = report.constraints
        assert.isTrue(verify("pcb", constraints, plate).ok)
        const emptied = verify("pcb", constraints, { ...plate, cells: "" })
        assert.isFalse(emptied.ok)
        assert.isTrue(emptied.checks.some((check) => check.label === "Plate holds all 80 cells" && !check.ok))
        // The right size, the pads kept, every trace's copper scraped off.
        const scraped = plate.cells.replace(/[A-E*]/g, ".")
        const bare = verify("pcb", constraints, { ...plate, cells: scraped })
        assert.isFalse(bare.ok)
        assert.isTrue(bare.checks.some((check) => check.label === "Every routed cell holds copper" && !check.ok))
        // Copper the paths don't account for, and a via no trace hops: each fails only the stray check, while every
        // routed cell still holds its copper.
        const empty = plate.cells.indexOf(".")
        for (const glyph of ["A", "*"]) {
          const painted = plate.cells.slice(0, empty) + glyph + plate.cells.slice(empty + 1)
          const stray = verify("pcb", constraints, { ...plate, cells: painted })
          assert.isFalse(stray.ok, glyph)
          assert.deepStrictEqual(failing(stray), ["No stray copper or unused vias"], glyph)
          const routed = stray.checks.find((check) => check.label === "Every routed cell holds copper")
          assert.isTrue(routed?.ok, glyph)
        }
      })
    )

    it.effect("checks every step of a PCB route on its own: a leap that shares a real via's midpoint is no hop", () =>
      Effect.gen(function* () {
        const constraints = defaultConstraints("pcb")
        // B hops 11 → 13 over the via at 12: an honest plate.
        const honest = pcbPlate({ B: [11, 13, 14] }, { 12: "*" })
        assert.isTrue(verify("pcb", constraints, honest).ok, JSON.stringify(verify("pcb", constraints, honest).checks))
        // Then leaps 14 → 10, four cells west, whose midpoint is that same via.
        const leap = pcbPlate({ B: [11, 13, 14, 10] }, { 12: "*" })
        assert.deepStrictEqual(failing(verify("pcb", constraints, leap)), ["Every net joins its two pads"])
        // A diagonal two-cell jump in the same route, with that via's midpoint (23 → 1 over 12), is no hop either.
        const around = { A: [50, 51, 52, 53, 54, 55], B: [11, 13, 14, 15, 25, 24, 23], C: [30, 31, 32, 33] }
        const loop = verify("pcb", constraints, pcbPlate(around, { 12: "*" }))
        assert.isTrue(loop.ok, JSON.stringify(loop.checks))
        const diagonal = verify("pcb", constraints, pcbPlate({ ...around, B: [...around.B, 1] }, { 12: "*" }))
        assert.isFalse(diagonal.ok)
        assert.deepStrictEqual(failing(diagonal), ["Every net joins its two pads"])
      })
    )

    it.effect("rejects a PCB net whose two pads coincide, routed out to its own copper and back", () =>
      Effect.gen(function* () {
        const constraints = defaultConstraints("pcb")
        // B1 and B2 both on 11; the route steps onto B copper at 12 and returns. Every other check holds.
        const doubled = pcbPlate({ B: [11, 12, 11] })
        assert.strictEqual(doubled.marks["B1"], doubled.marks["B2"])
        assert.strictEqual(doubled.cells[12], "B")
        const verification = verify("pcb", constraints, doubled)
        assert.isFalse(verification.ok)
        assert.deepStrictEqual(failing(verification), ["Every net joins its two pads"])
      })
    )

    it.effect("Zero-Via Crossover only verifies a board whose A and E pads sit on opposing edges", () =>
      Effect.gen(function* () {
        const constraints = { ...defaultConstraints("pcb"), zeroViaCrossover: true }
        // Five disjoint straight traces, no vias at all: not the impossible plate, whatever its copper says.
        const ordinary = verify("pcb", constraints, pcbPlate())
        assert.isFalse(ordinary.ok)
        assert.deepStrictEqual(failing(ordinary), ["Pads A and E on opposing edges"])
        // The same check is absent without the switch, where the plate verifies.
        assert.isTrue(verify("pcb", defaultConstraints("pcb"), pcbPlate()).ok)
      })
    )

    it.effect("rejects a dungeon plate whose gate cell was overwritten, even with the gate mark on the route", () =>
      Effect.gen(function* () {
        const report = yield* solve(requestOf("dungeon"))
        const plate = report.snaps[report.final]!
        assert.isTrue(verify("dungeon", report.constraints, plate).ok)
        const gate = plate.marks["gate"]!
        assert.strictEqual(plate.cells[gate], "G")
        const cells = plate.cells.split("")
        cells[gate] = "."
        const forged = verify("dungeon", report.constraints, { ...plate, cells: cells.join("") })
        assert.isFalse(forged.ok)
        assert.deepStrictEqual(failing(forged), ["Route passes the LOCKED GATE"])
      })
    )

    it.effect("rejects a dungeon plate whose entry, exit, key or vault cell lost its glyph", () =>
      Effect.gen(function* () {
        const report = yield* solve(requestOf("dungeon"))
        const plate = report.snaps[report.final]!
        assert.isTrue(verify("dungeon", report.constraints, plate).ok)
        // The default switches detour through a vault, so seed 58 draws all four.
        for (const [name, glyph] of [
          ["entry", "E"],
          ["exit", "X"],
          ["key", "K"],
          ["vault", "V"],
        ] as const) {
          const cell = plate.marks[name]
          assert.isDefined(cell, name)
          assert.strictEqual(plate.cells[cell!], glyph, name)
          const cells = plate.cells.split("")
          cells[cell!] = "."
          const forged = verify("dungeon", report.constraints, { ...plate, cells: cells.join("") })
          assert.isFalse(forged.ok, name)
          assert.include(failing(forged), "Entry, exit, key and vault drawn in place", name)
        }
        // A plate asked for a vault has to draw one, even with the mark gone.
        const unmarked = Object.fromEntries(Object.entries(plate.marks).filter(([name]) => name !== "vault"))
        assert.include(
          failing(verify("dungeon", report.constraints, { ...plate, marks: unmarked })),
          "Entry, exit, key and vault drawn in place"
        )
      })
    )

    it.effect(
      "rejects seed 58's dungeon with a second LOCKED GATE drawn at A4, off the route and ahead of the key",
      () =>
        Effect.gen(function* () {
          const report = yield* solve(requestOf("dungeon"))
          assert.strictEqual(report.seed, 58)
          const plate = report.snaps[report.final]!
          assert.isTrue(verify("dungeon", report.constraints, plate).ok)
          const a4 = 3 * sheets.dungeon.width
          assert.strictEqual(plate.cells[a4], ".")
          assert.notStrictEqual(plate.marks["gate"], a4)
          const cells = plate.cells.split("")
          cells[a4] = "G"
          const forged = verify("dungeon", report.constraints, { ...plate, cells: cells.join("") })
          assert.isFalse(forged.ok)
          assert.deepStrictEqual(failing(forged), ["Each landmark drawn once, on its own mark"])
          // Every other landmark glyph drawn a second time, there, fails the same check.
          for (const glyph of ["E", "X", "K", "V"]) {
            cells[a4] = glyph
            const doubled = verify("dungeon", report.constraints, { ...plate, cells: cells.join("") })
            assert.include(failing(doubled), "Each landmark drawn once, on its own mark", glyph)
          }
        })
    )

    it.effect(
      "a Pipes plate drawn with its inlet valve shut says so, and never shows pressure reaching the outlet",
      () =>
        Effect.gen(function* () {
          const constraints = { ...defaultConstraints("wfc"), continuousFlow: false, blockInlet: true }
          const report = yield* solve(requestOf("wfc"))
          const plate = report.snaps[report.final]!
          const inlet = plate.marks["inlet"]!
          const shut: Snapshot = { ...plate, marks: { ...plate.marks, valve: inlet } }
          const verification = verify("wfc", constraints, shut)
          assert.isFalse(verification.ok)
          const byLabel = Object.fromEntries(verification.checks.map((check) => [check.label, check.ok]))
          assert.isTrue(byLabel["Inlet valve shut"], JSON.stringify(verification.checks))
          assert.isFalse(byLabel["Pressure flows inlet → outlet"], JSON.stringify(verification.checks))
          // The same plate with its valve open, or a valve marked off the inlet, doesn't show the inlet shut.
          assert.isFalse(
            verify("wfc", constraints, plate).checks.find((check) => check.label === "Inlet valve shut")!.ok
          )
          const elsewhere: Snapshot = { ...plate, marks: { ...plate.marks, valve: plate.marks["outlet"]! } }
          assert.isFalse(
            verify("wfc", constraints, elsewhere).checks.find((check) => check.label === "Inlet valve shut")!.ok
          )
          // Without the switch, a shut valve drawn on the plate fails too: nobody asked for it.
          assert.include(failing(verify("wfc", { ...constraints, blockInlet: false }, shut)), "Inlet valve open")
        })
    )

    it.effect("an edited Pipes generator that lets flow past its shut inlet solves, but can't verify", () =>
      Effect.gen(function* () {
        const own = generatorCode("wfc")
        const leaky = own.replace("const queue = rules.blockInlet ? [] : [inlet]", "const queue = [inlet]")
        assert.notStrictEqual(leaky, own, "the edit opens the audit past the valve")
        const constraints = { ...defaultConstraints("wfc"), continuousFlow: false, blockInlet: true }
        const report = yield* solve(requestOf("wfc", { code: leaky, constraints }))
        assert.strictEqual(report.status, "solved")
        assert.strictEqual(report.snaps[report.final]!.marks["valve"], report.snaps[report.final]!.marks["inlet"])
        assert.isFalse(report.verification.ok)
        const byLabel = Object.fromEntries(report.verification.checks.map((check) => [check.label, check.ok]))
        assert.isTrue(byLabel["Inlet valve shut"])
        assert.isFalse(byLabel["Pressure flows inlet → outlet"])
      })
    )

    it.effect("a PCB route over another net's copper fails crossing and copper, never stray copper", () =>
      Effect.sync(() => {
        const constraints = defaultConstraints("pcb")
        // B detours north through 1 and 2, which still hold A's copper: A's trace runs there too.
        const crossed = pcbPlate({ B: [10, 11, 1, 2, 12, 13, 14, 15] }, { 1: "A", 2: "A" })
        assert.strictEqual(crossed.cells.slice(0, 3), "aAA")
        const verification = verify("pcb", constraints, crossed)
        assert.isFalse(verification.ok)
        const byLabel = Object.fromEntries(verification.checks.map((check) => [check.label, check.ok]))
        assert.isFalse(byLabel["Nets cross only through vias"], JSON.stringify(verification.checks))
        assert.isFalse(byLabel["Every routed cell holds copper"], JSON.stringify(verification.checks))
        assert.isTrue(byLabel["No stray copper or unused vias"], JSON.stringify(verification.checks))
      })
    )

    it.effect("rejects a PCB pad glyph off its net's pads, and a keep-out drawn outside the centre", () =>
      Effect.sync(() => {
        const constraints = { ...defaultConstraints("pcb"), protectKeepOut: true }
        assert.isTrue(verify("pcb", constraints, pcbPlate()).ok)
        const byLabel = (verification: ReturnType<typeof verify>) =>
          Object.fromEntries(verification.checks.map((check) => [check.label, check.ok]))
        const strayPad = verify("pcb", constraints, pcbPlate({}, { 49: "a" }))
        assert.deepStrictEqual(failing(strayPad), ["No stray pad glyphs"])
        assert.isTrue(byLabel(strayPad)["Every net joins its two pads"])
        const strayKeepOut = verify("pcb", constraints, pcbPlate({}, { 49: "#" }))
        assert.deepStrictEqual(failing(strayKeepOut), ["Keep-out covers exact central 2 × 2"])
        assert.isTrue(byLabel(strayKeepOut)["Central keep-out clear"])
      })
    )

    it.effect("rejects a roster cell holding anything but on duty, off or on leave", () =>
      Effect.gen(function* () {
        const report = yield* solve(requestOf("roster"))
        const plate = report.snaps[report.final]!
        assert.isTrue(verify("roster", report.constraints, plate).ok)
        const off = plate.cells.indexOf("0")
        const cells = plate.cells.split("")
        cells[off] = "z"
        const verification = verify("roster", report.constraints, { ...plate, cells: cells.join("") })
        assert.deepStrictEqual(failing(verification), ["Valid shift cells only"])
        const byLabel = Object.fromEntries(verification.checks.map((check) => [check.label, check.ok]))
        assert.isTrue(byLabel["Every shift has a crew of two"])
      })
    )

    it.effect("rejects a dungeon plate whose vault, visited before the gate, lies east of the gate's column", () =>
      Effect.sync(() => {
        const { height, width } = sheets.dungeon
        const at = (column: string, row: number) => (row - 1) * width + column.charCodeAt(0) - 65
        // Entry A1, along row 1 past the key at C1 to the vault at J1, back west to the gate at H2, east to the
        // exit at K3: 16 moves, the vault reached before the gate, but in the hall beyond it.
        const route = [
          ..."ABCDEFGHIJ".split("").map((column) => at(column, 1)),
          at("J", 2),
          at("I", 2),
          at("H", 2),
          ..."HIJK".split("").map((column) => at(column, 3)),
        ]
        const cells = Array.from({ length: width * height }, () => "#")
        for (const cell of route) cells[cell] = "."
        const marks = { entry: at("A", 1), key: at("C", 1), vault: at("J", 1), gate: at("H", 2), exit: at("K", 3) }
        const glyphs = { entry: "E", key: "K", vault: "V", gate: "G", exit: "X" } as const
        for (const name of Object.keys(glyphs) as Array<keyof typeof glyphs>) cells[marks[name]] = glyphs[name]
        const plate: Snapshot = { cells: cells.join(""), paths: [route], marks }
        assert.strictEqual(route.length - 1, 16)
        const forged = verify("dungeon", defaultConstraints("dungeon"), plate)
        assert.isFalse(forged.ok)
        assert.deepStrictEqual(failing(forged), ["Vault west of the gate, visited before it"])
        // The same route with the vault drawn on its westward leg, at E1, verifies.
        const west = cells.slice()
        west[at("J", 1)] = "."
        west[at("E", 1)] = "V"
        const honest = verify("dungeon", defaultConstraints("dungeon"), {
          ...plate,
          cells: west.join(""),
          marks: { ...marks, vault: at("E", 1) },
        })
        assert.isTrue(honest.ok, JSON.stringify(honest.checks))
      })
    )

    it.effect("an edited dungeon whose exit sits on the gate wall can't verify Sealed Corridors", () =>
      Effect.gen(function* () {
        const own = generatorCode("dungeon")
        const moved = own.replace(
          "const endCell = at(GRID_WIDTH - 1, 1 + gen.int(GRID_HEIGHT - 2))",
          "const endCell = at(GATE_COLUMN, 1 + gen.int(GRID_HEIGHT - 2))"
        )
        assert.notStrictEqual(moved, own, "the edit moves the exit")
        const every = Object.fromEntries(
          sheets.dungeon.constraints.map((spec) => [spec.key, true] as const)
        ) as Constraints
        assert.isTrue(every["sealCorridors"])
        const report = yield* solve(requestOf("dungeon", { code: moved, constraints: every }))
        assert.strictEqual(report.status, "solved", "the edit finds a route to its exit on the wall")
        assert.isFalse(report.verification.ok)
        assert.include(failing(report.verification), "Entry on the west edge, exit on the east")
      })
    )

    it.effect("rejects a WFC loop drawn inside the plate with its inlet and outlet marks on its own tiles", () =>
      Effect.gen(function* () {
        const { height, width } = sheets.wfc
        // A closed 2 × 2 loop at cells 10, 11, 19, 20 (E+S, S+W, N+E, N+W), every other tile empty: every joint
        // matches, and pressure "flows" from 11 to 19 without ever touching the plate's edges.
        const cells = Array.from({ length: width * height }, () => "0")
        cells[10] = "6"
        cells[11] = "c"
        cells[19] = "3"
        cells[20] = "9"
        const forged: Snapshot = { cells: cells.join(""), paths: [], marks: { inlet: 11, outlet: 19 } }
        const constraints = { ...defaultConstraints("wfc"), requireCross: false }
        assert.deepStrictEqual(failing(verify("wfc", constraints, forged)), [
          "Inlet opens on the west edge, outlet on the east",
        ])
        // The real plate passes the same check.
        const report = yield* solve(requestOf("wfc"))
        const plate = report.snaps[report.final]!
        assert.isTrue(
          verify("wfc", report.constraints, plate).ok,
          JSON.stringify(verify("wfc", report.constraints, plate).checks)
        )
        assert.strictEqual(plate.marks["inlet"]! % width, 0)
        assert.strictEqual(plate.marks["outlet"]! % width, width - 1)
      })
    )

    it.effect("checks every sheet's shape", () =>
      Effect.gen(function* () {
        for (const sheet of sheetIds) {
          const report = yield* solve(requestOf(sheet))
          const plate = report.snaps[report.final]!
          assert.isTrue(verify(sheet, report.constraints, plate).ok, sheet)
          assert.isFalse(verify(sheet, report.constraints, { ...plate, cells: plate.cells.slice(1) }).ok, sheet)
        }
      })
    )
  })

  describe("edited generators", () => {
    it.effect("the shown code, run as an edit, searches exactly as the built-in generator does", () =>
      Effect.gen(function* () {
        for (const sheet of sheetIds) {
          const builtin = yield* solve(requestOf(sheet))
          const edited = yield* solve(requestOf(sheet, { code: generatorCode(sheet) }))
          assert.isTrue(edited.custom)
          assert.strictEqual(edited.status, builtin.status)
          assert.strictEqual(edited.nodes, builtin.nodes)
          assert.strictEqual(edited.backtracks, builtin.backtracks)
          assert.deepStrictEqual(edited.events, builtin.events)
          assert.deepStrictEqual(edited.snaps[edited.final], builtin.snaps[builtin.final])
        }
      })
    )

    it.effect("strips TypeScript, and a generator that ignores a rule is solved but not verified", () =>
      Effect.gen(function* () {
        const code = [
          "function generate(g: Gen, config: { constraints: Record<string, boolean> }): string {",
          "  const cells: Array<string> = []",
          "  for (let i = 0; i < 88; i++) cells.push('#')",
          "  g.track(cells, [[]])",
          "  const pick = g.choose('anything', [1, 2, 3] as const, 0)",
          "  if (pick < 3) g.fail('try the next one', pick)",
          "  return 'no route at all'",
          "}",
        ].join("\n")
        const report = yield* solve(requestOf("dungeon", { code }))
        assertBookkeeping(report)
        assert.strictEqual(report.status, "solved")
        assert.strictEqual(report.backtracks, 2)
        assert.strictEqual(report.caption, "no route at all")
        assert.isFalse(report.verification.ok)
        assert.isTrue(report.verification.checks.some((check) => !check.ok))
      })
    )

    it.effect("an edit that can never succeed exhausts every world, and still claims no proof", () =>
      Effect.gen(function* () {
        const code = [
          "function generate(g, config) {",
          "  g.track(['.', '.', '.'], [])",
          "  const a = g.choose('a', [0, 1, 2], 0)",
          "  const b = g.choose('b', [0, 1, 2], 1)",
          "  if (a + b < 10) g.fail('sum too small', 2)",
          "}",
        ].join("\n")
        const report = yield* solve(requestOf("wfc", { code }))
        assertBookkeeping(report)
        assert.strictEqual(report.status, "unsatisfiable")
        assert.strictEqual(report.nodes, 12)
        assert.strictEqual(report.heat["2"], 9)
        assert.isTrue(report.custom)
        assert.isFalse(report.complete, "an edit's exhausted search is a report, not a proof")
        const caption = captionOf(report, stepView(report, lastStep(report)))
        assert.match(caption, /^∅ NO SOLUTION FOUND · edited code/)
        assert.notInclude(caption, "PROVED")
      })
    )

    it.effect("an edit that vouches for a contradiction with g.unsat still never stamps PROVED IMPOSSIBLE", () =>
      Effect.gen(function* () {
        const code = [
          "function generate(g, config) {",
          "  g.track(['.', '.'], [])",
          "  const a = g.sample('a', [0, 1, 2], 0)",
          "  g.unsat('trust me, nothing works', a)",
          "}",
        ].join("\n")
        const report = yield* solve(requestOf("dungeon", { code }))
        assertBookkeeping(report)
        assert.strictEqual(report.status, "unsatisfiable")
        assert.isTrue(report.exhausted)
        assert.isFalse(report.complete)
        assert.notMatch(captionOf(report, stepView(report, lastStep(report))), /PROVED/)
        // The sheet's own generator, run as an edit under the impossible switch, isn't a proof either.
        const own = yield* solve({ ...impossibleRequest("dungeon"), code: generatorCode("dungeon") })
        assert.strictEqual(own.status, "unsatisfiable")
        assert.isFalse(own.complete)
        assert.isTrue((yield* solve(impossibleRequest("dungeon"))).complete, "the built-in generator still proves it")
      })
    )

    it.effect("reports a runtime error on the edited line", () =>
      Effect.gen(function* () {
        const code = ["function generate(g, config) {", "  const crew = null", "  return crew.length", "}"].join("\n")
        const error = yield* Effect.flip(solve(requestOf("roster", { code })))
        assert.strictEqual(error._tag, "SolveError")
        assert.strictEqual(error.kind, "runtime")
        assert.strictEqual(error.line, 3)
      })
    )

    it.effect("reports a syntax error with its line", () =>
      Effect.gen(function* () {
        const code = ["function generate(g, config) {", "  const route = [1, 2", "  return route", "}"].join("\n")
        const error = yield* Effect.flip(solve(requestOf("pcb", { code })))
        assert.strictEqual(error.kind, "syntax")
        assert.isNotNull(error.line)
        assert.isAtLeast(error.line ?? 0, 2)
        assert.isAtMost(error.line ?? 0, 4)
      })
    )

    it.effect(
      "a generator that never returns runs out of time instead of hanging the solver",
      () =>
        Effect.gen(function* () {
          const code = ["function generate(g, config) {", "  while (true) {}", "}"].join("\n")
          const error = yield* Effect.flip(solve(requestOf("dungeon", { code })))
          assert.strictEqual(error.kind, "timeout")
        }),
      30_000
    )
  })

  describe("edits run in a scope of their own", () => {
    it.effect("an edit's own `solve`, `request` and `__solve` can't replace the handler", () =>
      Effect.gen(function* () {
        const code = [
          "function generate(g, config) {",
          "  g.track(['.'], [])",
          "  const a = g.choose('a', [1, 2], 0)",
          "  if (a < 2) g.fail('not yet', 0)",
          "  return 'held'",
          "}",
          "function solve() { return { status: 'forged' } }",
          "var request = null",
          "const __solve = solve",
        ].join("\n")
        const report = yield* solve(requestOf("wfc", { code }))
        assertBookkeeping(report)
        assert.strictEqual(report.status, "solved")
        assert.strictEqual(report.caption, "held")
        assert.strictEqual(report.backtracks, 1)
      })
    )

    it.effect("an edit calling raw Fx.perform can't forge the solver's lexical Search effect", () =>
      Effect.gen(function* () {
        for (const op of ["Search.fail", "fail", "Search.choose", "choose"]) {
          const code = [
            "function generate(g, config) {",
            "  g.track(['.'], [])",
            `  Fx.perform(${JSON.stringify(op)}, { reason: 'forged', cell: 0, snap: '', proof: true })`,
            "  return 'unreachable'",
            "}",
          ].join("\n")
          const error = yield* Effect.flip(solve(requestOf("wfc", { code })))
          assert.strictEqual(error.kind, "runtime", op)
          assert.include(error.message, op, op)
        }
      })
    )

    it.effect("a rewind counts a path entry replaced in place as a changed entry, never as zero", () =>
      Effect.gen(function* () {
        // Same length before and after: only the entry-by-entry diff sees the route's second step change.
        const code = [
          "function generate(g, config) {",
          "  const route = [0, 1]",
          "  g.track(['.', '.'], [route])",
          "  const a = g.choose('a', [1, 2], 0)",
          "  if (a === 1) {",
          "    route[1] = 5",
          "    g.fail('replaced in place', 0)",
          "  }",
          "  return 'kept'",
          "}",
        ].join("\n")
        const report = yield* solve(requestOf("wfc", { code }))
        assertBookkeeping(report)
        assert.strictEqual(report.status, "solved")
        assert.strictEqual(report.backtracks, 1)
        const rewind = report.events.find((event) => event.k === "rewind")
        assert.strictEqual(rewind?.k === "rewind" ? rewind.u : null, 1)
        assert.strictEqual(report.undone, 1)
      })
    )

    it.effect(
      "an indented generate runs; one in a comment, a string or a nested function is a compile error on line 1",
      () =>
        Effect.gen(function* () {
          const indented = [
            "  // tuned by hand",
            "  function generate(g, config) {",
            "    g.track(['.'], [])",
            "    const a = g.choose('a', [1, 2], 0)",
            "    if (a < 2) g.fail('not yet', 0)",
            "    return 'indented'",
            "  }",
          ].join("\n")
          const report = yield* solve(requestOf("wfc", { code: indented }))
          assert.strictEqual(report.status, "solved")
          assert.strictEqual(report.caption, "indented")
          for (const code of [
            "// function generate(g, config) {}",
            "/*\nfunction generate(g, config) {}\n*/",
            "const s = 'x' // function generate(",
            'const example = "function generate("',
            "function outer() { function generate() {} }",
            "const generate = 5",
          ]) {
            const error = yield* Effect.flip(solve(requestOf("dungeon", { code })))
            assert.strictEqual(error.kind, "compile", JSON.stringify(code))
            assert.strictEqual(error.line, 1, JSON.stringify(code))
            assert.strictEqual(error.message, "Define a top-level function generate(g, config)", JSON.stringify(code))
          }
          // A comment-looking string doesn't hide a real declaration after it.
          const after = [
            "const url = 'http://x'",
            "function generate(g, config) {",
            "  g.track(['.'], [])",
            "  return 'after'",
            "}",
          ].join("\n")
          assert.strictEqual((yield* solve(requestOf("wfc", { code: after }))).caption, "after")
        })
    )

    it.effect("an empty buffer, or one with no generate, is a compile error on line 1", () =>
      Effect.gen(function* () {
        for (const code of ["", "\n\n", "  \t ", "const helper = (g) => null"]) {
          const error = yield* Effect.flip(solve(requestOf("dungeon", { code })))
          assert.strictEqual(error.kind, "compile", JSON.stringify(code))
          assert.strictEqual(error.line, 1)
        }
      })
    )

    it.effect("a top-level return, bare or of a function, leaves no generate: a compile error on line 1", () =>
      Effect.gen(function* () {
        for (const code of ["return", "return () => ({})", "return (g) => { g.track([], []) }"]) {
          const error = yield* Effect.flip(solve(requestOf("dungeon", { code })))
          assert.strictEqual(error.kind, "compile", JSON.stringify(code))
          assert.strictEqual(error.line, 1, JSON.stringify(code))
          assert.strictEqual(error.message, "Define a top-level function generate(g, config)", JSON.stringify(code))
        }
        // A real generate after a return is unreachable too: the scope is left before it can be taken.
        const early = ["return", "function generate(g, config) {", "  g.track(['.'], [])", "  return 'late'", "}"].join(
          "\n"
        )
        const error = yield* Effect.flip(solve(requestOf("wfc", { code: early })))
        assert.strictEqual(error.kind, "compile")
        assert.strictEqual(error.line, 1)
      })
    )

    it.effect("every error line falls inside the edit, never on the driver after it", () =>
      Effect.gen(function* () {
        const thrown = ["function generate(g, config) {", "  return null.length", "}"].join("\n")
        const runtime = yield* Effect.flip(solve(requestOf("dungeon", { code: thrown })))
        assert.strictEqual(runtime.kind, "runtime")
        assert.strictEqual(runtime.line, 2)
        const last = ["function generate(g, config) {", "  g.track([], [])", "  return missing.length }"].join("\n")
        const reference = yield* Effect.flip(solve(requestOf("dungeon", { code: last })))
        assert.strictEqual(reference.kind, "runtime")
        assert.strictEqual(reference.line, 3)
        const broken = ["function generate(g, config) {", "  const route = [1, 2", "}"].join("\n")
        const syntax = yield* Effect.flip(solve(requestOf("dungeon", { code: broken })))
        assert.strictEqual(syntax.kind, "syntax")
        assert.isAtLeast(syntax.line ?? 0, 1)
        assert.isAtMost(syntax.line ?? 99, 3)
      })
    )
  })

  describe("over seeds", () => {
    const Seed = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9999 }))
    const Sheet = Schema.Literals(["dungeon", "wfc", "pcb", "roster"])

    it.effect.prop(
      "any seed of any sheet ends in a bounded search whose bookkeeping adds up, and a solved plate verifies",
      { seed: Seed, sheet: Sheet },
      ({ seed, sheet }) =>
        Effect.gen(function* () {
          const report = yield* solve(requestOf(sheet, { seed }))
          assertBookkeeping(report)
          if (report.status === "solved") assert.isTrue(report.verification.ok, `${sheet} seed ${seed}`)
          // The search is deterministic: the same seed is the same search.
          const again = yield* solve(requestOf(sheet, { seed }))
          assert.deepStrictEqual(again.events, report.events)
        }),
      { arbitrary: { runs: 16 } }
    )

    const Switches = Schema.Struct({ a: Schema.Boolean, b: Schema.Boolean, c: Schema.Boolean, d: Schema.Boolean })

    /** The sheet's four switches, in order, set as `switches` says. */
    const combination = (sheet: SheetId, switches: typeof Switches.Type): Constraints =>
      Object.fromEntries(
        sheets[sheet].constraints.map((spec, index) => [
          spec.key,
          [switches.a, switches.b, switches.c, switches.d][index]!,
        ])
      )

    it.effect.prop(
      "any combination of switches, at any seed: a solved plate verifies, and an impossible one is proved unsatisfiable",
      { seed: Seed, sheet: Sheet, switches: Switches },
      ({ seed, sheet, switches }) =>
        Effect.gen(function* () {
          const constraints = combination(sheet, switches)
          const report = yield* solve(requestOf(sheet, { seed, constraints }))
          const label = `${sheet} seed ${seed} ${JSON.stringify(constraints)}`
          assertBookkeeping(report)
          if (report.status === "solved")
            assert.isTrue(report.verification.ok, `${label}: ${JSON.stringify(report.verification.checks)}`)
          if (constraints[impossibleKey(sheet)] === true) {
            assert.strictEqual(report.status, "unsatisfiable", label)
            assert.isTrue(report.complete, label)
          }
        }),
      { arbitrary: { runs: 48 } }
    )

    it.effect.prop(
      "the impossible switch is unsatisfiable at any seed",
      { seed: Seed, sheet: Sheet },
      ({ seed, sheet }) =>
        Effect.gen(function* () {
          const report = yield* solve(impossibleRequest(sheet, seed))
          assertBookkeeping(report)
          assert.strictEqual(report.status, "unsatisfiable", `${sheet} seed ${seed}`)
          assert.isTrue(report.complete, `${sheet} seed ${seed}`)
        }),
      { arbitrary: { runs: 16 } }
    )
  })
})
