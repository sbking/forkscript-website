/**
 * The replay scrubber's view of a finished search: what the plate shows at one recorded step, the conflict heatmap
 * up to it, and the caption that says, in plain words, what the search did there.
 */
import { cellName, rosterStaff, type SheetId, sheets } from "./Sheet.ts"
import { type ChoiceValue, proofKind, type Snapshot, type SolveEvent, type SolveReport } from "./Solve.ts"

export const emptySnapshot: Snapshot = { cells: "", paths: [], marks: {} }

/** What the plate draws at one step. */
export interface StepView {
  readonly index: number
  readonly event: SolveEvent | undefined
  readonly snapshot: Snapshot
  /** The cell a conflict was found at: a vermilion ✕. */
  readonly failCell: number | null
  /** Cells this step is about to undo (at a conflict) or just undid (at a rewind): vermilion ghosts. */
  readonly ghosts: ReadonlyArray<number>
  /** A rewind's vector: from where the world failed back to the choice that forked it. */
  readonly rewind: { readonly from: number; readonly to: number } | null
  /** The cell a fork is deciding. */
  readonly decideCell: number | null
  /** Conflicts per cell, counted up to and including this step. */
  readonly heat: Readonly<Record<string, number>>
  /** Rewinds up to and including this step. */
  readonly rewinds: number
}

const snapshotAt = (report: SolveReport, event: SolveEvent | undefined): Snapshot =>
  (event === undefined ? report.snaps[report.final] : report.snaps[event.s]) ?? emptySnapshot

/** Cells whose tracked character differs between two boards. */
export const changedCells = (a: Snapshot, b: Snapshot): ReadonlyArray<number> => {
  const out: Array<number> = []
  const length = Math.max(a.cells.length, b.cells.length)
  for (let cell = 0; cell < length; cell++) if (a.cells[cell] !== b.cells[cell]) out.push(cell)
  for (let p = 0; p < Math.max(a.paths.length, b.paths.length); p++) {
    const before = new Set(b.paths[p] ?? [])
    for (const cell of a.paths[p] ?? []) if (!before.has(cell) && !out.includes(cell)) out.push(cell)
  }
  return out
}

/** The last step index: the search's ending. */
export const lastStep = (report: SolveReport): number => Math.max(0, report.events.length - 1)

/** Clamps a requested step onto the trace. */
export const clampStep = (report: SolveReport, step: number): number => Math.min(Math.max(0, step), lastStep(report))

/** The plate at step `index` of a search. */
export const stepView = (report: SolveReport, index: number): StepView => {
  const at = clampStep(report, index)
  const event = report.events[at]
  const snapshot = snapshotAt(report, event)
  const heat: Record<string, number> = {}
  let rewinds = 0
  for (let i = 0; i <= at; i++) {
    const seen = report.events[i]
    if (seen?.k === "fail") heat[String(seen.c)] = (heat[String(seen.c)] ?? 0) + 1
    if (seen?.k === "rewind") rewinds++
  }
  const base = { index: at, event, snapshot, heat, rewinds, failCell: null, ghosts: [], rewind: null, decideCell: null }
  if (event === undefined) return base
  switch (event.k) {
    case "decide":
      return { ...base, decideCell: event.c }
    case "fail": {
      // What the coming rewind takes back: everything this world wrote since the choice that forked it.
      const next = report.events.slice(at + 1).find((later) => later.k === "rewind")
      const restored = next === undefined ? snapshot : snapshotAt(report, next)
      return { ...base, failCell: event.c, ghosts: changedCells(snapshot, restored) }
    }
    case "rewind": {
      const before = report.events[at - 1]
      const from = before === undefined ? snapshot : snapshotAt(report, before)
      const failed = report.events
        .slice(0, at)
        .reverse()
        .find((earlier) => earlier.k === "fail")
      return {
        ...base,
        ghosts: changedCells(from, snapshot),
        rewind: failed === undefined || failed.k !== "fail" ? null : { from: failed.c, to: event.c },
      }
    }
    default:
      return base
  }
}

/** Every rewind of a search, for the backtrack log: where it was, what failed, and the step of the failed world. */
export interface BacktrackEntry {
  readonly number: number
  /**
   * The conflict that doomed the rewound world, or the rewind itself when every option below it had already rewound
   * (an enclosing choice whose sub-options all failed).
   */
  readonly step: number
  /** The step of the rewind itself. */
  readonly rewind: number
  readonly label: string
  readonly value: string
  readonly depth: number
  readonly reason: string
  readonly cell: number
  readonly undone: number
}

/** Why an enclosing choice rewound: no conflict of its own, only sub-options that each rewound first. */
export const enclosingReason = "all sub-options failed"

/**
 * Every rewind, each with the conflict that caused it. A conflict explains one rewind only: the rewind right after
 * it. A choice that rewinds because all its sub-options already rewound had no conflict of its own, and says so.
 */
