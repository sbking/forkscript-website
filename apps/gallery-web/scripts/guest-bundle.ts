import type { SyncGuestBundleOptions } from "@forkscript-website/forkscript-runtime/GuestBundle"
import { compileGuestBundle } from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Effect, FileSystem, Path } from "effect"

import { DefaultBudgetLimit, formatAStarHandlerSnippet, programSpecs } from "#domain/patchbay"

export const guestUrl = new URL("../src/guest/patchbay.guest.ts", import.meta.url)

export const bundleUrl = new URL("../src/guest/patchbay.guest.bundle.ts", import.meta.url)

export const regenerate = "pnpm --filter @forkscript-website/gallery-web build:guest"

export const guestEntries = ["runPatch"] as const

const extractBlock = (source: string, startMarker: string, endMarker: string): string => {
  const lines = source.split("\n")
  const start = lines.findIndex((line) => line.startsWith(startMarker))

  if (start === -1) {
    return ""
  }

  const end = lines.findIndex((line, index) => index > start && line === endMarker)

  if (end === -1) {
    return ""
  }

  return lines
    .slice(start, end + 1)
    .map((line) => line.slice(2))
    .join("\n")
}

export const extractPrograms = (source: string) => ({
  maze: extractBlock(source, "  const Nav = Fx.define<{", "  }"),
  race: extractBlock(source, "  const Sched = Fx.define<{", "  }"),
  odds: extractBlock(source, "  const Dice = Fx.define<{", "  }"),
  color: extractBlock(source, "  const Color = Fx.define<{", "  }"),
})

export const handlerSourceTemplates = {
  aStar: formatAStarHandlerSnippet(programSpecs.maze, DefaultBudgetLimit, false, false),
  cap: [
    "function budgetCap(limit: number) {",
    "  return Fx.handler(Nav, {",
    "    return: capReturn,",
    "    step: (ev, energy, k) => {",
    "      if (energy < limit) {",
    "        const log = copyStrings(",
    "          activeLog.value, String(ev))",
    "        const points = copyNumbers(",
    "          activePoints.value, energy)",
    '        k.abort("budget_cap")',
    "        return {",
    '          status: "clipped",',
    "          balance: energy,",
    "          log, points, clipAt: log.length,",
    "        }",
    "      }",
    "      return capObserve(limit, ev, energy, k)",
    "    },",
    "  })",
    "}",
    "",
    "Fx.use(branchAll)",
    "  .use(budgetCap(40)).run(findExit)",
  ].join("\n"),
  branch: [
    "const branchAll = Fx.collector(Nav, {",
    "  return: (result) => [toTrace(result)],",
    "",
    "  pick: (choices, k) => {",
    "    const traces = []",
    "",
    "    for (const choice of choices) {",
    "      traces.push(...k.resume(choice))",
    "    }",
    "    return traces",
    "  },",
    "",
    "  step: (ev, energy, k) =>",
    "    primaryObserve(ev, energy, k),",
    "})",
    "",
    "Fx.use(branchAll).run(findExit)",
  ].join("\n"),
  mc: [
    "function monteCarlo(samples: number) {",
    "  let first = true",
    "  return Fx.collector(Nav, {",
    "    return: (result) => [toTrace(result)],",
    "    pick: (choices, k) => {",
    "      const draw = () => pickRandom(choices)",
    "      if (!first) {",
    "        return k.resume(draw())",
    "      }",
    "      first = false",
    "      const traces = []",
    "      for (let i = 0; i < samples; i++) {",
    "        traces.push(...k.resume(draw()))",
    "      }",
    "      return traces",
    "    },",
    "    step: (ev, energy, k) =>",
    "      primaryObserve(ev, energy, k),",
    "  })",
    "}",
    "Fx.use(monteCarlo(24))",
    "  .run(findExit)",
  ].join("\n"),
  single: [
    'type Policy = "safe" | "bold" | "random"',
    "const singleRun = (policy: Policy) =>",
    "  Fx.collector(Nav, {",
    "    return: (result) => [toTrace(result)],",
    "",
    "    pick: (choices, k) => {",
    "      let choice = choices[0]",
    '      if (policy === "bold") {',
    "        choice = choices[choices.length - 1]",
    '      } else if (policy === "random") {',
    "        choice = pickRandom(choices)",
    "      }",
    "      return k.resume(choice)",
    "    },",
    "",
    "    step: (ev, energy, k) =>",
    "      primaryObserve(ev, energy, k),",
    "  })",
    "",
    'Fx.use(singleRun("safe"))',
    "  .run(findExit)",
  ].join("\n"),
} as const

const dollar = "$"

const programTemplateExpr = `\`${dollar}{patchbayGuestSource}\\nreturn runPatch(config)\``

export const bundleOptions: Effect.Effect<
  Omit<SyncGuestBundleOptions, "bundle" | "check">,
  never,
  FileSystem.FileSystem | Path.Path
> = Effect.gen(function* readBundleOptions() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  const source = yield* path.fromFileUrl(guestUrl).pipe(
    Effect.flatMap((file) => fs.readFileString(file)),
    Effect.orElseSucceed(() => "")
  )

  const programs = extractPrograms(source)

  return {
    regenerate,
    description:
      "The ForkScript patchbay guest runtime as plain JavaScript, stripped from patchbay.guest.ts, plus the exact TypeScript source of each showcase program.",
    programs: [
      {
        name: "patchbayGuestSource",
        source: guestUrl,
        requires: guestEntries,
        isolate: "runPatch",
        doc: "runPatch(config): executes findExit, withdrawTwice, dragonStrike, or colorGraph under the wired handler and optional budgetCap middleware.",
      },
    ],
    appendix: [
      `export const patchbayProgram: string = ${programTemplateExpr}`,
      "",
      `export const programSources: Readonly<Record<"maze" | "race" | "odds" | "color", string>> = ${JSON.stringify(programs, null, 2)}`,
      "",
      `export const handlerSources: Readonly<Record<"cap" | "branch" | "aStar" | "mc" | "single", string>> = ${JSON.stringify(handlerSourceTemplates, null, 2)}`,
    ],
  }
})

export const expectedBundle = bundleOptions.pipe(Effect.flatMap((options) => compileGuestBundle(options)))
