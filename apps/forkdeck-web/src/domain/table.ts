import { Schema } from "effect"

import type { Objective, SolveMode } from "./turn.ts"

export const TableModeSchema = Schema.Literals(["hand", "optimal", "expectimax"])

export type TableMode = typeof TableModeSchema.Type

export const FolioTabSchema = Schema.Literals(["lines", "log", "piles"])

export type FolioTab = typeof FolioTabSchema.Type

export const PileNameSchema = Schema.Literals(["draw", "discard", "exhaust"])

export type PileName = typeof PileNameSchema.Type

export const modeLabels = {
  hand: "Play by Hand",
  optimal: "Optimal Line",
  expectimax: "Expectimax",
} satisfies Record<TableMode, string>

export const objectiveLabels = {
  "exact-lethal": "Exact Lethal",
  "max-damage": "Max Damage",
  "max-survival": "Max Survival",
} satisfies Record<Objective, string>

export const solveModeOf = (mode: TableMode): SolveMode => (mode === "expectimax" ? "expectimax" : "optimal")