export const backtrackLog = (report: SolveReport): ReadonlyArray<BacktrackEntry> => {
  const entries: Array<BacktrackEntry> = []
  let pending: { readonly step: number; readonly reason: string; readonly cell: number } | null = null
  report.events.forEach((event, step) => {
    if (event.k === "fail") pending = { step, reason: event.r, cell: event.c }
    if (event.k !== "rewind") return
    const fail: { readonly step: number; readonly reason: string; readonly cell: number } | null = pending
    pending = null
    entries.push({
      number: entries.length + 1,
      step: fail?.step ?? step,
      rewind: step,
      label: event.l,
      value: choiceLabel(report.sheet, event.l, event.v),
      depth: event.d,
      reason: fail?.reason ?? enclosingReason,
      cell: fail?.cell ?? event.c,
      undone: event.u,
    })
  })
  return entries
}

/** A circuit net's route styles, as a blocked route names them. */
const routeWords: Readonly<Record<string, string>> = {
  direct: "direct trace",
  north: "north detour",
  south: "south detour",
  via: "via route",
}

/** A plate coordinate such as `H6`, or a pipe joint such as `C3|C4`, inside a failure reason. */
const coordinate = /\b[A-P](?:1[0-6]|[1-9])(?:\|[A-P](?:1[0-6]|[1-9]))?\b/g

/**
 * A failure reason without the details that differ from one dead end to the next (its coordinates, its shift, who was
 * out), so the conflicts that failed the same way group together, in sentence case with the plate's entities in
 * capitals: `no corridor reaches GATE H6` is `No corridor reaches GATE`, `VAULT E6 walled off` is `VAULT walled off`.
 */
export const reasonGroup = (reason: string): string => {
  const ahead = reason.startsWith("lookahead · ")
  const text = reason
    .replace(/^lookahead · /, "")
    .replace(/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (?:Day|Night): /, "")
    .replace(/\s*\([^)]*\)/g, "")
    .replace(/^path \d+ moves, under (\d+)/, "path shorter than $1 moves")
    .replace(/^\d+ dry pipes/, "dry pipes")
    .replace(/^net [A-Z] blocked (\w+)/, (_, style: string) => `${routeWords[style] ?? `${style} route`} blocked`)
    .replace(/:\s*[A-P]\d+\s*→\s*[A-P]\d+/g, "")
    .replace(coordinate, "")
    .replace(/no way past\s*(?=$|:)/, "no way past the GATE")
    .replace(/\b(?:by|at|after)\s*(?=$|:)/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([:,])/g, "$1")
    .replace(/[:\s]+$/, "")
    .trim()
  const label = text === "" ? reason : text
  const grouped = ahead ? `${label} next shift` : label
  return grouped.charAt(0).toUpperCase() + grouped.slice(1)
}

/** The conflicts that failed for the same reason: how many, and the first one's step, to jump to. */
export interface ConflictGroup {
  readonly label: string
  readonly count: number
  /** The group's first conflict. */
  readonly step: number
  /** Every step a row of the group is current at: its conflicts, and the rewinds each one caused. */
  readonly steps: ReadonlyArray<number>
}

/** How many conflicts the search hit: every `g.fail` and `g.unsat`, the same total the heatmap counts. */
export const conflictCount = (report: SolveReport): number =>
  report.events.reduce((sum, event) => sum + (event.k === "fail" ? 1 : 0), 0)

/**
 * The search's conflicts (its leaf dead ends) grouped by why they failed, most first; the counts sum to the
 * heatmap's. At most `limit` rows: past that, the rarest reasons share one "other reasons" row.
 */
export const conflictGroups = (report: SolveReport, limit = 5): ReadonlyArray<ConflictGroup> => {
  const groups = new Map<string, { label: string; count: number; step: number; steps: Array<number> }>()
  report.events.forEach((event, step) => {
    if (event.k !== "fail") return
    const label = reasonGroup(event.r)
    const group = groups.get(label) ?? { label, count: 0, step, steps: [] }
    group.count++
    group.steps.push(step)
    if (report.events[step + 1]?.k === "rewind") group.steps.push(step + 1)
    groups.set(label, group)
  })
  const sorted = [...groups.values()].sort((a, b) => b.count - a.count || a.step - b.step)
  if (sorted.length <= limit) return sorted
  const kept = sorted.slice(0, limit - 1)
  const rest = sorted.slice(limit - 1)
  return [
    ...kept,
    {
      label: `${rest.length} other reasons`,
      count: rest.reduce((sum, group) => sum + group.count, 0),
      step: Math.min(...rest.map((group) => group.step)),
      steps: rest.flatMap((group) => group.steps),
    },
  ]
}

