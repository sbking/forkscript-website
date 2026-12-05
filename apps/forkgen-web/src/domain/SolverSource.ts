/**
 * The live ForkScript solver handler source (`solver.guest.ts` stripped to plain JS), trimmed for display in the
 * Code tab's `solver.handler.js` view. Kept separate from `SolverEngine.ts` so UI components import only the static
 * string literal.
 */
import { solverGuestSource } from "../guest/solver.guest.bundle.ts"

const trimProgram = (program: string): string => {
  const lines = program.split("\n").map((line) => line.replace(/\s+$/, ""))
  const first = lines.findIndex((line) => line !== "")
  let last = lines.length - 1
  while (last > first && lines[last] === "") last--
  return first < 0 ? "" : lines.slice(first, last + 1).join("\n")
}

/** The exact ForkScript solver handler running inside the VM, trimmed of leading/trailing blank lines. */
export const solverCode: string = trimProgram(solverGuestSource)
