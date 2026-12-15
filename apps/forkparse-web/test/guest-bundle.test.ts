import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import { stripGuestSource } from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Effect, FileSystem, Path } from "effect"

import { syncParseBundle, bundleUrl, expectedBundle, guestModuleFiles, guestUrl } from "../scripts/guest-bundle.ts"
import { fullEngine, handlerExcerpt, matcherExcerpt, readingExcerpts } from "../src/components/engine-code.ts"
import { specimenIds } from "../src/domain/parse.ts"
import {
  bnfParserSource,
  englishParserSource,
  parseCoreSource,
  parseEngineSource,
  parseTypedSource,
  parseEntrySource,
  regexMatcherSource,
} from "../src/guest/parse.guest.bundle.ts"
import { present } from "./fixtures.ts"

const readSource = (url: URL) =>
  Effect.gen(function* readModule() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    return yield* fs.readFileString(yield* path.fromFileUrl(url))
  })

const bundledSources: Readonly<Record<(typeof guestModuleFiles)[number]["name"], string>> = {
  parseCoreSource,
  englishParserSource,
  bnfParserSource,
  regexMatcherSource,
  parseEntrySource,
}

const names = (specimen: (typeof specimenIds)[number], forks?: ReadonlySet<string>) =>
  readingExcerpts(specimen, forks).map((code) => code.title)

