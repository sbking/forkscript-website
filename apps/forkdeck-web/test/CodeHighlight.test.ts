/**
 * The highlighter the proof card, the folio's excerpt and the rules dialog share: it never changes a character of the
 * engine's source, and it colors `playTurn`'s pause and its mutations by what they are.
 */
import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Schema } from "effect"

import { CodeLine, dedent, lineAccent, type Token, tokenize } from "#components/CodeHighlight"
import { rulesLines } from "#components/RulesDialog"

import { playTurnTypeScript } from "../src/guest/deck.guest.bundle.ts"

/** Every line of `playTurn` through `CodeLine`, as the rules dialog renders them. */
const WholeSource = Html.component({
  name: "WholeSource",
  props: Schema.Struct({}),
  model: Schema.Struct({}),
  message: UiSchema.TaggedEnum({ Noop: {} }),
  restore: false,
}).make({
  init: () => ({}),
  update: { Noop: ($) => $.model },
  view: (h) =>
    h.pre.children(
      h.code.children(rulesLines.map((text, index) => CodeLine(h, { key: `line-${index}`, no: index + 1, text })))
    ),
})

const kindsOf = (line: string) => tokenize(line).filter((token) => token.text.trim() !== "")
const kindOf = (tokens: ReadonlyArray<Token>, text: string) => tokens.find((token) => token.text === text)?.kind

describe("CodeHighlight", () => {
  it("joins back to every line of playTurn exactly", () => {
    assert.isAbove(rulesLines.length, 100)
    for (const line of rulesLines)
      assert.strictEqual(
        tokenize(line)
          .map((token) => token.text)
          .join(""),
        line
      )
  })

  it("colors the pause: keywords, the Turn effect, the called operation, and its arguments", () => {
    const line = rulesLines.find((text) => text.includes("Turn.chooseCard("))!
    const tokens = kindsOf(line)
    assert.strictEqual(kindOf(tokens, "const"), "kw")
    assert.strictEqual(kindOf(tokens, "Turn"), "type")
    assert.strictEqual(kindOf(tokens, "chooseCard"), "fn")
    assert.strictEqual(kindOf(tokens, `"choose"`), "str")
    assert.strictEqual(kindOf(tokens, "view"), "fn")
    assert.strictEqual(lineAccent(line), "perform")
    const viewSig = rulesLines.find((text) => text.includes("function view("))!
    assert.strictEqual(kindOf(kindsOf(viewSig), "null"), "kw")
  })

  it("colors numbers, comments and template literals with their holes", () => {
    assert.deepStrictEqual(
      kindsOf("let uidCounter = 0").map((token) => token.kind),
      ["kw", "plain", "op", "num"]
    )
    assert.deepStrictEqual(
      kindsOf("  // Frail cuts Block").map((token) => token.kind),
      ["cmt"]
    )
    const template = kindsOf('say("play", `You play ${rules.name}`)')
    assert.strictEqual(kindOf(template, "say"), "fn")
    assert.strictEqual(kindOf(template, "`You play "), "str")
    assert.strictEqual(kindOf(template, "${"), "op")
    assert.strictEqual(kindOf(template, "`"), "str")
  })

  it.effect("renders the source losslessly: a blank line is empty, never a stray space", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(WholeSource, {})
      const texts = s.all(Locator.className("code-text"))
      assert.strictEqual(texts.length, rulesLines.length)
      assert.strictEqual(texts.map(Locator.textOf).join("\n"), playTurnTypeScript)
      const blanks = texts.filter((node) => Locator.textOf(node) === "")
      assert.strictEqual(blanks.length, rulesLines.filter((line) => line === "").length)
      assert.isAbove(blanks.length, 0)
      for (const blank of blanks) assert.lengthOf(blank.children ?? [], 0)
    }).pipe(Effect.scoped)
  )

  it("dedents an excerpt by the indentation its lines share, keeping their numbers and blank lines", () => {
    const lines = [
      { no: 190, text: "    const choice = 1" },
      { no: 191, text: "" },
      { no: 197, text: "      hurt()" },
    ]
    assert.deepStrictEqual(dedent(lines), [
      { no: 190, text: "const choice = 1" },
      { no: 191, text: "" },
      { no: 197, text: "  hurt()" },
    ])
    const flush = [
      { no: 1, text: "function playTurn() {" },
      { no: 2, text: "  x" },
    ]
    assert.strictEqual(dedent(flush), flush)
  })

  it("marks the in-place mutations, never a declaration", () => {
    assert.strictEqual(lineAccent("    hero.energy -= rules.cost"), "mutate")
    assert.strictEqual(lineAccent("    const [card] = hand.splice(index, 1)"), "mutate")
    assert.strictEqual(lineAccent("      hurtEnemy(hitDamage(rules), rules.name)"), "mutate")
    assert.strictEqual(lineAccent("  function hurtEnemy(amount: number, source: string) {"), null)
    assert.strictEqual(lineAccent("  while (true) {"), null)
  })
})
