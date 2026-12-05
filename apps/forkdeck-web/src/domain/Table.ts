/** What the table shows besides the VM's state: the mode, the folio's tab, and the pile under inspection. */
import { Schema } from "effect"

import type { Objective, SolveMode } from "./Turn.ts"

/** How the turn is played: by hand, along the optimal line, or with every unknown draw forked (Expectimax). */
export const TableMode = Schema.Literals(["hand", "optimal", "expectimax"])
export type TableMode = typeof TableMode.Type

export const FolioTab = Schema.Literals(["lines", "log", "rules"])
export type FolioTab = typeof FolioTab.Type

export const PileName = Schema.Literals(["draw", "discard", "exhaust"])
export type PileName = typeof PileName.Type

export const modeLabels: { readonly [K in TableMode]: string } = {
  hand: "Play by Hand",
  optimal: "Optimal Line",
  expectimax: "Expectimax",
}

export const objectiveLabels: { readonly [K in Objective]: string } = {
  "exact-lethal": "Exact Lethal",
  "max-damage": "Max Damage",
  "max-survival": "Max Survival",
}

/** The handler a mode solves with. Play by Hand proves with the optimal solver. */
export const solveModeOf = (mode: TableMode): SolveMode => (mode === "expectimax" ? "expectimax" : "optimal")
