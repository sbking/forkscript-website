import { assert, describe, it } from "@effect/vitest"

import { hasFork, highlightLines } from "#domain/syntax-highlight"
import type { Language, Token } from "#domain/syntax-highlight"

import { readingExcerpts } from "../src/components/engine-code.ts"
import { grammarVariants, initialStates, regexPresets, telescopeLexicon } from "../src/domain/specimens.ts"
import { parseEngineSource, parseTypedSource } from "../src/guest/parse.guest.bundle.ts"
import { present } from "./fixtures.ts"

const joined = (tokens: readonly Token[] | undefined) =>
  present(tokens)
    .map((token) => token.text)
    .join("")

const kinds = (tokens: readonly Token[] | undefined, kind: Token["kind"]) =>
  present(tokens).flatMap((token) => (token.kind === kind ? [token.text] : []))

const roundTrips = (language: Language, text: string) => {
  const lines = text.split("\n")
  const highlighted = highlightLines(language, lines)
  assert.lengthOf(highlighted, lines.length)

  for (const [index, tokens] of highlighted.entries()) {
    assert.strictEqual(joined(tokens), lines[index], `${language} line ${index + 1}`)
  }
}

describe("SyntaxHighlight", () => {
  it("joins every line back to itself, in every language the page shows", () => {
    roundTrips("javascript", parseEngineSource)
    roundTrips("typescript", parseTypedSource)
    roundTrips("lexicon", telescopeLexicon)
    roundTrips("lexicon", initialStates.timeflies.lexicon)

    for (const variant of grammarVariants) {
      roundTrips("bnf", variant.grammar)
    }

    for (const preset of regexPresets) {
      roundTrips("regex", preset.pattern)
    }

    roundTrips("bnf", "S -> 'A' A | \"#\" # a comment\nA -> num")
    roundTrips("regex", "^(a|\\.b)+?$")
  })

  it("inks forks cobalt and dead ends crimson, and keeps strings, comments and keywords apart", () => {
    const [typed] = highlightLines("typescript", ["function tagWord(index: number): string {"])
    assert.deepStrictEqual(kinds(typed, "type"), ["number", "string"])

    const [line] = highlightLines("javascript", [
      'while (nextIs("Prep") && choose(2, "attach PP to VP", pos) === 0) { // fork',
    ])

    assert.deepStrictEqual(kinds(line, "fork"), ["choose"])
    assert.deepStrictEqual(kinds(line, "string"), ['"Prep"', '"attach PP to VP"'])
    assert.deepStrictEqual(kinds(line, "keyword"), ["while"])
    assert.deepStrictEqual(kinds(line, "number"), ["2", "0"])
    assert.deepStrictEqual(kinds(line, "function"), ["nextIs"])
    assert.deepStrictEqual(kinds(line, "comment"), ["// fork"])
    assert.isTrue(hasFork(present(line)))

    const [handler, effectCall, abort, regex] = highlightLines("javascript", [
      "for (const value of k.resume(alt)) found.push(value)",
      'Parse.choose(count, label, pos, "alternation", "")',
      'if (!nextIs("Noun")) Parse.fail("expected a noun", pos, here())',
      'const line = lines[i].replace(/#.*$/, "").trim() / 2',
    ])

    assert.deepStrictEqual(kinds(handler, "fork"), ["k.resume"])
    assert.deepStrictEqual(kinds(effectCall, "fork"), ["Parse.choose"])
    assert.deepStrictEqual(kinds(abort, "abort"), ["Parse.fail"])
    assert.isFalse(hasFork(present(abort)))
    assert.include(kinds(regex, "string"), "/#.*$/")
    assert.include(kinds(regex, "number"), "2")
    const [decl] = highlightLines("javascript", ['const Parse = Fx.define("Parse")'])
    assert.deepStrictEqual(kinds(decl, "core"), ["Parse", "Fx"])
  })

  it("highlights expressions inside template literal interpolations and preserves exact text", () => {
    const samples = [
      `const label = \`POS \${words[i]}\``,
      `const pick = ends.length === 1 ? 0 : choose(ends.length, \`split \${sym.text}\`, at)`,
      `if (input[pos] !== node.c) fail(\`\${here()} ≠ '\${node.c}'\`)`,
      `const nested = \`a \${fn({ x: 1, y: "}" })} b\``,
      `const unclosed = \`half \${foo(1`,
    ]

    for (const sample of samples) {
      roundTrips("javascript", sample)
    }

    const [tpl, forkTpl, failTpl] = highlightLines("javascript", samples.slice(0, 3))
    assert.deepStrictEqual(kinds(tpl, "string"), ["`POS ", "`"])
    assert.deepStrictEqual(kinds(tpl, "interp"), ["${", "}"])
    assert.deepStrictEqual(kinds(forkTpl, "fork"), ["choose"])
    assert.deepStrictEqual(kinds(forkTpl, "string"), ["`split ", "`"])
    assert.deepStrictEqual(kinds(forkTpl, "interp"), ["${", "}"])
    assert.deepStrictEqual(kinds(failTpl, "abort"), ["fail"])
    assert.deepStrictEqual(kinds(failTpl, "function"), ["here"])
    assert.deepStrictEqual(kinds(failTpl, "string"), ["`", " ≠ '", "'`"])
  })

  it("carries a block comment across lines", () => {
    const lines = highlightLines("javascript", ["/**", " * choose() here is prose", " */", "const a = 1"])
    assert.deepStrictEqual(
      lines.slice(0, 3).map((tokens) => tokens.map((token) => token.kind)),
      [["comment"], ["comment"], ["comment"]]
    )
    assert.deepStrictEqual(kinds(lines[3], "keyword"), ["const"])
  })

  it("marks every line of the readings' parsers that forks", () => {
    for (const code of readingExcerpts("telescope")) {
      const forks = highlightLines("javascript", code.lines).filter(hasFork).length
      assert.isAtLeast(forks, 1, code.title)
    }
  })

  it("highlights a pattern mid-typing: a trailing backslash, an empty line and half-typed escapes never throw", () => {
    for (const draft of ["\\", "a\\", "(a+)\\", "\\d", "\\.", "a\\.b\\", "", "\\\\", "(a|\\", "[\\"]) {
      const [tokens] = highlightLines("regex", [draft])
      assert.strictEqual(joined(tokens), draft, JSON.stringify(draft))
    }

    assert.deepStrictEqual(highlightLines("regex", [""]), [[]])
    const [trailing] = highlightLines("regex", ["a+\\"])
    assert.deepStrictEqual(trailing, [
      { kind: "plain", text: "a" },
      { kind: "fork", text: "+" },
      { kind: "string", text: "\\" },
    ])
    const [escaped] = highlightLines("regex", ["\\.+"])
    assert.deepStrictEqual(kinds(escaped, "string"), ["\\."])
    assert.deepStrictEqual(kinds(escaped, "fork"), ["+"])
    roundTrips("regex", "\\\n(a\\\n\\d+\\")
  })

  it("reads a lexicon, a grammar and a pattern", () => {
    const [entry] = highlightLines("lexicon", ["flies: NNS | VBZ   # fork on both"])
    assert.deepStrictEqual(kinds(entry, "rule"), ["flies"])
    assert.deepStrictEqual(kinds(entry, "tag"), ["NNS", "VBZ"])
    assert.deepStrictEqual(kinds(entry, "fork"), ["|"])
    assert.deepStrictEqual(kinds(entry, "comment"), ["# fork on both"])
    const [rule, term] = highlightLines("bnf", ["E -> E '+' T | T", "T -> num"])
    assert.deepStrictEqual(kinds(rule, "rule"), ["E", "E", "T", "T"])
    assert.deepStrictEqual(kinds(rule, "string"), ["'+'"])
    assert.deepStrictEqual(kinds(rule, "fork"), ["|"])
    assert.deepStrictEqual(kinds(term, "number"), ["num"])
    const [pattern] = highlightLines("regex", ["(a+)+$"])
    assert.deepStrictEqual(kinds(pattern, "fork"), ["+", "+"])
    assert.deepStrictEqual(kinds(pattern, "keyword"), ["$"])
  })
})
