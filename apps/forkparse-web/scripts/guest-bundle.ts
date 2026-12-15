import {
  GuestBundleError,
  guestBundleFreshness,
  renderGuestBundleModule,
  requireGuestFunctions,
  stripGuestSource,
} from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Effect, FileSystem, Path } from "effect"

export const bundleUrl = new URL("../src/guest/parse.guest.bundle.ts", import.meta.url)

export const regenerate = "pnpm run build:guest"

export const guestModuleFiles = [
  {
    name: "parseCoreSource",
    file: "parse.core.guest.ts",
    doc: "The `Parse` effect, multiverse handler (`explore`), shared limits, diagnostics, and tree builders.",
    requires: ["explore"],
  },
  {
    name: "englishParserSource",
    file: "english.guest.ts",
    doc: "English lexicon reader, phrase-structure parser (`englishParser`), and gloss generator.",
    requires: ["englishParser", "englishReport"],
  },
  {
    name: "bnfParserSource",
    file: "bnf.guest.ts",
    doc: "BNF grammar reader, left-recursion-safe interpreter (`bnfParser`), and arithmetic evaluator.",
    requires: ["bnfParser", "grammarReport"],
  },
  {
    name: "regexMatcherSource",
    file: "regex.guest.ts",
    doc: "Regex pattern parser, direct-style backtracking matcher (`matcher`), and scaling benchmark.",
    requires: ["matcher", "regexReport"],
  },
  {
    name: "parseEntrySource",
    file: "parse.guest.ts",
    doc: "`function runParse(request)`: dispatches specimens and surfaces user diagnostics.",
    requires: ["runParse"],
  },
] as const

export const guestUrl = (file: string) => new URL(`../src/guest/${file}`, import.meta.url)

const bundleError = (file: string) => (cause: Error) =>
  new GuestBundleError({ file, message: `${file} · ${cause.message}`, cause })

export const expectedBundle = Effect.gen(function* render() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const modules = []
  const typed: string[] = []

  for (const { file, name, doc, requires } of guestModuleFiles) {
    const readError = bundleError(file)
    const source = yield* path.fromFileUrl(guestUrl(file)).pipe(Effect.mapError(readError))
    const text = yield* fs.readFileString(source).pipe(Effect.mapError(readError))
    const code = yield* stripGuestSource(text, file)
    yield* requireGuestFunctions(code, requires, file)
    modules.push({ name, code, doc })
    typed.push(text)
  }

  return renderGuestBundleModule({
    sources: guestModuleFiles.map(({ file }) => file),
    regenerate,
    description: "ForkParse’s executable modules and their original TypeScript in the same order.",
    exports: [...modules, { name: "parseTypedSource", code: typed.join("\n") }],
    appendix: [
      "export const parseEngineSource: string = [",
      ...modules.map(({ name }) => `  ${name},`),
      '].join("\\n")',
    ],
  })
})

export const syncParseBundle = (check: boolean) =>
  Effect.gen(function* sync() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const fail = bundleError("parse.guest.bundle.ts")
    const file = yield* path.fromFileUrl(bundleUrl).pipe(Effect.mapError(fail))
    const expected = yield* expectedBundle
    const exists = yield* fs.exists(file).pipe(Effect.mapError(fail))
    const current = exists ? yield* fs.readFileString(file).pipe(Effect.mapError(fail)) : undefined
    const freshness = guestBundleFreshness(current, expected)

    if (freshness === "fresh") {
      return "up to date"
    }

    if (check) {
      return yield* new GuestBundleError({
        stage: "check",
        reason: freshness,
        file: path.basename(file),
        message: `${path.basename(file)} is ${freshness}: run ${regenerate}`,
      })
    }

    yield* fs.writeFileString(file, expected).pipe(Effect.mapError(fail))

    return "written"
  })
