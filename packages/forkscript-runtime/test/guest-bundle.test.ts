import { assert, describe, it } from "@effect/vitest"
import { Effect, FileSystem, Layer, Path, Predicate, Schema } from "effect"

import { ForkScriptVm } from "../src/forkscript-vm.ts"
import {
  guestBundleFreshness,
  isolateGuestFunction,
  renderGuestBundleModule,
  requireGuestFunctions,
  stripGuestSource,
  syncGuestBundle,
} from "../src/guest-bundle.ts"
import { failureOf } from "./failure-of.ts"

const guest = [
  'import type { Board } from "./Board.ts"',
  "",
  "/** A cell, as the guest sees it. */",
  "interface Cell {",
  "  readonly row: number",
  "  readonly col: number",
  "}",
  "",
  "type Score =",
  '  | { readonly kind: "win" }',
  '  | { readonly kind: "lose" }',
  "",
  "function score(cells: ReadonlyArray<Cell>, limit: number): number {",
  "  let total = 0 as number",
  "  for (const cell of cells) total += cell.row * cell.col",
  "  if (total > limit) return (null as unknown as { readonly over: number }).over",
  "  return total satisfies number",
  "}",
  "",
  "async function drive<T extends Cell>(cells: Array<T>): Promise<Score> {",
  '  return score(cells, 10) > 5 ? { kind: "win" } : { kind: "lose" }',
  "}",
  "",
].join("\n")

const lineOf = (text: string, needle: string): number => text.split("\n").findIndex((line) => line.includes(needle)) + 1

const decodeJsonString = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.String))

const exported = (module: string, name: string): string => {
  const prefix = `export const ${name}: string = `
  const line = module.split("\n").find((candidate) => candidate.startsWith(prefix))

  assert.isDefined(line, `no export ${name}`)

  return decodeJsonString(line.slice(prefix.length))
}

const BUNDLE_PATH = "/app/src/guest/board.guest.bundle.ts"

