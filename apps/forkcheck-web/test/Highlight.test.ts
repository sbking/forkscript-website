import { assert, describe, it } from "@effect/vitest"
import { scenarios, variantOf } from "@forkscript-website/forkcheck-core"

import { highlightLines, type Token } from "#domain/Highlight"
import { bundledSource, cleanModelSource, COMMENT_WRAP, MODEL_RENAMES } from "#domain/StudioState"

const kinds = (tokens: ReadonlyArray<Token>) =>
  tokens.filter((token) => token.text.trim() !== "").map((token) => `${token.kind}:${token.text}`)

describe("cleanModelSource", () => {
  it("drops the type import and the blank lines after it, and nothing else", () => {
    const source = `import type { CheckAPI } from "@forkscript-website/forkcheck-core"\n\nexport default function model(m: CheckAPI) {\n}\n`
    assert.strictEqual(cleanModelSource(source), "export default function model(m: CheckAPI) {\n}\n")
    assert.strictEqual(cleanModelSource(cleanModelSource(source)), cleanModelSource(source))
    assert.strictEqual(cleanModelSource("// hi\nexport default 1"), "// hi\nexport default 1")
  })

  it("opens every bundled model on its own first line, with no package name in it", () => {
    for (const scenario of scenarios) {
      for (const variant of ["buggy", "fixed"] as const) {
        const source = bundledSource(scenario.meta.id, variant)
        assert.match(source.split("\n")[0]!, /^export default function \w+\(check: CheckAPI\) \{$/, scenario.meta.id)
        assert.notInclude(source, "effscript")
        // Only the import and its blank line go: the model's own lines are the catalog's, in order, except a long
        // comment or assertion message, which wraps onto lines of its own, and a model function named for its title.
        const raw = variantOf(scenario, variant)
          .source.split("\n")
          .slice(2)
          .map((line) =>
            line.replace(/^export default function (\w+)\(/, (head, name: string) =>
              Object.hasOwn(MODEL_RENAMES, name) ? `export default function ${MODEL_RENAMES[name]}(` : head
            )
          )
        const shown = source.split("\n")
        assert.isAtLeast(shown.length, raw.length, scenario.meta.id)
        let at = 0
        for (const line of raw) {
          if (line.length > COMMENT_WRAP) continue
          at = shown.indexOf(line, at)
          assert.isAtLeast(at, 0, `${scenario.meta.id}: ${line}`)
          at++
        }
      }
    }
  })
})

describe("highlightLines", () => {
  it("lexes a template literal's interpolation as code between its own marks", () => {
    const [line] = highlightLines("m.step(`acquires lease (token ${myToken + 1})`)")
    assert.deepStrictEqual(kinds(line!), [
      "api:m",
      "p:.",
      "api:step",
      "p:(",
      "s:`",
      "s:acquires lease (token ",
      "ti:${",
      ":myToken",
      "o:+",
      "n:1",
      "ti:}",
      "s:)",
      "s:`",
      "p:)",
    ])
    // The identifier inside the interpolation is plain code, not string text.
    assert.isTrue(line!.some((token) => token.kind === "" && token.text === "myToken"))
  })

  it("tells keywords, functions, properties, operators, types and literals apart", () => {
    const [first, second, third] = highlightLines(
      "export default function lock(m: CheckAPI) {\n  const watched = { leaseHolder, fence: 0 }\n  if (writes.length === 0) writes.push(null)"
    )
    assert.deepStrictEqual(kinds(first!).slice(0, 4), ["k:export", "k:default", "k:function", "f:lock"])
    assert.include(kinds(first!), "ty:CheckAPI")
    assert.include(kinds(second!), "pr:leaseHolder")
    assert.include(kinds(second!), "pr:fence")
    assert.include(kinds(second!), "o:=")
    assert.include(kinds(third!), "pr:length")
    assert.include(kinds(third!), "o:===")
    assert.include(kinds(third!), "f:push")
    assert.include(kinds(third!), "l:null")
  })

  it("splits a multi-line template across lines and resumes after it", () => {
    const lines = highlightLines("const s = `a\n${b}\nc`; let x = 2")
    assert.strictEqual(lines.length, 3)
    assert.deepStrictEqual(kinds(lines[1]!), ["ti:${", ":b", "ti:}"])
    assert.includeMembers(kinds(lines[2]!), ["s:c", "s:`", "k:let", "n:2"])
  })

  it("highlights generic calls like Fx.define<{ ... }>() and idiomatic ForkScript handler code", () => {
    const lines = highlightLines(
      'const Search = Fx.define<{\n  branch(request: BranchRequest): number\n  prune(): never\n}>("Search", { lexical: true })\nFx.use(Fx.handler(Search, {'
    )

    const expected = [
      ["k:const", "ty:Search", "ty:Fx", "f:define"],
      ["f:branch", "ty:BranchRequest", "ty:number"],
      ["f:prune", "ty:never"],
      ['s:"Search"', "pr:lexical", "l:true"],
      ["ty:Fx", "f:use", "f:handler", "ty:Search"],
    ]

    assert.lengthOf(lines, expected.length)

    for (const [index, line] of lines.entries()) {
      assert.includeMembers(kinds(line), expected[index] ?? [])
    }
  })
})
