import type { SyncGuestBundleOptions } from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Effect, FileSystem, Path } from "effect"

export const guestUrl = new URL("../src/guest/workflow.guest.ts", import.meta.url)

export const bundleUrl = new URL("../src/guest/workflow.guest.bundle.ts", import.meta.url)

export const regenerate = "pnpm --filter @forkscript-website/forkflow-web build:guest"

export const guestEntries = ["workflowUnit", "driveSession"] as const

export const workflowFunctions = [
  { name: "taxReturn", exportName: "taxReturnTypeScript" },
  { name: "spendApproval", exportName: "spendApprovalTypeScript" },
  { name: "dunningRecovery", exportName: "dunningRecoveryTypeScript" },
] as const

export const workflowExcerpt = (source: string, name: string): string => {
  const lines = source.split("\n")
  const start = lines.findIndex((line) => line.startsWith(`  function ${name}(`))
  const end = lines.findIndex((line, index) => index > start && line === "  }")

  return start === -1 || end === -1
    ? ""
    : lines
        .slice(start, end + 1)
        .map((line) => line.slice(2))
        .join("\n")
}

export const guestBundleOptions: Effect.Effect<
  Omit<SyncGuestBundleOptions, "bundle" | "check">,
  never,
  FileSystem.FileSystem | Path.Path
> = Effect.gen(function* runGuestBundleOptions() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  const source = yield* path.fromFileUrl(guestUrl).pipe(
    Effect.flatMap((file) => fs.readFileString(file)),
    Effect.orElseSucceed(() => "")
  )

  const contract = source
    .split("\n")
    .find((line) => line.startsWith("  const Flow = Fx.define<"))
    ?.trim()

  if (contract === undefined) {
    return yield* Effect.die(new Error("Missing typed Flow effect declaration"))
  }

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
      `export const workflowUnitProgram: string = \`\${unitGuestSource}\\nreturn workflowUnit(workflowId)\``,
      "",
      "/** The driver as a program: binds `workflowId` and `token` and serves commands through `exchange`. */",
      `export const driverProgram: string = \`\${driverGuestSource}\\nawait driveSession(workflowId, token);\\nreturn null\``,
      "",
      `export const flowContractTypeScript: string = ${JSON.stringify(contract)}`,
      ...workflowFunctions.flatMap(({ exportName, name }) => [
        "",
        `/** \`${name}\` as written in TypeScript, for the source panel. */`,
        `export const ${exportName}: string = ${JSON.stringify(workflowExcerpt(source, name))}`,
      ]),
    ],
  }
})
