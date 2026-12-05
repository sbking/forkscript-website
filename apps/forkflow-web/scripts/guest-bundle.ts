/**
 * What `workflow.guest.bundle.ts` is built from: the workflow unit (what a seal carries), the interactive driver, and
 * each straight-line workflow's TypeScript for the source panel. `build-guest.ts` writes it; `test/GuestBundle.test.ts`
 * checks it is fresh.
 */
import type { SyncGuestBundleOptions } from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Effect, FileSystem, Path } from "effect"

export const guestUrl = new URL("../src/guest/workflow.guest.ts", import.meta.url)
export const bundleUrl = new URL("../src/guest/workflow.guest.bundle.ts", import.meta.url)
export const regenerate = "pnpm --filter @forkscript-website/forkflow-web build:guest"

/** The guest's two top-level entry functions. */
export const guestEntries = ["workflowUnit", "driveSession"] as const

/** The nested workflow functions the page shows as source, by the export that carries each one's TypeScript. */
export const workflowFunctions = [
  { name: "taxReturn", exportName: "taxReturnTypeScript" },
  { name: "spendApproval", exportName: "spendApprovalTypeScript" },
  { name: "dunningRecovery", exportName: "dunningRecoveryTypeScript" },
] as const

/**
 * `function <name>(...)` nested one level inside `workflowUnit`, through its closing brace, exactly as written in the
 * TypeScript source and dedented by the nesting's two spaces. Line 1 of the result is the declaration.
 */
export const workflowExcerpt = (source: string, name: string): string => {
  const lines = source.split("\n")
  const start = lines.findIndex((line) => line.startsWith(`  function ${name}(`))
  const end = lines.findIndex((line, index) => index > start && line === "  }")
  return start < 0 || end < 0
    ? ""
    : lines
        .slice(start, end + 1)
        .map((line) => line.slice(2))
        .join("\n")
}

/** The bundle's programs and appendix, read from the guest source. */
export const guestBundleOptions: Effect.Effect<
  Omit<SyncGuestBundleOptions, "bundle" | "check">,
  never,
  FileSystem.FileSystem | Path.Path
> = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const source = yield* path.fromFileUrl(guestUrl).pipe(
    Effect.flatMap((file) => fs.readFileString(file)),
    Effect.orElseSucceed(() => "")
  )
  return {
    regenerate,
    description:
      "ForkFlow's guest as plain JavaScript, line for line with `workflow.guest.ts`: the workflow unit " +
      "(three straight-line workflows and the `flow` runtime they call, which a portable seal carries) and the " +
      "interactive driver that wakes it. String literals, so every host build (Node, Vitest, SSR, minified browser " +
      "bundles and the worker) ships them byte for byte.",
    programs: [
      {
        name: "unitGuestSource",
        source: guestUrl,
        requires: guestEntries,
        isolate: "workflowUnit",
        doc: "`function workflowUnit(workflowId)` and nothing else: what a seal carries.",
      },
      {
        name: "driverGuestSource",
        source: guestUrl,
        isolate: "driveSession",
        doc: "`async function driveSession(workflowId, token)`, the interactive driver.",
      },
    ],
    appendix: [
      "/** The workflow unit as a program: binds `workflowId`; evaluates to the root continuation's sealed token. */",
      "export const workflowUnitProgram: string = `${unitGuestSource}\\nreturn workflowUnit(workflowId)`",
      "",
      "/** The driver as a program: binds `workflowId` and `token` and serves commands through `exchange`. */",
      "export const driverProgram: string = `${driverGuestSource}\\nawait driveSession(workflowId, token);\\nreturn null`",
      ...workflowFunctions.flatMap(({ exportName, name }) => [
        "",
        `/** \`${name}\` as written in TypeScript, for the source panel. */`,
        `export const ${exportName}: string = ${JSON.stringify(workflowExcerpt(source, name))}`,
      ]),
    ],
  }
})
