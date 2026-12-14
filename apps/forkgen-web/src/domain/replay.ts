import { Predicate } from "effect"
import { absurd } from "effect/Function"

import { cellName, rosterStaff, sheets } from "./sheet.ts"
import type { SheetId } from "./sheet.ts"
import { proofKind } from "./solve.ts"
import type { ChoiceValue, Snapshot, SolveEvent, SolveReport } from "./solve.ts"

export const emptySnapshot: Snapshot = { cells: "", paths: [], marks: {} }

export interface StepView {
  readonly index: number
  readonly event: SolveEvent | undefined
  readonly snapshot: Snapshot

  readonly failCell: number | null

  readonly ghosts: readonly number[]

  readonly rewind: { readonly from: number; readonly to: number } | null

  readonly decideCell: number | null

  readonly heat: Readonly<Record<string, number>>

  readonly rewinds: number
}

const snapshotAt = (report: SolveReport, event: SolveEvent | undefined): Snapshot =>
  (event === undefined ? report.snaps[report.final] : report.snaps[event.s]) ?? emptySnapshot

export const changedCells = (a: Snapshot, b: Snapshot): readonly number[] => {
  const out: number[] = []
  const length = Math.max(a.cells.length, b.cells.length)

  for (let cell = 0; cell < length; cell += 1) {
    if (a.cells[cell] !== b.cells[cell]) {
      out.push(cell)
    }
  }

  for (let p = 0; p < Math.max(a.paths.length, b.paths.length); p += 1) {
    const before = new Set(b.paths[p])

    for (const cell of a.paths[p] ?? []) {
      if (!before.has(cell) && !out.includes(cell)) {
        out.push(cell)
      }
    }
  }

  return out
}

export const lastStep = (report: SolveReport): number => Math.max(0, report.events.length - 1)

export const clampStep = (report: SolveReport, step: number): number => Math.min(Math.max(0, step), lastStep(report))

export const stepView = (report: SolveReport, index: number): StepView => {
  const at = clampStep(report, index)
  const event = report.events[at]
  const snapshot = snapshotAt(report, event)
  const heat: Record<string, number> = {}
  let rewinds = 0

  for (let i = 0; i <= at; i += 1) {
    const seen = report.events[i]

    if (seen?.k === "fail") {
      heat[String(seen.c)] = (heat[String(seen.c)] ?? 0) + 1
    }

    if (seen?.k === "rewind") {
      rewinds += 1
    }
  }

  const base = { index: at, event, snapshot, heat, rewinds, failCell: null, ghosts: [], rewind: null, decideCell: null }

  if (event === undefined) {
    return base
  }

  switch (event.k) {
    case "decide": {
      return { ...base, decideCell: event.c }
    }

    case "fail": {
      const next = report.events.slice(at + 1).find((later) => later.k === "rewind")
      const restored = next === undefined ? snapshot : snapshotAt(report, next)

      return { ...base, failCell: event.c, ghosts: changedCells(snapshot, restored) }
    }

    case "rewind": {
      const before = report.events[at - 1]
      const from = before === undefined ? snapshot : snapshotAt(report, before)

      const failed = report.events.slice(0, at).findLast((earlier) => earlier.k === "fail")

      return {
        ...base,
        ghosts: changedCells(from, snapshot),
        rewind: failed === undefined || failed.k !== "fail" ? null : { from: failed.c, to: event.c },
      }
    }

    case "exhausted":
    case "budget":
    case "solved": {
      return base
    }

    default: {
      return absurd(event)
    }
  }
}

export interface BacktrackEntry {
  readonly number: number

  readonly step: number

  readonly rewind: number
  readonly label: string
  readonly value: string
  readonly depth: number
  readonly reason: string
  readonly cell: number
  readonly undone: number
}

export const enclosingReason = "all sub-options failed"

export const backtrackLog = (report: SolveReport): readonly BacktrackEntry[] => {
  const entries: BacktrackEntry[] = []
  let pending: { readonly step: number; readonly reason: string; readonly cell: number } | null = null

  for (const [step, event] of report.events.entries()) {
    if (event.k === "fail") {
      pending = { step, reason: event.r, cell: event.c }
    }

    if (event.k !== "rewind") {
      continue
    }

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
  }

  return entries
}

