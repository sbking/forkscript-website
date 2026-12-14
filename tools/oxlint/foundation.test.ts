// @effect-diagnostics nodeBuiltinImport:off -- These CLI integration tests own temporary workspaces and run the installed compilers.
import { spawnSync } from "node:child_process"
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

import { Schema } from "effect"
import { expect, it } from "vitest"

const root = path.resolve(import.meta.dirname, "../..")

const diagnostics = Schema.fromJsonString(
  Schema.Struct({
    diagnostics: Schema.Array(Schema.Struct({ filename: Schema.String, code: Schema.String, severity: Schema.String })),
  })
)

const cli = (cwd: string, name: string, args: readonly string[]) => {
  const { status, error, stdout, stderr } = spawnSync(path.join(root, "node_modules/.bin", name), args, {
    cwd,
    encoding: "utf-8",
    env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
  })

  if (error) {
    throw error
  }

  return { status, stdout, output: stdout + stderr }
}

const fixture = (run: (cwd: string) => void) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "forkscript-fence-"))

  try {
    for (const file of ["tools/oxlint", "oxlint.config.ts", "tsconfig.base.json", "package.json"]) {
      cpSync(path.join(root, file), path.join(cwd, file), { recursive: true })
    }

    symlinkSync(path.join(root, "node_modules"), path.join(cwd, "node_modules"), "dir")
    mkdirSync(path.join(cwd, "apps/gallery-web"), { recursive: true })
    symlinkSync(
      path.join(root, "apps/gallery-web/node_modules"),
      path.join(cwd, "apps/gallery-web/node_modules"),
      "dir"
    )
    writeFileSync(
      path.join(cwd, "tsconfig.json"),
      JSON.stringify({
        extends: "./tsconfig.base.json",
        include: ["apps/**/*.ts", "packages/**/*.ts", "scripts/**/*.ts"],
      })
    )

    run(cwd)
  } finally {
    rmSync(cwd, { force: true, recursive: true })
  }
}

const plant = (cwd: string, file: string, code: string) => {
  const target = path.join(cwd, file)
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, code)
}

const lint = (cwd: string, ...paths: readonly string[]) =>
  cli(cwd, "oxlint", ["-c", "oxlint.config.ts", "--deny-warnings", "--format=json", ...paths])

const typecheck = (cwd: string) => cli(cwd, "effect-tsgo", ["tsc", "--noEmit", "-p", "tsconfig.json"])

const domain = "packages/forkcheck-core/src/domain"

const runtime = "packages/forkscript-runtime/src"

const app = "apps/gallery-web/src"