const tileNames: Readonly<Record<number, string>> = {
  0: "empty ground",
  1: "cap ╵",
  2: "cap ╶",
  4: "cap ╷",
  8: "cap ╴",
  3: "elbow └",
  6: "elbow ┌",
  12: "elbow ┐",
  9: "elbow ┘",
  5: "straight │",
  10: "straight ─",
  7: "tee ├",
  11: "tee ┴",
  13: "tee ┤",
  14: "tee ┬",
  15: "cross ┼",
}

/** A choice's value in words: a cell's coordinate, a style, a pipe tile, or a crew. */
export const choiceLabel = (sheet: SheetId, label: string, value: ChoiceValue): string => {
  if (typeof value === "string") return value
  switch (sheet) {
    case "dungeon":
      return label === "corridor" ? String(value) : cellName(sheet, value)
    case "wfc":
      return label === "junction" ? cellName(sheet, value) : (tileNames[value] ?? `tile ${value}`)
    case "pcb":
      return String(value)
    case "roster": {
      const a = rosterStaff[Math.floor(value / 10)]?.name ?? "?"
      const b = rosterStaff[value % 10]?.name ?? "?"
      return `${a} + ${b}`
    }
  }
}

const choiceWord: Readonly<Record<string, string>> = {
  gate: "LOCKED GATE",
  key: "KEY ALCOVE",
  vault: "VAULT",
  corridor: "corridor",
  junction: "cross junction",
  manifold: "inlet manifold",
  tile: "tile",
  route: "route",
  crew: "crew",
}

/** Where a choice is, in words. */
const anchorOf = (sheet: SheetId, label: string, cell: number): string => {
  if (sheet === "roster") return sheets.roster.columns[cell] ?? "?"
  if (sheet === "pcb") return `net from ${cellName(sheet, cell)}`
  if (label === "key" || label === "vault" || label === "gate") return ""
  return `at ${cellName(sheet, cell)}`
}

/** What ForkScript did at step `index`. */
export const captionOf = (report: SolveReport, view: StepView): string => {
  const event = view.event
  if (event === undefined) return "No recorded steps."
  switch (event.k) {
    case "decide": {
      const anchor = anchorOf(report.sheet, event.l, event.c)
      return `⑂ FORK depth ${event.d}: ${choiceWord[event.l] ?? event.l} ${anchor === "" ? "" : `${anchor} `}→ ${choiceLabel(
        report.sheet,
        event.l,
        event.v
      )} (option ${event.i + 1} of ${event.n}) · branch`
    }
    case "fail":
      return `✕ CONFLICT at ${cellName(report.sheet, event.c)}: ${event.r}`
    case "rewind":
      return `↩ REWIND #${view.rewinds}: ${choiceWord[event.l] ?? event.l} ${choiceLabel(
        report.sheet,
        event.l,
        event.v
      )} hit a dead end · map rewound (${event.u} changed board & path ${event.u === 1 ? "entry" : "entries"} reverted)`
    case "solved":
      // The figures behind it (branches, rewinds, undo lines) are the summary's, beside the plate.
      return report.verification.ok
        ? `✓ Solved: ${report.caption ?? "plate complete"}`
        : `△ SOLVED, NOT VERIFIED: ${report.verification.checks
            .filter((entry) => !entry.ok)
            .map((entry) => entry.label)
            .join("; ")}`
    case "exhausted":
      // Only a sheet's own generator, searched completely, proves a plate impossible; an edit only reports its search.
      // The stamp on the plate says PROVED IMPOSSIBLE and how; the caption says what it means.
      return proofKind(report) !== "none"
        ? `∎ Impossible under these constraints — ${report.backtracks} automatic rewinds.`
        : report.custom
          ? `∅ NO SOLUTION FOUND · edited code: tried ${report.forks} branches · an edit can't prove the sheet impossible`
          : `∅ NO SOLUTION IN SAMPLE: tried ${report.forks} branches · no solution in sample — a wider search may solve it`
    case "budget":
      return `⧗ SEARCH BUDGET SPENT after ${report.nodes} branches: neither solved nor proved impossible`
  }
}

/** Fails per cell over the whole search, for the full heatmap. */
export const totalHeat = (report: SolveReport): number =>
  Object.values(report.heat).reduce((sum, count) => sum + count, 0)

/**
 * The cells the search's rewinds took back most often, most first: what the failed worlds wrote before they were
 * discarded, for the faint ghosts on a finished plate.
 */
export const discardedCells = (report: SolveReport, limit = 14): ReadonlyArray<number> => {
  const counts = new Map<number, number>()
  report.events.forEach((event, index) => {
    if (event.k !== "rewind") return
    const before = report.events[index - 1]
    if (before === undefined) return
    for (const cell of changedCells(snapshotAt(report, before), snapshotAt(report, event))) {
      counts.set(cell, (counts.get(cell) ?? 0) + 1)
    }
  })
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, limit)
    .map(([cell]) => cell)
}
