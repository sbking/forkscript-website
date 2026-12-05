import { assert, describe, it } from "@effect/vitest"

/**
 * The tokenizer every code surface draws with: it loses no text, it carries block comments and template literals
 * across lines, it picks out the model's `p.*` calls, and it finds the model function a panel shows, numbered as in
 * its file.
 */
import { functionExcerpt, highlightLines, modelExcerpt, tokenize, type TokenKind } from "#domain/Highlight"

import { probEngineSource } from "../src/guest/prob.guest.bundle.ts"
import { bundledModelSource } from "../src/services/ProbEngine.ts"

const kinds = (source: string): ReadonlyArray<readonly [TokenKind, string]> =>
  tokenize(source)
    .filter((token) => token.kind !== "plain")
    .map((token) => [token.kind, token.text] as const)

describe("Highlight", () => {
  it("tokenizes keywords, the p.* calls, strings, numbers, comments and types", () => {
    assert.deepStrictEqual(kinds('const sick = p.flip(input.prevalence, "sick") // the prior\nreturn 0.5'), [
      ["keyword", "const"],
      ["prob", "p.flip"],
      ["string", '"sick"'],
      ["comment", "// the prior"],
      ["keyword", "return"],
      ["number", "0.5"],
    ])
    assert.deepStrictEqual(
      kinds("function model(p: Prob, input: WordleInput): Array<number> { p.observe(same, `row ${i}`) }"),
      [
        ["keyword", "function"],
        ["type", "Prob"],
        ["type", "WordleInput"],
        ["type", "Array"],
        ["type", "number"],
        ["prob", "p.observe"],
        ["string", "`row ${i}`"],
      ]
    )
    for (const call of ["categorical", "uniformInt", "flip", "observe", "factor"]) {
      assert.deepStrictEqual(
        kinds(`p.${call}(1)`),
        [
          ["prob", `p.${call}`],
          ["number", "1"],
        ],
        call
      )
    }
    assert.deepStrictEqual(
      kinds(
        'const Prob = Fx.define<{ flip(): boolean }>("Prob"); Fx.use(Fx.handler(Prob, fn)).run(body); stop.k.clone(); k.abort("x")'
      ),
      [
        ["keyword", "const"],
        ["type", "Prob"],
        ["prob", "Fx.define"],
        ["type", "boolean"],
        ["string", '"Prob"'],
        ["prob", "Fx.use"],
        ["prob", "Fx.handler"],
        ["type", "Prob"],
        ["prob", "k.clone"],
        ["prob", "k.abort"],
        ["string", '"x"'],
      ]
    )
  })

  it("leaves look-alikes plain: a member named like a keyword, top.flip, p.flipper, and constants in capitals", () => {
    assert.deepStrictEqual(kinds("top.flip(x); p.flipper(); MOVES.default; t1; constructor.name; toString.call(x)"), [])
    assert.deepStrictEqual(kinds("p.factor(Math.log(win * margin), result)"), [
      ["prob", "p.factor"],
      ["type", "Math"],
    ])
  })

  it("loses no text, and keeps a block comment or template literal one kind across its lines", () => {
    const source = "/**\n * Two lines.\n */\nconst s = `a\nb`\n\nlet n = 0x1F + 1e-3"
    assert.strictEqual(
      tokenize(source)
        .map((token) => token.text)
        .join(""),
      source
    )
    const lines = highlightLines(source)
    assert.lengthOf(lines, source.split("\n").length)
    assert.deepStrictEqual(lines[1], [{ kind: "comment", text: " * Two lines." }])
    assert.deepStrictEqual(lines[4], [{ kind: "string", text: "b`" }])
    assert.deepStrictEqual(lines[5], [])
    assert.deepStrictEqual(
      lines[6]?.filter((token) => token.kind === "number").map((token) => token.text),
      ["0x1F", "1e-3"]
    )
    // Every shipped source round-trips, line for line.
    for (const text of [probEngineSource, ...Object.values(bundledModelSource)]) {
      const rebuilt = highlightLines(text)
        .map((line) => line.map((token) => token.text).join(""))
        .join("\n")
      assert.strictEqual(rebuilt, text)
    }
  })

  it("is deterministic: the same source gives the same tokens", () => {
    const source = bundledModelSource.trueskill
    assert.deepStrictEqual(tokenize(source), tokenize(source))
  })

  it("finds each demo's model function, numbered as in its file, with no imports on its first line", () => {
    for (const [demo, source] of Object.entries(bundledModelSource)) {
      const found = modelExcerpt(source, "export function model(")
      const lines = source.split("\n")
      assert.strictEqual(lines[found.start - 1], found.lines[0], demo)
      assert.match(
        found.lines.slice(0, 3).join(" "),
        /^export function model\(\s*(?:p|prob): Prob, input: \w+\s*\) \{/,
        demo
      )
      assert.strictEqual(found.lines.at(-1), "}", demo)
      assert.notInclude(found.lines.join("\n"), "import", demo)
    }
    const medical = functionExcerpt(bundledModelSource.bayes, "function medical(")
    const monty = functionExcerpt(bundledModelSource.bayes, "function monty(")
    assert.match(medical?.lines[0] ?? "", /^function medical\(/)
    assert.match(monty?.lines[0] ?? "", /^function monty\(/)
    assert.isAbove(monty?.start ?? 0, medical?.start ?? 0)
  })

  it("falls back to the code after the imports when an edit renamed the model", () => {
    const edited =
      'import type { Prob } from "#forkprob"\n\nexport function guess(p: Prob) {\n  return p.flip(0.5)\n}\n'
    const found = modelExcerpt(edited, "export function model(")
    assert.strictEqual(found.start, 3)
    assert.strictEqual(found.lines[0], "export function guess(p: Prob) {")
    const multiline = 'import type {\n  Prob\n} from "#forkprob"\nconst x = 1'
    assert.deepStrictEqual(modelExcerpt(multiline, "export function model("), { start: 4, lines: ["const x = 1"] })
  })
})