layer(NodeServices.layer)("guest bundle", (it) => {
  it.effect("is exactly what its source compiles to (run `build:guest` after editing the engine)", () =>
    Effect.gen(function* exactlyWhatSourceCompilesRunBuild() {
      assert.strictEqual(yield* readSource(bundleUrl), yield* expectedBundle)
      assert.strictEqual(yield* syncParseBundle(true), "up to date")
    })
  )

  it.effect("keeps each guest module line for line with its TypeScript source", () =>
    Effect.gen(function* keepsGuestModuleLineLineTypescript() {
      const parts: string[] = []
      const typed: string[] = []

      for (const entry of guestModuleFiles) {
        const source = yield* readSource(guestUrl(entry.file))
        const compiled = yield* stripGuestSource(source, entry.file)
        assert.strictEqual(bundledSources[entry.name], compiled, entry.file)
        assert.strictEqual(compiled.split("\n").length, source.split("\n").length, entry.file)
        parts.push(compiled)
        typed.push(source)
      }

      assert.strictEqual(parseTypedSource, typed.join("\n"))
      assert.strictEqual(parseEngineSource, parts.join("\n"))
      const entryLines = parseEntrySource.split("\n")
      const entrySource = (yield* readSource(guestUrl("parse.guest.ts"))).split("\n")
      const at = entryLines.findIndex((line) => line.startsWith("function runParse("))
      assert.isAtLeast(at, 0)
      assert.include(present(entrySource[at]), "function runParse(")
      assert.notInclude(parseEngineSource, ".toString()")
    })
  )

  it("shows a short object-form handler, choose first, that resumes per alternative and aborts per failure", () => {
    const handler = handlerExcerpt()
    assert.isAtMost(handler.lines.length, 42)
    const text = handler.lines.join("\n")
    assert.match(present(handler.lines[0]), /^const handler = Fx\.handler\(Parse, \{$/u)
    assert.notInclude(text, "() => ({")
    assert.strictEqual(present(fullEngine()[0]).lines[0], "const Parse = Fx.define<{")
    assert.notMatch(parseEngineSource, /\bp\.(?:choose|fail)\(|const p = /u)
    const at = (needle: string) => handler.lines.findIndex((line) => line.includes(needle))
    assert.strictEqual(at("choose: "), 1)
    assert.isBelow(at("choose: "), at("fail: "))
    assert.isBelow(at("fail: "), at("return: "))
    assert.isBelow(at("k.resume(alt)"), 12)
    assert.isBelow(at("k.abort(reason)"), 22)
    assert.include(text, "finally")
    assert.include(text, "Fx.use(handler).run(guarded)")
    assert.include(text, "!stopped()")
    assert.notInclude(text, "log.value")
  })

  it("cuts every excerpt from the bundle, each line short enough for the ledger column", () => {
    const excerpts = [...fullEngine(), handlerExcerpt(), ...specimenIds.flatMap((id) => readingExcerpts(id))]
    assert.lengthOf(fullEngine(), 5)

    for (const code of excerpts) {
      assert.isAbove(code.lines.length, code.title === "Parse effect" ? 0 : 3, code.title)
      assert.notMatch(present(code.lines[0]), /is missing from the engine bundle/u, code.title)

      for (const [i, line] of code.lines.entries()) {
        assert.isAtMost(line.length, 64, `${code.title} line ${code.start + i}: ${line}`)
      }
    }

    const whole = fullEngine().map((code) => code.lines.join("\n"))
    assert.deepStrictEqual(
      fullEngine().map((code) => code.title),
      ["Parse effect", "Multiverse handler", "English parser", "BNF parser", "Regex matcher"]
    )
    assert.deepStrictEqual(fullEngine()[1], handlerExcerpt())
    assert.include(whole[1], "choose: (count, label, pos, meta, k) => {")
    assert.include(whole[1], "fail: (reason, pos, detail, k) => {")
    assert.include(whole[4], 'Parse.choose(2, node.src, pos, meta("quantifier"))')
    assert.include(whole[4], "function matchNode(node: RegexNode): void")
    assert.include(whole[4], "tracePartition()")
    assert.include(whole[4], "≠")
    assert.notMatch(whole[4], /\bm\(|\bshow\(\)|node\.t\b|!= /u)
    assert.include(whole[3], "depth cap")
    assert.include(whole[3], "left-recursive cycle")
    assert.include(whole[2], "attach PP to NP")
  })

  it("shows each specimen's readings beside a short, traceable parser with readable names", () => {
    assert.deepStrictEqual(names("telescope"), ["parseNounPhrase", "parseVerbPhrase"])
    assert.deepStrictEqual(names("timeflies"), ["tagWord", "parseNounPhrase"])
    assert.deepStrictEqual(names("timeflies", new Set(["POS time", "attach PP to VP"])), ["tagWord", "parseVerbPhrase"])
    assert.deepStrictEqual(names("timeflies", new Set(["attach PP to NP"])), ["tagWord", "parseNounPhrase"])
    assert.deepStrictEqual(names("timeflies", new Set(["POS time", "attach PP to NP", "attach PP to VP"])), [
      "tagWord",
      "parseNounPhrase",
      "parseVerbPhrase",
    ])
    assert.deepStrictEqual(names("timeflies", new Set(["POS buffalo", "attach RelClause"])), [
      "tagWord",
      "attachRelClause",
    ])
    assert.deepStrictEqual(names("precedence"), ["deriveRule", "deriveSequence"])
    assert.deepStrictEqual(names("redos"), [])

    const shownExcerpts = [
      ...readingExcerpts("telescope"),
      ...readingExcerpts("timeflies", new Set(["attach RelClause"])),
      ...readingExcerpts("precedence"),
      matcherExcerpt(),
    ]

    for (const code of shownExcerpts) {
      const text = code.lines.join("\n")
      assert.isAtMost(code.lines.length, 28, code.title)

      for (const line of code.lines) {
        assert.isAtMost(line.length, 54, `${code.title}: ${line}`)
      }

      assert.match(present(code.lines[0]), new RegExp(`^function ${code.title}\\(`, "u"), code.title)
      assert.match(present(code.lines.at(-1)), /^\}$/u, code.title)
      assert.include(text, "Parse.choose(", code.title)
      assert.notMatch(text, /\b(?:cat|npAt|vpAt|ppAt|np|vp|pp)\(\)/u, code.title)
    }

    const verbPhrase = present(readingExcerpts("telescope")[1]).lines.join("\n")
    assert.include(verbPhrase, 'Parse.choose(2, "attach PP to VP", pos)')
    assert.include(present(readingExcerpts("telescope")[0]).lines.join("\n"), 'Parse.choose(2, "attach PP to NP", pos)')
    const [derive, sequence] = readingExcerpts("precedence").map((code) => code.lines.join("\n"))
    assert.include(derive, "enterRule(sym.text, from, to)")
    assert.include(derive, "Parse.choose(alts.length, tag, from)")
    assert.include(sequence, "Parse.choose(ends.length, label, at)")
    assert.isAtMost(
      readingExcerpts("precedence").reduce((lines, code) => lines + code.lines.length, 0),
      48
    )
    const quantify = matcherExcerpt().lines.join("\n")
    assert.include(quantify, 'Parse.choose(2, node.src, pos, meta("quantifier"))')
    assert.include(quantify, "matchNode(node.body)")
    assert.include(
      present(readingExcerpts("telescope")[0]).lines.join("\n"),
      "// 1 attaches here. 0 passes the PP outward."
    )
    assert.include(verbPhrase, "// 0 attaches to the verb. 1 stops here.")
    assert.isAtMost(matcherExcerpt().lines.length, 18)
    const telescope = readingExcerpts("telescope")
    assert.isAtMost(
      telescope.reduce((lines, code) => lines + code.lines.length, 0),
      28
    )
  })

  it.effect("keeps every guest source free of non-null assertion clutter", () =>
    Effect.gen(function* keepsEveryGuestSourceFreeNon() {
      for (const entry of guestModuleFiles) {
        const source = yield* readSource(guestUrl(entry.file))
        assert.notMatch(source, /[A-Za-z0-9_)\]]!(?!=)/u, entry.file)
      }
    })
  )

  it("never names the toolchain or the platform in the code the page shows", () => {
    const shown = [...fullEngine(), ...specimenIds.flatMap((id) => readingExcerpts(id))]
      .flatMap((code) => code.lines)
      .join("\n")

    assert.notMatch(parseEngineSource, /effscript/iu)
    assert.notMatch(shown, /Web Worker|rendered on the server|\bSSR\b|algebraic effect handler/iu)
  })
})
