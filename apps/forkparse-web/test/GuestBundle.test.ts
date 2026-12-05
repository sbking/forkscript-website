/**
 * The engine reaches the VM as a string literal generated from `src/guest/parse.guest.ts`, never as
 * `Function.prototype.toString` of bundled code, so a minifier can't change what the VM runs. These tests keep the
 * checked-in bundle in step with its source, and the excerpts the page shows in step with the bundle.
 */
import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import { stripGuestSource, syncGuestBundle } from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Effect, FileSystem, Path } from "effect"

import { bundleOptions, bundleUrl, expectedBundle, guestModuleFiles, guestUrl } from "../scripts/guest-bundle.ts"
import { fullEngine, handlerExcerpt, matcherExcerpt, readingExcerpts } from "../src/components/EngineCode.ts"
import { specimenIds } from "../src/domain/Parse.ts"
import {
  bnfParserSource,
  englishParserSource,
  parseCoreSource,
  parseEngineSource,
  parseEntrySource,
  regexMatcherSource,
} from "../src/guest/parse.guest.bundle.ts"

const readSource = (url: URL) =>
  Effect.gen(function* () {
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

layer(NodeServices.layer)("guest bundle", (it) => {
  it.effect("is exactly what its source compiles to (run `build:guest` after editing the engine)", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* readSource(bundleUrl), yield* expectedBundle)
      const options = yield* bundleOptions
      assert.strictEqual(yield* syncGuestBundle({ ...options, check: true }), "up to date")
    })
  )

  it.effect("keeps each guest module line for line with its TypeScript source", () =>
    Effect.gen(function* () {
      const parts: Array<string> = []
      for (const entry of guestModuleFiles) {
        const source = yield* readSource(guestUrl(entry.file))
        const compiled = yield* stripGuestSource(source, entry.file)
        assert.strictEqual(bundledSources[entry.name], compiled, entry.file)
        assert.strictEqual(compiled.split("\n").length, source.split("\n").length, entry.file)
        parts.push(compiled)
      }
      assert.strictEqual(parseEngineSource, parts.join("\n"))
      const entryLines = parseEntrySource.split("\n")
      const entrySource = (yield* readSource(guestUrl("parse.guest.ts"))).split("\n")
      const at = entryLines.findIndex((line) => line.startsWith("function runParse("))
      assert.isAtLeast(at, 0)
      assert.include(entrySource[at]!, "function runParse(")
      assert.notInclude(parseEngineSource, ".toString()")
    })
  )

  it("shows a short object-form handler, choose first, that resumes per alternative and aborts per failure", () => {
    const handler = handlerExcerpt()
    assert.isAtMost(handler.lines.length, 42)
    const text = handler.lines.join("\n")
    assert.match(handler.lines[0]!, /^const handler = Fx\.handler\(Parse, \{$/)
    assert.notInclude(text, "() => ({")
    assert.deepStrictEqual(fullEngine()[1]!.lines, ['const Parse = Fx.define("Parse")'])
    assert.notMatch(parseEngineSource, /\bp\.(choose|fail)\(|const p = /)
    // choose, then fail, then return, then guarded() + Fx.use(handler).run(guarded).
    const at = (needle: string) => handler.lines.findIndex((line) => line.includes(needle))
    assert.strictEqual(at("choose: "), 1)
    assert.isBelow(at("choose: "), at("fail: "))
    assert.isBelow(at("fail: "), at("return: "))
    assert.isBelow(at("k.resume(alt)"), 12)
    assert.isBelow(at("k.abort(reason)"), 22)
    assert.include(text, "finally")
    assert.include(text, "Fx.use(handler).run(guarded)")
    // The cap and the log are named helpers, not a page of bookkeeping.
    assert.include(text, "!stopped()")
    assert.notInclude(text, "log.value")
  })

  it("cuts every excerpt from the bundle, each line short enough for the ledger column", () => {
    const excerpts = [...fullEngine(), handlerExcerpt(), ...specimenIds.flatMap((id) => readingExcerpts(id))]
    assert.lengthOf(fullEngine(), 5)
    for (const code of excerpts) {
      assert.isAbove(code.lines.length, code.title === "Parse effect" ? 0 : 3, code.title)
      assert.notMatch(code.lines[0]!, /is missing from the engine bundle/, code.title)
      code.lines.forEach((line, i) => assert.isAtMost(line.length, 80, `${code.title} line ${code.start + i}: ${line}`))
    }
    const whole = fullEngine().map((code) => code.lines.join("\n"))
    // The dialog opens on the handler, then the effect it handles, then the three parsers.
    assert.deepStrictEqual(
      fullEngine().map((code) => code.title),
      ["Multiverse handler", "Parse effect", "English parser", "BNF parser", "Regex matcher"]
    )
    assert.deepStrictEqual(fullEngine()[0], handlerExcerpt())
    // The handler's clauses declare every parameter explicitly so the handler's `k` always lands after them.
    assert.include(whole[0], "choose: (count, label, pos, meta, k) => {")
    assert.include(whole[0], "fail: (reason, pos, detail, k) => {")
    assert.include(whole[4], 'Parse.choose(2, node.src, pos, meta("quantifier"))')
    // The matcher reads like the parsers: named helpers, quoted mismatches, no one-letter shorthand.
    assert.include(whole[4], "function matchNode(node)")
    assert.include(whole[4], "tracePartition()")
    assert.include(whole[4], "≠")
    assert.notMatch(whole[4], /\bm\(|\bshow\(\)|node\.t\b|!= /)
    assert.include(whole[3], "depth cap")
    assert.include(whole[3], "left-recursive cycle")
    assert.include(whole[2], "attach PP to NP")
  })

  it("shows each specimen's readings beside a short, traceable parser with readable names", () => {
    const names = (specimen: (typeof specimenIds)[number], forks?: ReadonlySet<string>) =>
      readingExcerpts(specimen, forks).map((code) => code.title)
    assert.deepStrictEqual(names("telescope"), ["parseNounPhrase", "parseVerbPhrase"])
    assert.deepStrictEqual(names("timeflies"), ["tagWord", "parseNounPhrase"])
    // A Time Flies reading that attached its PP to the VP shows the verb phrase's fork instead.
    assert.deepStrictEqual(names("timeflies", new Set(["POS time", "attach PP to VP"])), ["tagWord", "parseVerbPhrase"])
    assert.deepStrictEqual(names("timeflies", new Set(["attach PP to NP"])), ["tagWord", "parseNounPhrase"])
    // A reading with one PP on the VP and another on an NP shows both phrases, so every marked fork has its line.
    assert.deepStrictEqual(names("timeflies", new Set(["POS time", "attach PP to NP", "attach PP to VP"])), [
      "tagWord",
      "parseNounPhrase",
      "parseVerbPhrase",
    ])
    // A reading with a reduced relative clause fork shows `attachRelClause` beside `tagWord`.
    assert.deepStrictEqual(names("timeflies", new Set(["POS buffalo", "attach RelClause"])), [
      "tagWord",
      "attachRelClause",
    ])
    assert.deepStrictEqual(names("precedence"), ["deriveRule", "deriveSequence"])
    assert.deepStrictEqual(names("redos"), [])
    const shownExcerpts = [
      ...readingExcerpts("telescope"),
      ...readingExcerpts("timeflies"),
      ...readingExcerpts("precedence"),
      matcherExcerpt(),
    ]
    for (const code of shownExcerpts) {
      const text = code.lines.join("\n")
      // Each function is short enough to trace by eye, and forks where the reader can see it.
      assert.isAtMost(code.lines.length, 28, code.title)
      // Narrow enough for the readings column without sideways scrolling.
      code.lines.forEach((line) => assert.isAtMost(line.length, 56, `${code.title}: ${line}`))
      assert.match(code.lines[0]!, new RegExp(`^function ${code.title}\\(`), code.title)
      assert.match(code.lines[code.lines.length - 1]!, /^}$/, code.title)
      assert.include(text, "Parse.choose(", code.title)
      // No golfed helpers or mystery globals.
      assert.notMatch(text, /\b(cat|npAt|vpAt|ppAt|np|vp|pp)\(\)/, code.title)
    }
    const verbPhrase = readingExcerpts("telescope")[1]!.lines.join("\n")
    assert.include(verbPhrase, 'Parse.choose(2, "attach PP to VP", pos)')
    assert.include(readingExcerpts("telescope")[0]!.lines.join("\n"), 'Parse.choose(2, "attach PP to NP", pos)')
    // The grammar runner's two forks sit in two short functions; the cycle and depth guard is one named call.
    const [derive, sequence] = readingExcerpts("precedence").map((code) => code.lines.join("\n"))
    assert.include(derive, "enterRule(sym.text, from, to)")
    assert.include(derive, "Parse.choose(alts.length, tag, from)")
    assert.include(sequence, "Parse.choose(ends.length, label, at)")
    assert.isAtMost(
      readingExcerpts("precedence").reduce((lines, code) => lines + code.lines.length, 0),
      26
    )
    // The matcher's quantifier: one Parse.choose(2, …), greedy first.
    const quantify = matcherExcerpt().lines.join("\n")
    assert.include(quantify, 'Parse.choose(2, node.src, pos, meta("quantifier"))')
    assert.include(quantify, "matchNode(node.body)")
    // The noun phrase's fork comment holds for a PP under a VP and under an outer NP alike.
    assert.include(readingExcerpts("telescope")[0]!.lines.join("\n"), "// 1 attaches here; 0 passes PP outward")
    // The verb phrase's fork says its own polarity: 0 attaches, 1 stops.
    assert.include(verbPhrase, "// 0 attaches PP to VP; 1 stops here")
    assert.isAtMost(matcherExcerpt().lines.length, 18)
    // Both PP forks, each with its polarity comment, fit in one short, unclipped pane beside the readings.
    const telescope = readingExcerpts("telescope")
    assert.isAtMost(
      telescope.reduce((lines, code) => lines + code.lines.length, 0),
      23
    )
  })

  it.effect("keeps every guest source free of non-null assertion clutter", () =>
    Effect.gen(function* () {
      for (const entry of guestModuleFiles) {
        const source = yield* readSource(guestUrl(entry.file))
        assert.notMatch(source, /[A-Za-z0-9_)\]]!(?!=)/, entry.file)
      }
    })
  )

  it("never names the toolchain or the platform in the code the page shows", () => {
    const shown = [...fullEngine(), ...specimenIds.flatMap((id) => readingExcerpts(id))]
      .flatMap((code) => code.lines)
      .join("\n")
    assert.notMatch(parseEngineSource, /effscript/i)
    assert.notMatch(shown, /Web Worker|rendered on the server|\bSSR\b|algebraic effect handler/i)
  })
})