it("rejects misplaced imports, view transport and positional identity in the actual workspace paths", () => {
  fixture((cwd) => {
    const expected: { filename: string; code: string; severity: string }[] = []

    const reject = (filename: string, code: string, rule: string) => {
      plant(cwd, filename, code)
      expected.push({ filename, code: rule, severity: "error" })
    }

    const browser = "rat-stack-boundaries(no-browser-server-imports)"
    const core = "rat-stack-boundaries(no-core-adapters)"
    const view = "rat-stack-patterns(effect-ui-view-boundaries)"
    reject(`${app}/client.ts`, 'import "node:fs"', browser)
    reject(`${app}/worker/vm.ts`, 'export const read = () => import("node:fs/promises")', browser)
    reject(
      `${app}/render/status.ts`,
      'export const status = () => globalThis.fetch("/status")',
      "rat-stack-boundaries(no-feature-transport)"
    )
    reject(
      `${app}/components/diagnostics.ts`,
      'import "@effect/ui-devtools"',
      "rat-stack-boundaries(no-devtools-in-production)"
    )
    reject(`${app}/components/markup.ts`, 'import "shiki"', "rat-stack-boundaries(no-code-snippets-in-runtime)")
    reject(
      `${app}/webmcp/integration.ts`,
      "export const register = agent.registerTool",
      "rat-stack-boundaries(no-hand-rolled-surface)"
    )
    reject(
      `${runtime}/cycle.ts`,
      'import "@forkscript-website/forkcheck-core"',
      "rat-stack-boundaries(no-cross-layer-imports)"
    )
    reject(`${app}/components/alias.ts`, 'import "#server.ts"', browser)
    reject(`${domain}/leak.ts`, 'import "../services/rust-runner.ts"', core)
    reject(`${domain}/node.ts`, 'import "node:os"', core)
    reject(`${runtime}/leak.ts`, 'import "node:http"', core)
    reject(`${domain}/remote.ts`, 'import "effect/unstable/http"', core)
    reject(
      `${app}/components/list.ts`,
      'export const load = () => fetch("/settings")',
      "rat-stack-boundaries(no-feature-transport)"
    )
    reject(
      `${app}/components/links.ts`,
      'export const items = rows.map((row, index) => h.button.key(index).on("click", row.select))',
      view
    )
    reject(
      `${app}/components/choices.ts`,
      'export const items = rows.map((row, i) => h.button.key(String(i)).on("click", row.select))',
      view
    )
    reject(
      `${app}/services/unscoped.ts`,
      'export class Store extends Context.Service<Store, string>()("Store") {}',
      "rat-stack-patterns(service-idiom)"
    )
    reject(
      `${app}/components/import-store.ts`,
      'import { makeStore } from "../services/store.ts"\n\nexport const store = makeStore()',
      "anti-slop-effect(no-service-constructor-imports)"
    )
    plant(
      cwd,
      `${app}/services/store.ts`,
      'import * as Effect from "effect/Effect"\n\nexport const makeStore = () => Effect.sync(() => new Map())'
    )
    reject(
      "scripts/gateway/globals.ts",
      "export const origin = window.location.origin",
      "rat-stack-boundaries(no-browser-globals-on-server)"
    )
    const report = lint(cwd, "apps", "packages", "scripts")

    expect(report.status, report.output).toBe(1)
    expect(Schema.decodeSync(diagnostics)(report.stdout).diagnostics).toEqual(expect.arrayContaining(expected))
  })
})

it("reports a floating Effect at the offending statement through effect-tsgo", () => {
  fixture((cwd) => {
    plant(
      cwd,
      `${domain}/floating.ts`,
      `import * as Effect from "effect/Effect"

export const write = Effect.gen(function* write() {
  Effect.log("lost")
  yield* Effect.void
})
`
    )

    const report = typecheck(cwd)
    expect(report.status, report.output).toBeGreaterThan(0)
    expect(report.output).toContain("floating.ts(4,")
    expect(report.output).toContain("TS377001")
    expect(report.output).toContain("floatingEffect")
  })
})

it("accepts server wiring, a Schema value and type with one public name, and a pure record factory", () => {
  fixture((cwd) => {
    plant(
      cwd,
      `${app}/server.ts`,
      `import * as NodeServices from "@effect/platform-node/NodeServices"
import * as Effect from "effect/Effect"

export const main = Effect.void.pipe(Effect.provide(NodeServices.layer))
`
    )
    plant(
      cwd,
      `${domain}/ticket.ts`,
      `import * as Schema from "effect/Schema"

const TicketSchema = Schema.Struct({ id: Schema.String })

export { TicketSchema as Ticket }

export type Ticket = typeof TicketSchema.Type
`
    )
    plant(cwd, `${app}/domain/point.ts`, "export const makePoint = (x: number, y: number) => ({ x, y })")
    plant(
      cwd,
      `${app}/components/point.ts`,
      'import { makePoint } from "../domain/point.ts"\n\nexport const point = makePoint(1, 2)'
    )

    const checked = typecheck(cwd)
    expect(checked.status, checked.output).toBe(0)
    const report = lint(cwd, "apps", "packages")
    expect(report.status, report.output).toBe(0)
    expect(Schema.decodeSync(diagnostics)(report.stdout).diagnostics).toEqual([])
  })
})