const routeWords = new Map(
  Object.entries({
    direct: "direct trace",
    north: "north detour",
    south: "south detour",
    via: "via route",
  })
)

const coordinate = /\b[A-P](?:1[0-6]|[1-9])(?:\|[A-P](?:1[0-6]|[1-9]))?\b/gu

export const reasonGroup = (reason: string): string => {
  const ahead = reason.startsWith("lookahead · ")

  const text = reason
    .replace(/^lookahead · /u, "")
    .replace(/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (?:Day|Night): /u, "")
    .replaceAll(/\s*\([^)]*\)/gu, "")
    .replace(/^path \d+ moves, under (?<minimum>\d+)/u, "path shorter than $1 moves")
    .replace(/^\d+ dry pipes/u, "dry pipes")
    .replace(
      /^net [A-Z] blocked (?<route>\w+)/u,
      (_, style: string) => `${routeWords.get(style) ?? `${style} route`} blocked`
    )
    .replaceAll(/:\s*[A-P]\d+\s*→\s*[A-P]\d+/gu, "")
    .replaceAll(coordinate, "")
    .replace(/no way past\s*(?=$|:)/u, "no way past the GATE")
    .replaceAll(/\b(?:by|at|after)\s*(?=$|:)/gu, "")
    .replaceAll(/\s+/gu, " ")
    .replaceAll(/\s+(?<punctuation>[:,])/gu, "$1")
    .replace(/[:\s]+$/u, "")
    .trim()

  const label = text === "" ? reason : text
  const grouped = ahead ? `${label} next shift` : label

  return grouped.charAt(0).toUpperCase() + grouped.slice(1)
}

export interface ConflictGroup {
  readonly label: string
  readonly count: number

  readonly step: number

  readonly steps: readonly number[]
}

export const conflictCount = (report: SolveReport): number =>
  report.events.reduce((sum, event) => sum + (event.k === "fail" ? 1 : 0), 0)

