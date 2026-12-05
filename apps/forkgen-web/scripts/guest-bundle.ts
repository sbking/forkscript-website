/**
 * What `scripts/build-guest.ts` compiles, shared with the freshness test: the solver handler and the four generators,
 * each isolated to its one entry function so a program carries nothing else.
 */
import type { SyncGuestBundleOptions } from "@forkscript-website/forkscript-runtime/GuestBundle"

const guest = (file: string) => new URL(`../src/guest/${file}`, import.meta.url)

export const guestBundleUrl = guest("solver.guest.bundle.ts")

export const guestSources = {
  solver: guest("solver.guest.ts"),
  dungeon: guest("dungeon.generator.guest.ts"),
  wfc: guest("wfc.generator.guest.ts"),
  pcb: guest("pcb.generator.guest.ts"),
  roster: guest("roster.generator.guest.ts"),
} as const

export const regenerate = "pnpm --filter @forkscript-website/forkgen-web build:guest"

export const guestBundleOptions = (check: boolean): SyncGuestBundleOptions => ({
  bundle: guestBundleUrl,
  regenerate,
  check,
  description:
    "Forkgen's guest programs as plain JavaScript, each line for line with its TypeScript source: the " +
    "ForkScript solver handler that forks every `gen.choose` into a copy-on-write world, and the four imperative " +
    "generators it drives. String literals, so every host build (Node, Vitest, SSR, minified browser bundles and " +
    "the worker) runs them byte for byte.",
  programs: [
    {
      name: "solverGuestSource",
      source: guestSources.solver,
      requires: ["solve"],
      isolate: "solve",
      doc: "`function solve(request, generate)`: the CoW search handler.",
    },
    {
      name: "dungeonGeneratorSource",
      source: guestSources.dungeon,
      requires: ["generate"],
      isolate: "generate",
      doc: "`function generate(gen, config)` for 01 · Lock-and-Key Dungeon.",
    },
    {
      name: "wfcGeneratorSource",
      source: guestSources.wfc,
      requires: ["generate"],
      isolate: "generate",
      doc: "`function generate(gen, config)` for 02 · Wave Function Collapse Pipes.",
    },
    {
      name: "pcbGeneratorSource",
      source: guestSources.pcb,
      requires: ["generate"],
      isolate: "generate",
      doc: "`function generate(gen, config)` for 03 · PCB Trace Router.",
    },
    {
      name: "rosterGeneratorSource",
      source: guestSources.roster,
      requires: ["generate"],
      isolate: "generate",
      doc: "`function generate(gen, config)` for 04 · Shift Roster.",
    },
  ],
})
