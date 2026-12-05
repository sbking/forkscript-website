import { compileGuestBundle } from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Effect } from "effect"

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

const description =
  "ForkParse's modular guest engine as plain JavaScript, line for line with its TypeScript sources " +
  "(`parse.core.guest.ts`, `english.guest.ts`, `bnf.guest.ts`, `regex.guest.ts`, `parse.guest.ts`). " +
  "String literals, so every host build (Node, Vitest, SSR, minified browser bundles, and the worker) " +
  "ships them byte for byte."

export const bundleOptions = Effect.succeed({
  bundle: bundleUrl,
  regenerate,
  description,
  programs: guestModuleFiles.map((entry) => ({
    name: entry.name,
    source: guestUrl(entry.file),
    requires: entry.requires,
    doc: entry.doc,
  })),
  appendix: [
    "/** The complete guest engine joined in deterministic module order, ready for `ParseEngine` and `EngineCode`. */",
    "export const parseEngineSource: string = [",
    "  parseCoreSource,",
    "  englishParserSource,",
    "  bnfParserSource,",
    "  regexMatcherSource,",
    "  parseEntrySource,",
    '].join("\\n")',
  ],
})

export const expectedBundle = bundleOptions.pipe(Effect.flatMap(compileGuestBundle))