export const conflictGroups = (report: SolveReport, limit = 5): readonly ConflictGroup[] => {
  const groups = new Map<string, { label: string; count: number; step: number; steps: number[] }>()

  for (const [step, event] of report.events.entries()) {
    if (event.k !== "fail") {
      continue
    }

    const label = reasonGroup(event.r)
    const group = groups.get(label) ?? { label, count: 0, step, steps: [] }
    group.count += 1
    group.steps.push(step)

    if (report.events[step + 1]?.k === "rewind") {
      group.steps.push(step + 1)
    }

    groups.set(label, group)
  }

  const sorted = [...groups.values()].toSorted((a, b) => b.count - a.count || a.step - b.step)

  if (sorted.length <= limit) {
    return sorted
  }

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

const tileNames = new Map(
  Object.entries({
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
  })
)

export const choiceLabel = (sheet: SheetId, label: string, value: ChoiceValue): string => {
  if (Predicate.isString(value)) {
    return value
  }

  switch (sheet) {
    case "dungeon": {
      return label === "corridor" ? String(value) : cellName(sheet, value)
    }

    case "wfc": {
      return label === "junction" ? cellName(sheet, value) : (tileNames.get(String(value)) ?? `tile ${value}`)
    }

    case "roster": {
      const a = rosterStaff[Math.floor(value / 10)]?.name ?? "?"
      const b = rosterStaff[value % 10]?.name ?? "?"

      return `${a} + ${b}`
    }

    case "pcb": {
      return String(value)
    }

    default: {
      return absurd(sheet)
    }
  }
}

const choiceWord = new Map(
  Object.entries({
    gate: "LOCKED GATE",
    key: "KEY ALCOVE",
    vault: "VAULT",
    corridor: "corridor",
    junction: "cross junction",
    manifold: "inlet manifold",
    tile: "tile",
    route: "route",
    crew: "crew",
  })
)

const anchorOf = (sheet: SheetId, label: string, cell: number): string => {
  if (sheet === "roster") {
    return sheets.roster.columns[cell] ?? "?"
  }

  if (sheet === "pcb") {
    return `net from ${cellName(sheet, cell)}`
  }

  if (label === "key" || label === "vault" || label === "gate") {
    return ""
  }

  return `at ${cellName(sheet, cell)}`
}

export const captionOf = (report: SolveReport, view: StepView): string => {
  const { event } = view

  if (event === undefined) {
    return "No recorded steps."
  }

  switch (event.k) {
    case "decide": {
      const anchor = anchorOf(report.sheet, event.l, event.c)

      return `⑂ FORK depth ${event.d}: ${choiceWord.get(event.l) ?? event.l} ${anchor === "" ? "" : `${anchor} `}→ ${choiceLabel(
        report.sheet,
        event.l,
        event.v
      )} (option ${event.i + 1} of ${event.n}) · branch`
    }

    case "fail": {
      return `✕ CONFLICT at ${cellName(report.sheet, event.c)}: ${event.r}`
    }

    case "rewind": {
      return `↩ REWIND #${view.rewinds}: ${choiceWord.get(event.l) ?? event.l} ${choiceLabel(
        report.sheet,
        event.l,
        event.v
      )} hit a dead end · map rewound (${event.u} changed board & path ${event.u === 1 ? "entry" : "entries"} reverted)`
    }

    case "solved": {
      return report.verification.ok
        ? `✓ Solved: ${report.caption ?? "plate complete"}`
        : `△ SOLVED, NOT VERIFIED: ${report.verification.checks
            .flatMap((entry) => (entry.ok ? [] : [entry.label]))
            .join("; ")}`
    }

    case "exhausted": {
      if (proofKind(report) !== "none") {
        return `∎ Impossible under these constraints — ${report.backtracks} automatic rewinds.`
      }

      return report.custom
        ? `∅ NO SOLUTION FOUND · edited code: tried ${report.forks} branches · an edit can't prove the sheet impossible`
        : `∅ NO SOLUTION IN SAMPLE: tried ${report.forks} branches · no solution in sample — a wider search may solve it`
    }

    case "budget": {
      return `⧗ SEARCH BUDGET SPENT after ${report.nodes} branches: neither solved nor proved impossible`
    }

    default: {
      return absurd(event)
    }
  }
}

export const totalHeat = (report: SolveReport): number =>
  Object.values(report.heat).reduce((sum, count) => sum + count, 0)

export const discardedCells = (report: SolveReport, limit = 14): readonly number[] => {
  const counts = new Map<number, number>()

  for (const [index, event] of report.events.entries()) {
    if (event.k !== "rewind") {
      continue
    }

    const before = report.events[index - 1]

    if (before === undefined) {
      continue
    }

    for (const cell of changedCells(snapshotAt(report, before), snapshotAt(report, event))) {
      counts.set(cell, (counts.get(cell) ?? 0) + 1)
    }
  }

  return [...counts.entries()]
    .toSorted((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, limit)
    .map(([cell]) => cell)
}

export interface RejectedEdge {
  readonly from: number
  readonly to: number
  readonly count: number
}

const edgeKey = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`)

const snapshotEdges = (snapshot: Snapshot) => {
  const edges = new Map<string, { from: number; to: number }>()

  for (const path of snapshot.paths) {
    for (const [index, to] of path.entries()) {
      const from = path[index - 1]

      if (from !== undefined && from !== to) {
        edges.set(edgeKey(from, to), { from, to })
      }
    }
  }

  return edges
}

export const rejectedEdges = (report: SolveReport, view: StepView): readonly RejectedEdge[] => {
  const current = snapshotEdges(view.snapshot)
  const rejected = new Map<string, RejectedEdge>()

  for (const [index, event] of report.events.entries()) {
    if (index > view.index) {
      break
    }

    if (event.k !== "rewind" || index === 0) {
      continue
    }

    const before = snapshotEdges(snapshotAt(report, report.events[index - 1]))
    const restored = snapshotEdges(snapshotAt(report, event))

    for (const [key, edge] of before) {
      if (current.has(key) || restored.has(key)) {
        continue
      }

      rejected.set(key, { ...edge, count: (rejected.get(key)?.count ?? 0) + 1 })
    }
  }

  return [...rejected.values()]
}

export const firstConflictStep = (report: SolveReport, cell: number): number =>
  report.events.findIndex((event) => event.k === "fail" && event.c === cell)