describe("GuestBundle", () => {
  it.effect("strips types line for line, so every token stays on its source line", () =>
    Effect.gen(function* stripsLineForLine() {
      const js = yield* stripGuestSource(guest, "board.guest.ts")
      assert.strictEqual(js.split("\n").length, guest.split("\n").length)

      for (const needle of ["function score(", "let total = 0", "(null", "return total", "async function drive"]) {
        assert.strictEqual(lineOf(js, needle), lineOf(guest, needle), needle)
      }

      assert.notInclude(js, "interface")
      assert.notInclude(js, "satisfies")
      assert.notInclude(js, "import")
    })
  )

  it.effect("keeps a VM diagnostic on the guest source's line", () =>
    Effect.gen(function* keepsDiagnosticLine() {
      const vm = yield* ForkScriptVm
      const js = yield* stripGuestSource(guest)
      const error = yield* failureOf(vm.execute(`${js}\nreturn score([{ row: 4, col: 4 }], 10)`))
      assert.strictEqual(error._tag, "VmExecutionError")
      assert.include(error.message, "reading 'over'")
      assert.strictEqual(Predicate.isTagged(error, "VmExecutionError") ? error.location?.line : undefined, 16)
      assert.strictEqual(lineOf(guest, "(null"), 16)
    }).pipe(Effect.provide(ForkScriptVm.layer))
  )

  it.effect("refuses module syntax and syntax errors, naming the line", () =>
    Effect.gen(function* refusesModuleSyntax() {
      const moduleError = yield* failureOf(stripGuestSource("const a = 1\n\nexport const b = 2\n", "x.guest.ts"))
      assert.strictEqual(moduleError._tag, "GuestBundleError")
      assert.strictEqual(moduleError.stage, "strip")
      assert.strictEqual(moduleError.reason, "moduleSyntax")
      assert.strictEqual(moduleError.file, "x.guest.ts")
      assert.strictEqual(moduleError.line, 3)
      assert.strictEqual(
        moduleError.message,
        "x.guest.ts line 3 is module syntax; a guest may only import and export types"
      )
      const broken = yield* failureOf(stripGuestSource("const = 1", "x.guest.ts"))
      assert.strictEqual(broken.reason, "parse")
      assert.instanceOf(broken.cause, Error)
      assert.match(broken.message, /^x\.guest\.ts doesn't parse: /u)
    })
  )

  it.effect("checks entry points and isolates one function, blanking the other lines", () =>
    Effect.gen(function* isolatesOneFunction() {
      const js = yield* stripGuestSource(guest)
      yield* requireGuestFunctions(js, ["score", "drive"])
      const missing = yield* failureOf(requireGuestFunctions(js, ["score", "solve", "explore"], "b.guest.ts"))
      assert.strictEqual(missing.message, "b.guest.ts has no top-level function solve, explore")

      const drive = yield* isolateGuestFunction(js, "drive")
      const lines = drive.split("\n")
      assert.strictEqual(lines.length, guest.split("\n").length)
      assert.notInclude(drive, "function score(")
      assert.isTrue(lines[19]?.startsWith("async function drive(") === true)
      assert.strictEqual(lines[21], "}")
      assert.isTrue(lines.every((line, index) => line === "" || (index >= 19 && index <= 21)))
      const unclosed = yield* failureOf(isolateGuestFunction("function open() {\n  return 1\n", "open"))
      assert.strictEqual(unclosed.message, "function open in the guest never closes")
    })
  )

  it.effect("renders a deterministic module of string literals that hold the programs byte for byte", () =>
    Effect.gen(function* rendersDeterministicModule() {
      const js = yield* stripGuestSource(guest)

      const spec = {
        sources: ["board.guest.ts"],
        regenerate: "pnpm --filter @forkscript-website/board-web build:guest",
        exports: [
          { name: "boardGuestSource", doc: "Every function.", code: js },
          { name: "driveGuestSource", code: yield* isolateGuestFunction(js, "drive") },
        ],
        appendix: [`export const driveProgram: string = \`\${driveGuestSource}\\nreturn drive(cells)\``],
      }

      const text = renderGuestBundleModule(spec)
      assert.strictEqual(renderGuestBundleModule(spec), text)
      assert.isTrue(text.endsWith("`\n"))
      assert.isTrue(
        text.startsWith(
          "// Generated by scripts/build-guest.ts from board.guest.ts: do not edit.\n" +
            "// Regenerate with `pnpm --filter @forkscript-website/board-web build:guest`.\n\n/**\n"
        )
      )
      assert.include(text, '\n/** Every function. */\nexport const boardGuestSource: string = "')
      assert.strictEqual(exported(text, "boardGuestSource"), js)
      assert.strictEqual(exported(text, "driveGuestSource").split("\n").length, guest.split("\n").length)
      assert.lengthOf(
        text.split("\n").filter((line) => line.includes("function score(")),
        1
      )
      assert.throws(() => {
        renderGuestBundleModule({ ...spec, exports: [{ name: "not-a-name", code: "" }] })
      })
    })
  )

  it("compares a checked-in bundle with what its sources render to", () => {
    assert.strictEqual(guestBundleFreshness("a", "a"), "fresh")
    assert.strictEqual(guestBundleFreshness("a", "b"), "stale")
    assert.strictEqual(guestBundleFreshness(undefined, "b"), "missing")
  })

  it.effect("keeps a source URL and its original path conversion failure", () =>
    Effect.gen(function* recordsPathFailure() {
      const source = new URL("https://example.org/guest.ts")

      const failure = yield* failureOf(
        syncGuestBundle({
          bundle: new URL("file:///app/bundle.ts"),
          programs: [{ name: "guest", source }],
          check: true,
          regenerate: "pnpm build:guest",
        }).pipe(Effect.provide(Layer.merge(FileSystem.layerNoop({}), Path.layer)))
      )

      assert.strictEqual(failure.stage, "resolve")
      assert.strictEqual(failure.file, source.href)
      assert.instanceOf(failure.cause, Error)
    })
  )

  it.effect("syncs a bundle: writes it when it changed, and under `check` fails when it's stale or missing", () =>
    Effect.gen(function* syncsBundle() {
      const files = new Map<string, string>([["/app/src/guest/board.guest.ts", guest]])

      const fileSystem = Layer.mergeAll(
        FileSystem.layerNoop({
          exists: (path) => Effect.succeed(files.has(path)),
          readFileString: (path) => Effect.sync(() => files.get(path) ?? ""),
          writeFileString: (path, data) =>
            Effect.sync(() => {
              files.set(path, data)
            }),
        }),
        Path.layer
      )

      const options = {
        bundle: new URL("file:///app/src/guest/board.guest.bundle.ts"),
        regenerate: "pnpm build:guest",
        programs: [
          { name: "boardGuestSource", source: new URL("file:///app/src/guest/board.guest.ts"), requires: ["score"] },
          {
            name: "driveGuestSource",
            source: new URL("file:///app/src/guest/board.guest.ts"),
            isolate: "drive",
          },
        ],
      }

      const sync = (check: boolean) => syncGuestBundle({ ...options, check }).pipe(Effect.provide(fileSystem))

      const missing = yield* failureOf(sync(true))
      assert.strictEqual(missing.reason, "missing")
      assert.strictEqual(missing.message, "board.guest.bundle.ts is missing: run `pnpm build:guest`")
      assert.strictEqual(yield* sync(false), "written")
      const bundle = files.get(BUNDLE_PATH) ?? ""
      assert.isTrue(bundle.startsWith("// Generated by scripts/build-guest.ts from board.guest.ts: do not edit."))
      assert.strictEqual(exported(bundle, "boardGuestSource"), yield* stripGuestSource(guest))
      assert.strictEqual(yield* sync(true), "up to date")
      assert.strictEqual(yield* sync(false), "up to date")

      files.set("/app/src/guest/board.guest.ts", guest.replace("total > limit", "total >= limit"))
      const stale = yield* failureOf(sync(true))
      assert.strictEqual(stale.reason, "stale")
      assert.strictEqual(stale.message, "board.guest.bundle.ts is stale: run `pnpm build:guest`")
      assert.strictEqual(files.get(BUNDLE_PATH), bundle)
      assert.strictEqual(yield* sync(false), "written")
      assert.include(files.get(BUNDLE_PATH) ?? "", "total >= limit")

      files.set("/app/src/guest/board.guest.ts", "function drive() {\n}\n")
      const broken = yield* failureOf(sync(false))
      assert.strictEqual(broken.message, "board.guest.ts has no top-level function score")
    })
  )
})
