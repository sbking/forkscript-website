import {
  dungeonGeneratorSource,
  pcbGeneratorSource,
  rosterGeneratorSource,
  solverGuestSource,
  wfcGeneratorSource,
} from "../guest/solver.guest.bundle.ts"
import type { SheetId } from "./sheet.ts"

const trimProgram = (program: string): string =>
  program
    .trim()
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")

const generators: Readonly<Record<SheetId, string>> = {
  dungeon: trimProgram(dungeonGeneratorSource),
  wfc: trimProgram(wfcGeneratorSource),
  pcb: trimProgram(pcbGeneratorSource),
  roster: trimProgram(rosterGeneratorSource),
}

export const generatorCode = (sheet: SheetId): string => generators[sheet]

export const solverCode = trimProgram(solverGuestSource)
