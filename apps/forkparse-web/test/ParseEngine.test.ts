import { assert, describe, it, layer } from "@effect/vitest"
import {
  attachWorkerEndpoint,
  type WorkerEndpointPort,
  type WorkerPort,
  type WorkerPortEvent,
} from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect, Schema } from "effect"

/**
 * The parse engine on the real ForkScript VM: what each specimen's parser finds, checked against what can be counted
 * without it. PP attachment must walk the Catalan numbers; the BNF interpreter must find every bracketing of an
 * ambiguous expression and exactly one under a layered grammar; the backtracking matcher must explore 2^(n+1) − 1
 * paths for `(a+)+$` on `aⁿ!` and n + 1 for `a+$`, stopping cleanly at the branch cap. Every `k.abort()` must run a
 * `finally` and skip every `catch`, and a run through the worker protocol must arrive as it left.
 */
import { DefaultMaxBranches, type ParseReport, ParseFailed, ParseProtocol } from "#domain/Parse"
import {
  grammarVariants,
  telescopeLexicon,
  telescopePhrases,
  timefliesLexicon,
  timefliesPresets,
} from "#domain/Specimens"

import { describeFrame, formatPartition } from "../src/components/Backtracking.ts"
import { makeWorkerEngine, ParseEngine } from "../src/services/ParseEngine.ts"
import { catalan, grammarWith, parse, redosWith, requestWith, telescopeWith } from "./fixtures.ts"

/** Every `k.abort()` ran a `finally` and no `catch`; every finished parse ran one `finally`; the cap held. */
const assertBookkeeping = (report: ParseReport) => {
  const t = report.telemetry
  assert.strictEqual(t.finallyRuns, t.parses + t.aborts, "one finally per finished or aborted branch")
  assert.strictEqual(t.catchRuns, 0, "k.abort() skips catch")
  assert.isAtMost(t.branches, t.maxBranches)
  assert.isAtLeast(t.resumes, t.forks, "every fork resumed at least once")
  if (report.regex !== null)
    assert.strictEqual(t.parses, report.regex.matched ? 1 : 0, "a regex stops at its first match")
}

const variant = (value: string) => grammarVariants.find((item) => item.value === value)!

const timeflies = (sentence: string) => requestWith({ _tag: "timeflies", sentence, lexicon: timefliesLexicon })

layer(ParseEngine.layerInline, { timeout: 120_000 })("the parse engine", (it) => {
  describe("01 telescope: PP attachment", () => {
    it.effect("walks the Catalan numbers 1, 2, 5, 14, 42 as prepositional phrases are added", () =>
      Effect.gen(function* () {
        const counts: Array<number> = []
        const none = yield* parse(
          requestWith({ _tag: "telescope", sentence: "I saw the man", lexicon: telescopeLexicon })
        )
        counts.push(none.report.telemetry.parses)
        for (let k = 0; k <= telescopePhrases.length; k++) {
          const run = yield* parse(telescopeWith(...telescopePhrases.slice(0, k)))
          assertBookkeeping(run.report)
          counts.push(run.report.telemetry.parses)
          const brackets = new Set(run.report.readings.map((reading) => reading.bracket))
          assert.strictEqual(brackets.size, run.report.readings.length, "every reading is a different tree")
        }
        assert.deepStrictEqual(counts, [1, 2, 5, 14, 42])
      })
    )

    it.effect("glosses the two readings of the telescope from their trees", () =>
      Effect.gen(function* () {
        const { report } = yield* parse(telescopeWith())
        const glosses = report.readings.map((reading) => reading.gloss)
        assert.sameMembers(glosses, ["I used the telescope to see the man", "The man had the telescope"])
        const hosts = report.readings.map((reading) => reading.attachments[0]?.host)
        assert.sameMembers(hosts, ["VP", "NP"])
        // The fork that made each attachment is on the tree.
        for (const reading of report.readings) assert.match(JSON.stringify(reading.tree), /attach PP to (NP|VP)/)
        assert.isAbove(report.telemetry.aborts, 0, "dead branches were pruned with k.abort()")
      })
    )

    it.effect.prop(
      "finds Catalan(k + 2) readings for the telescope's PP and any k more",
      {
        phrases: Schema.Array(Schema.Literals(["in the park", "with a hat", "on the hill", "near the dog"])).check(
          Schema.isMaxLength(4)
        ),
      },
      ({ phrases }) =>
        Effect.gen(function* () {
          const run = yield* parse(telescopeWith(...phrases))
          assert.strictEqual(run.report.telemetry.parses, catalan(phrases.length + 2))
          assertBookkeeping(run.report)
        }),
      { arbitrary: { runs: 10 } }
    )
  })

  describe("02 time flies: lexical and structural ambiguity", () => {
    it.effect("finds the four readings of “time flies like an arrow”, each with its own tags", () =>
      Effect.gen(function* () {
        const { report } = yield* parse(timeflies("time flies like an arrow"))
        assertBookkeeping(report)
        assert.strictEqual(report.telemetry.parses, 4)
        assert.sameMembers(
          report.readings.map((reading) => reading.tags.join(" ")),
          ["Noun Verb Prep Det Noun", "Noun Noun Verb Det Noun", "Verb Noun Prep Det Noun", "Verb Noun Prep Det Noun"]
        )
        // The two imperatives share their tags and differ in where "like an arrow" attaches.
        const imperatives = report.readings.filter((reading) => reading.tags[0] === "Verb")
        assert.sameMembers(
          imperatives.map((reading) => reading.attachments[0]?.host),
          ["NP", "VP"]
        )
        assert.isTrue(report.readings.some((reading) => /compound noun/.test(reading.gloss)))
        // Tag forks that led nowhere were pruned.
        assert.isAbove(report.telemetry.aborts, report.telemetry.parses)
      })
    )

    it.effect("finds two readings for “fruit flies like a banana” and “flying planes can be dangerous”", () =>
      Effect.gen(function* () {
        for (const sentence of ["fruit flies like a banana", "flying planes can be dangerous"]) {
          const { report } = yield* parse(timeflies(sentence))
          assertBookkeeping(report)
          assert.strictEqual(report.telemetry.parses, 2, sentence)
        }
      })
    )

    it.effect("parses the 8-word buffalo preset cleanly with canonical and structural readings", () =>
      Effect.gen(function* () {
        const buffalo8 = "buffalo buffalo buffalo buffalo buffalo buffalo buffalo buffalo"
        assert.include(timefliesPresets, buffalo8)
        const { report } = yield* parse(timeflies(buffalo8))
        assertBookkeeping(report)
        assert.isFalse(report.telemetry.capped, "8-word buffalo must not hit the branch cap")
        assert.isFalse(report.telemetry.depthCapped, "8-word buffalo must not hit the depth cap")
        assert.strictEqual(report.telemetry.parses, 6)
        assert.deepStrictEqual(
          report.readings.map((reading) => reading.tags.join(" ")),
          [
            "Adj Noun Adj Noun Verb Verb Adj Noun",
            "Adj Noun Noun Verb Verb Noun Noun Verb",
            "Adj Noun Verb Adj Noun Adj Noun Verb",
            "Noun Adj Noun Verb Verb Noun Noun Verb",
            "Noun Noun Verb Verb Adj Noun Noun Verb",
            "Noun Noun Verb Verb Noun Adj Noun Verb",
          ]
        )
        assert.strictEqual(
          report.readings[0]!.gloss,
          "Bison from Buffalo that bison from Buffalo bully, themselves bully bison from Buffalo"
        )
        assert.strictEqual(
          report.readings[2]!.gloss,
          "Bison from Buffalo bully bison from Buffalo that bison from Buffalo bully"
        )
        assert.strictEqual(new Set(report.readings.map((reading) => reading.gloss)).size, 6)
        assert.strictEqual(new Set(report.readings.map((reading) => reading.bracket)).size, 6)
      })
    )

    it.effect("parses shorter 3-word and 5-word buffalo variants cleanly", () =>
      Effect.gen(function* () {
        const three = yield* parse(timeflies("buffalo buffalo buffalo"))
        assertBookkeeping(three.report)
        assert.isFalse(three.report.telemetry.capped)
        assert.strictEqual(three.report.telemetry.parses, 3)
        assert.sameMembers(
          three.report.readings.map((reading) => reading.tags.join(" ")),
          ["Adj Noun Verb", "Noun Verb Noun", "Verb Adj Noun"]
        )
        assert.include(
          three.report.readings.map((reading) => reading.gloss),
          "Bison bully bison"
        )

        const five = yield* parse(timeflies("buffalo buffalo buffalo buffalo buffalo"))
        assertBookkeeping(five.report)
        assert.isFalse(five.report.telemetry.capped)
        assert.strictEqual(five.report.telemetry.parses, 7)
        assert.include(
          five.report.readings.map((reading) => reading.gloss),
          "Bison from Buffalo bully bison from Buffalo"
        )
        assert.include(
          five.report.readings.map((reading) => reading.gloss),
          "Bison that bison bully, themselves bully bison"
        )
      })
    )

    it.effect("reads Penn Treebank tags as the same parts of speech as the short names", () =>
      Effect.gen(function* () {
        const penn = timefliesLexicon
          .replace(/\bNoun\b/g, "NN")
          .replace(/\bVerb\b/g, "VB")
          .replace(/\bPrep\b/g, "IN")
          .replace(/\bDet\b/g, "DT")
          .replace(/\bAdj\b/g, "JJ")
          .replace(/\bGerund\b/g, "VBG")
          .replace(/\bAux\b/g, "MD")
        for (const sentence of timefliesPresets) {
          const short = yield* parse(timeflies(sentence))
          const long = yield* parse(requestWith({ _tag: "timeflies", sentence, lexicon: penn }))
          // The same parses, glossed the same way: only the tags' spelling differs.
          assert.deepStrictEqual(
            long.report.readings.map((reading) => reading.gloss),
            short.report.readings.map((reading) => reading.gloss)
          )
          assert.strictEqual(long.report.telemetry.forks, short.report.telemetry.forks, sentence)
        }
      })
    )

    it.effect("reads an unknown word as a noun, and reports a bad lexicon line", () =>
      Effect.gen(function* () {
        const { report } = yield* parse(timeflies("time flies like a zeppelin"))
        assert.isFalse(report.tokens[4]!.known)
        assert.strictEqual(report.telemetry.parses, 4)
        const error = yield* Effect.flip(
          parse(requestWith({ _tag: "timeflies", sentence: "time", lexicon: "time: NN\nflies VBZ" }))
        )
        assert.instanceOf(error, ParseFailed)
        assert.strictEqual(error.line, 2)
      })
    )

    it.effect("stops a modal chain at the depth limit with a clean report, keeping readings that fit", () =>
      Effect.gen(function* () {
        // Twelve nested VPs (eleven modals and the verb) still leave the VM.
        const fits = yield* parse(timeflies(`planes ${"can ".repeat(11)}be`))
        assert.strictEqual(fits.report.telemetry.parses, 1)
        assert.isFalse(fits.report.telemetry.depthCapped)
        assertBookkeeping(fits.report)
        // Seventeen words, inside the 24-word limit: the reading nests too deep, and the report says so.
        const deep = yield* parse(timeflies(`planes ${"can ".repeat(15)}be`))
        assert.strictEqual(deep.report.tokens.length, 17)
        assert.strictEqual(deep.report.telemetry.parses, 0)
        assert.isTrue(deep.report.telemetry.depthCapped, "the missing reading is reported, not a RangeError")
        assertBookkeeping(deep.report)
        // An ordinary sentence never meets the limit.
        const { report } = yield* parse(timeflies("time flies like an arrow"))
        assert.isFalse(report.telemetry.depthCapped)
      })
    )
  })

  describe("03 precedence: a BNF interpreter", () => {
    it.effect("finds the five bracketings of 1 + 2 * 3 + 4 under the ambiguous grammar, with their values", () =>
      Effect.gen(function* () {
        const ambiguous = variant("ambiguous")
        const { report } = yield* parse(grammarWith(ambiguous.grammar, ambiguous.input))
        assertBookkeeping(report)
        assert.strictEqual(report.telemetry.parses, 5)
        assert.sameMembers(
          report.readings.map((reading) => reading.value),
          [13, 11, 21, 11, 15]
        )
        assert.sameMembers(
          report.readings.map((reading) => reading.gloss),
          [
            "((1 + 2) * 3) + 4 = 13",
            "(1 + (2 * 3)) + 4 = 11",
            "(1 + 2) * (3 + 4) = 21",
            "1 + ((2 * 3) + 4) = 11",
            "1 + (2 * (3 + 4)) = 15",
          ]
        )
      })
    )

    it.effect("finds one parse under the layered grammar, and one for the fixed dangling else", () =>
      Effect.gen(function* () {
        const fixed = yield* parse(grammarWith(variant("fixed").grammar, variant("fixed").input))
        assert.strictEqual(fixed.report.telemetry.parses, 1)
        assert.strictEqual(fixed.report.readings[0]!.value, 11)
        const dangling = yield* parse(grammarWith(variant("dangling").grammar, variant("dangling").input))
        assert.strictEqual(dangling.report.telemetry.parses, 2)
        assert.sameMembers(
          dangling.report.readings.map((reading) => reading.gloss),
          ["if a then (if b then s1 else s2)", "if a then (if b then s1) else s2"]
        )
        const nearest = yield* parse(grammarWith(variant("danglingFixed").grammar, variant("danglingFixed").input))
        assert.strictEqual(nearest.report.telemetry.parses, 1)
        assert.strictEqual(nearest.report.readings[0]!.gloss, "if a then (if b then s1 else s2)")
        for (const run of [fixed, dangling, nearest]) assertBookkeeping(run.report)
      })
    )

    it.effect("terminates on left and unary recursion, failing the repeated (rule, span) instead of looping", () =>
      Effect.gen(function* () {
        const { report } = yield* parse(grammarWith("E -> E | E + E | num", "1 + 2 + 3"))
        assert.strictEqual(report.telemetry.parses, 2)
        assertBookkeeping(report)
        assert.isAbove(report.telemetry.aborts, 0)
        assert.isFalse(report.telemetry.depthCapped, "a repeated (rule, span) isn't the depth cap")
      })
    )

    it.effect("reads a quoted symbol as a terminal, even when a rule has its name", () =>
      Effect.gen(function* () {
        const grammar = "S -> 'A' A\nA -> num"
        const { report } = yield* parse(grammarWith(grammar, "A 1"))
        assert.strictEqual(report.telemetry.parses, 1)
        const [literal, rule] = report.readings[0]!.tree.children
        assert.strictEqual(literal?.label, "A")
        assert.strictEqual(literal?.word, "A")
        assert.lengthOf(literal?.children ?? [], 0, "a terminal leaf")
        assert.strictEqual(rule?.label, "A")
        assert.strictEqual(rule?.children[0]?.word, "1")
        // The quoted 'A' never expands the rule A: a number in its place doesn't parse.
        const number = yield* parse(grammarWith(grammar, "1 1"))
        assert.strictEqual(number.report.telemetry.parses, 0)
        assertBookkeeping(number.report)
      })
    )

    it.effect("matches num and id as token classes, never as the words num and id, and 'num' only as that word", () =>
      Effect.gen(function* () {
        const ambiguous = variant("ambiguous").grammar
        const word = yield* parse(grammarWith(ambiguous, "num + 1"))
        assert.strictEqual(word.report.telemetry.parses, 0, "the word num is not a number")
        assertBookkeeping(word.report)
        const both = "S -> num | 'num'"
        const literal = yield* parse(grammarWith(both, "num"))
        assert.strictEqual(literal.report.telemetry.parses, 1)
        assert.strictEqual(literal.report.readings[0]!.tree.children[0]?.word, "num")
        const number = yield* parse(grammarWith(both, "7"))
        assert.strictEqual(number.report.telemetry.parses, 1)
        assert.strictEqual(number.report.readings[0]!.tree.children[0]?.word, "7")
        // id is any name, and an unquoted terminal that names no class is its own text.
        assert.strictEqual((yield* parse(grammarWith("S -> id '=' num", "x = 1"))).report.telemetry.parses, 1)
        assert.strictEqual((yield* parse(grammarWith("S -> id '=' num", "1 = 1"))).report.telemetry.parses, 0)
        assert.strictEqual((yield* parse(grammarWith("S -> let id", "let x"))).report.telemetry.parses, 1)
        assert.strictEqual((yield* parse(grammarWith("S -> let id", "var x"))).report.telemetry.parses, 0)
      })
    )

    it.effect("reads a quoted '|' or '#' as a literal token, not an alternative or a comment", () =>
      Effect.gen(function* () {
        const bar = yield* parse(grammarWith("S -> '|' | num # a comment", "|"))
        assert.strictEqual(bar.report.telemetry.parses, 1)
        assert.strictEqual(bar.report.readings[0]!.tree.children[0]?.word, "|")
        assert.strictEqual((yield* parse(grammarWith("S -> '|' | num # a comment", "7"))).report.telemetry.parses, 1)
        const hash = yield* parse(grammarWith('S -> "#" num', "# 1"))
        assert.strictEqual(hash.report.telemetry.parses, 1)
        assert.deepStrictEqual(
          hash.report.readings[0]!.tree.children.map((child) => child.word),
          ["#", "1"]
        )
        // A primed name is still a name: its quote opens nothing.
        const primed = yield* parse(grammarWith("E -> T E'\nE' -> + T | '#'\nT -> num", "1 + 2"))
        assert.strictEqual(primed.report.telemetry.parses, 1)
        assertBookkeeping(primed.report)
      })
    )

    it.effect("parses a deep acyclic unary chain, and says so when a derivation passes the depth limit", () =>
      Effect.gen(function* () {
        const chain = (length: number) =>
          [...Array.from({ length }, (_, i) => `A${i} -> A${i + 1}`), `A${length} -> num`].join("\n")
        // Eleven nested rules, none repeated: a deep acyclic chain is not a cycle, and parses.
        const deep = yield* parse(grammarWith(chain(10), "7"))
        assert.strictEqual(deep.report.telemetry.parses, 1)
        assert.strictEqual(deep.report.readings[0]!.tree.children[0]?.label, "A1")
        assert.strictEqual(deep.report.readings[0]!.value, 7)
        assert.isFalse(deep.report.telemetry.depthCapped)
        assertBookkeeping(deep.report)
        const tooDeep = yield* parse(grammarWith(chain(40), "7"))
        assert.strictEqual(tooDeep.report.telemetry.parses, 0)
        assert.isTrue(tooDeep.report.telemetry.depthCapped, "the missing parse is reported, not silently dropped")
        assertBookkeeping(tooDeep.report)
      })
    )

    it.effect("reports a grammar it can't read at its line", () =>
      Effect.gen(function* () {
        const empty = yield* Effect.flip(parse(grammarWith("E -> num\nT -> | num", "1")))
        assert.strictEqual(empty.line, 2)
        assert.match(empty.message, /Empty alternative for T/)
        const arrow = yield* Effect.flip(parse(grammarWith("E num", "1")))
        assert.strictEqual(arrow.line, 1)
      })
    )

    it.effect.prop(
      "finds Catalan(k) bracketings of k operators, and exactly the precedence answer under the layered grammar",
      {
        digits: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9 }))).check(
          Schema.isMinLength(2),
          Schema.isMaxLength(5)
        ),
        ops: Schema.Array(Schema.Literals(["+", "*"])).check(Schema.isMaxLength(4)),
      },
      ({ digits, ops }) =>
        Effect.gen(function* () {
          const k = Math.min(ops.length, digits.length - 1)
          if (k === 0) return
          const tokens: Array<string> = [String(digits[0])]
          for (let i = 0; i < k; i++) tokens.push(ops[i]!, String(digits[i + 1]))
          const input = tokens.join(" ")
          const ambiguous = yield* parse(grammarWith(variant("ambiguous").grammar, input))
          assert.strictEqual(ambiguous.report.telemetry.parses, catalan(k), input)
          assert.strictEqual(new Set(ambiguous.report.readings.map((reading) => reading.gloss)).size, catalan(k))
          assertBookkeeping(ambiguous.report)
          const layered = yield* parse(grammarWith(variant("fixed").grammar, input))
          assert.strictEqual(layered.report.telemetry.parses, 1, input)
          // Multiplication first, then addition: sum the products.
          const expected = input
            .split(" + ")
            .reduce((sum, term) => sum + term.split(" * ").reduce((p, d) => p * Number(d), 1), 0)
          assert.strictEqual(layered.report.readings[0]!.value, expected, input)
        }),
      { arbitrary: { runs: 10 } }
    )
  })

  describe("04 ReDoS: the backtracking matcher", () => {
    it.effect("explores 2^(n+1) − 1 paths for (a+)+$ on aⁿ!, and stops cleanly at the cap from n = 11", () =>
      Effect.gen(function* () {
        for (const n of [4, 6, 8, 10]) {
          const { report } = yield* parse(redosWith("(a+)+$", `${"a".repeat(n)}!`))
          assert.strictEqual(report.telemetry.branches, 2 ** (n + 1) - 1, `n = ${n}`)
          assert.isFalse(report.telemetry.capped)
          assert.isFalse(report.regex?.matched)
          assertBookkeeping(report)
        }
        const { report } = yield* parse(redosWith("(a+)+$", `${"a".repeat(12)}!`))
        assert.isTrue(report.telemetry.capped)
        assert.strictEqual(report.telemetry.branches, DefaultMaxBranches)
        assertBookkeeping(report)
        // The cap aborted the alternatives it never tried: their finally ran too.
        assert.isAbove(report.telemetry.aborts, report.telemetry.branches)
        assert.deepStrictEqual(
          report.regex?.active.map((point) => [point.n, point.branches, point.capped]),
          [
            [4, 31, false],
            [6, 127, false],
            [8, 511, false],
            [10, 2047, false],
            [12, 2048, true],
            [14, 2048, true],
            [16, 2048, true],
          ]
        )
        assert.deepStrictEqual(
          report.regex?.linear.map((point) => point.branches),
          [5, 7, 9, 11, 13, 15, 17]
        )
      })
    )

    it.effect("fixes the evil regex: a+$ explores n + 1 paths", () =>
      Effect.gen(function* () {
        const { report } = yield* parse(redosWith("a+$", `${"a".repeat(12)}!`))
        assert.strictEqual(report.telemetry.branches, 13)
        assert.isFalse(report.telemetry.capped)
        assert.strictEqual(report.regex?.reach, 12)
        assertBookkeeping(report)
      })
    )

    it.effect("stops at the first match, aborting the alternatives left, as a real engine does", () =>
      Effect.gen(function* () {
        const { report } = yield* parse(redosWith("(a+)+$", "aaaa"))
        assert.isTrue(report.regex?.matched)
        assert.strictEqual(report.regex?.matchEnd, 4)
        assert.strictEqual(report.telemetry.parses, 1)
        assertBookkeeping(report)
        const overlap = yield* parse(redosWith("(a|aa)+$", "aaaaaa"))
        assert.isTrue(overlap.report.regex?.matched)
        assert.strictEqual(
          formatPartition(overlap.report.regex!.paths.at(-1)!.partition),
          `group 1: ${Array(6).fill('"a"').join(", ")}`
        )
      })
    )

    it.effect("counts quantifier forks over the whole run, past the frame log's limit", () =>
      Effect.gen(function* () {
        // 2⁷ alternation paths fill the frame log before `a+` is ever tried.
        const { report } = yield* parse(redosWith("(a|a)(a|a)(a|a)(a|a)(a|a)(a|a)(a|a)b|a+", `${"a".repeat(12)}!`))
        const regex = report.regex!
        assert.isTrue(regex.matched)
        assert.isFalse(report.telemetry.capped)
        assert.isAbove(regex.frameTotal, regex.frames.length, "the frame log stopped at its limit")
        assert.isFalse(
          regex.frames.some((frame) => frame.op === "quantifier"),
          "no logged frame is a quantifier fork"
        )
        assert.isAbove(regex.quantifierForks, 0)
        const bundled = yield* parse(redosWith("(a+)+$", `${"a".repeat(4)}!`))
        assert.strictEqual(
          bundled.report.regex!.quantifierForks,
          bundled.report.regex!.frames.filter((frame) => frame.kind === "resume" && frame.op === "quantifier").length,
          "below the limit, the count is the logged quantifier resumes"
        )
        const alternation = yield* parse(redosWith("a|b", "ab"))
        assert.strictEqual(alternation.report.regex!.quantifierForks, 0)
        assertBookkeeping(report)
      })
    )

    it.effect("logs frames and paths: each path resumed from a fork and ended where it failed", () =>
      Effect.gen(function* () {
        const { report } = yield* parse(redosWith("(a+)+$", `${"a".repeat(4)}!`))
        const regex = report.regex!
        assert.strictEqual(regex.frameTotal, regex.frames.length)
        assert.strictEqual(regex.pathStride, 1)
        assert.lengthOf(regex.paths, report.telemetry.branches)
        assert.strictEqual(regex.frames.filter((frame) => frame.kind === "resume").length, report.telemetry.resumes)
        assert.strictEqual(regex.frames.filter((frame) => frame.kind === "abort").length, report.telemetry.branches)
        for (const path of regex.paths) {
          assert.isAtMost(path.fork, path.end)
          assert.isAtLeast(path.fork, 0)
        }
        assert.isDefined(
          regex.paths.find((path) => /^group 1: "a+"(, "a+")+$/.test(formatPartition(path.partition))),
          "some path split the a's"
        )
        // A long run keeps an even sample of its paths, spanning the whole search.
        const long = (yield* parse(redosWith("(a+)+$", `${"a".repeat(12)}!`))).report.regex!
        assert.isAbove(long.pathStride, 1)
        assert.isAtLeast(long.paths.length, 28)
        assert.isBelow(long.paths.length, 56)
        assert.isBelow(Math.min(...long.paths.map((path) => path.fork)), 3, "late paths fork near the start")
      })
    )

    it.effect("keeps each bucket's deepest rewind, with that path's own fork: (a+)+$ on aⁿ!", () =>
      Effect.gen(function* () {
        for (const n of [8, 12]) {
          const regex = (yield* parse(redosWith("(a+)+$", `${"a".repeat(n)}!`))).report.regex!
          const stride = regex.pathStride
          assert.isAbove(stride, 1, "the sample merges paths")
          // Row i stands for paths i·stride to (i+1)·stride − 1: one row per bucket, in order, none skipped.
          regex.paths.forEach((path, index) => assert.strictEqual(Math.floor(path.pathIndex / stride), index))
          const ended = (pathIndex: number) =>
            regex.frames.some(
              (frame) => (frame.kind === "abort" || frame.kind === "match") && frame.pathIndex === pathIndex
            )
          const ownFork = (pathIndex: number) => {
            const resumes = regex.frames.filter((frame) => frame.kind === "resume" && frame.pathIndex === pathIndex)
            assert.isAbove(resumes.length, 0, `path #${pathIndex + 1} resumed in the logged frames`)
            return Math.min(...resumes.map((frame) => frame.pos))
          }
          let compared = 0
          regex.paths.forEach((path, index) => {
            // Every row logged to its end forks where its own resumes say, never where a merged path did.
            if (ended(path.pathIndex))
              assert.strictEqual(path.fork, ownFork(path.pathIndex), `path #${path.pathIndex + 1}`)
            // No path of its bucket the log saw to its end rewound deeper than the row kept.
            for (let other = index * stride; other < (index + 1) * stride; other++) {
              if (!ended(other)) continue
              assert.isAtLeast(ownFork(other), path.fork, `n = ${n}, row ${index}: path #${other + 1}`)
              compared++
            }
          })
          if (n === 8) assert.isAbove(compared, 2 * stride, "the log covers whole buckets")
        }
      })
    )

    it.effect('prints a captured ( or ) as text, never a delimiter: (..) on )( captures ")("', () =>
      Effect.gen(function* () {
        const regex = (yield* parse(redosWith("(..)", ")("))).report.regex!
        assert.isTrue(regex.matched)
        assert.strictEqual(formatPartition(regex.paths.at(-1)!.partition), 'group 1: ")("')
        const match = regex.frames.find((frame) => frame.kind === "match")!
        assert.strictEqual(formatPartition(match.partition), 'group 1: ")("')
        for (const frame of regex.frames) assert.notInclude(formatPartition(frame.partition), '"", ""')
      })
    )

    it.effect("finishes a first match before the cap: a|b on a with a cap of one matched, uncapped", () =>
      Effect.gen(function* () {
        const { report } = yield* parse(requestWith({ _tag: "redos", pattern: "a|b", input: "a" }, 1))
        assert.isTrue(report.regex?.matched)
        assert.isFalse(report.telemetry.capped)
        assert.strictEqual(report.telemetry.branches, 1)
        assertBookkeeping(report)
        // A search the cap does cut, with no match found, says capped.
        const cut = yield* parse(requestWith({ _tag: "redos", pattern: "a|b|c", input: "c" }, 1))
        assert.isFalse(cut.report.regex?.matched)
        assert.isTrue(cut.report.telemetry.capped)
      })
    )

    it.effect("says why it cut a fork's untried options: the first match, never the cap, for a|b on a", () =>
      Effect.gen(function* () {
        const { report } = yield* parse(redosWith("a|b", "a"))
        const cuts = report.regex!.frames.filter((frame) => frame.kind === "cut")
        assert.lengthOf(cuts, 1)
        assert.strictEqual(cuts[0]!.partition, "matched")
        assert.strictEqual(describeFrame(cuts[0]!), "matched: skipped untried options for a|b")
        assert.notMatch(describeFrame(cuts[0]!), /cap/)
        assert.isFalse(report.telemetry.capped)
        // Only a search the cap stopped says branch cap.
        const capped = yield* parse(requestWith({ _tag: "redos", pattern: "a|b|c", input: "c" }, 1))
        const stopped = capped.report.regex!.frames.filter((frame) => frame.kind === "cut")
        assert.isAbove(stopped.length, 0)
        for (const frame of stopped) {
          assert.strictEqual(frame.partition, "branch_cap")
          assert.match(describeFrame(frame), /^branch cap: stopped untried options for /)
        }
      })
    )

    it.effect("labels every frame with its path, its operation and the partition it owns", () =>
      Effect.gen(function* () {
        const { report } = yield* parse(redosWith("(a|aa)+$", "aaaa!"))
        const regex = report.regex!
        assert.strictEqual(regex.pathStride, 1)
        // Each logged path carries its true ordinal; each path's abort frame names the same path.
        regex.paths.forEach((path, index) => assert.strictEqual(path.pathIndex, index))
        const ends = regex.frames.filter((frame) => frame.kind === "abort" || frame.kind === "match")
        assert.deepStrictEqual(
          ends.map((frame) => frame.pathIndex),
          regex.paths.map((path) => path.pathIndex)
        )
        for (let i = 1; i < regex.frames.length; i++) {
          assert.isAtLeast(regex.frames[i]!.pathIndex, regex.frames[i - 1]!.pathIndex, "frames run path by path")
        }
        const resumes = regex.frames.filter((frame) => frame.kind === "resume")
        assert.sameMembers([...new Set(resumes.map((frame) => frame.op))], ["quantifier", "alternation"])
        for (const frame of resumes) {
          assert.strictEqual(frame.label, frame.op === "alternation" ? "a|aa" : "(a|aa)+")
        }
        // A fork's partition is the one its branch had there: never an earlier path's.
        const second = resumes.find((frame) => frame.op === "alternation" && frame.alt === 1)!
        assert.match(formatPartition(second.partition), /^group 1: ("a+", )*"a*" \(open\)$/)
        for (const frame of regex.frames) if (frame.kind === "abort") assert.notStrictEqual(frame.op, "match")
      })
    )

    it.effect("reports a pattern it can't read", () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(parse(redosWith("(a+", "aaa")))
        assert.match(error.message, /Unclosed group/)
        const repeat = yield* Effect.flip(parse(redosWith("*a", "aaa")))
        assert.match(repeat.message, /Nothing to repeat/)
        // A lazy quantifier is refused, not read as an optional greedy one that matches "".
        for (const lazy of ["^a+?$", "a*?", "a??"]) {
          const refused = yield* Effect.flip(parse(redosWith(lazy, "aaa")))
          assert.instanceOf(refused, ParseFailed)
          assert.match(refused.message, /Lazy quantifiers \(\+\?, \*\?, \?\?\) aren't supported/, lazy)
        }
        // A stacked or possessive quantifier is refused too, not silently read as a nested repeat.
        for (const stacked of ["a++a$", "a*+", "a?+", "a+*", "a**", "a?*"]) {
          const refused = yield* Effect.flip(parse(redosWith(stacked, "aaa")))
          assert.instanceOf(refused, ParseFailed)
          assert.match(refused.message, /Stacked or possessive quantifiers \(like \+\+\) aren't supported/, stacked)
        }
        // A multi-line regex diagnostic points to the exact line where the error occurred.
        const multiLine = yield* Effect.flip(parse(redosWith("a\nb)", "ab")))
        assert.instanceOf(multiLine, ParseFailed)
        assert.strictEqual(multiLine.line, 2)
        assert.strictEqual(multiLine.message, "Unmatched )")
      })
    )

    it.effect("still runs an explicitly grouped nested repeat, (a+)+$, as before", () =>
      Effect.gen(function* () {
        const { report } = yield* parse(redosWith("(a+)+$", "aaaa!"))
        assert.strictEqual(report.telemetry.branches, 31)
        assert.isFalse(report.regex?.matched)
        assertBookkeeping(report)
        const match = yield* parse(redosWith("(a+)+$", "aaaa"))
        assert.isTrue(match.report.regex?.matched)
        assert.strictEqual(match.report.regex?.matchEnd, 4)
      })
    )

    it.effect("keeps the matching path when the path sample compacts on it", () =>
      Effect.gen(function* () {
        const { report } = yield* parse(redosWith("a*b|a+b|a", "a".repeat(26)))
        const regex = report.regex!
        assert.isTrue(regex.matched)
        const match = regex.paths.find((path) => path.matched)
        assert.isDefined(match, "the match survived compaction")
        assert.strictEqual(match?.pathIndex, 55)
        assert.strictEqual(regex.paths.at(-1)?.pathIndex, 55, "and is still the last path drawn")
        assertBookkeeping(report)
      })
    )

    it.effect.prop(
      "counts paths exactly for any n below the cap: 2^(n+1) − 1 for (a+)+$, n + 1 for a+$",
      { n: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 })) },
      ({ n }) =>
        Effect.gen(function* () {
          const subject = `${"a".repeat(n)}!`
          const evil = yield* parse(redosWith("(a+)+$", subject))
          const linear = yield* parse(redosWith("a+$", subject))
          assert.strictEqual(evil.report.telemetry.branches, 2 ** (n + 1) - 1)
          assert.strictEqual(linear.report.telemetry.branches, n + 1)
          assertBookkeeping(evil.report)
          assertBookkeeping(linear.report)
        }),
      { arbitrary: { runs: 8 } }
    )

    it.effect.prop(
      "never explores past any cap, and always unwinds what it cut",
      { cap: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 400 })) },
      ({ cap }) =>
        Effect.gen(function* () {
          const { report } = yield* parse(
            requestWith({ _tag: "redos", pattern: "(a|aa)+$", input: `${"a".repeat(10)}!` }, cap)
          )
          assert.strictEqual(report.telemetry.branches, Math.min(cap, 464))
          assert.strictEqual(report.telemetry.capped, cap < 464)
          assertBookkeeping(report)
        }),
      { arbitrary: { runs: 10 } }
    )
  })

  describe("through the worker protocol", () => {
    it.effect("arrives as it left: the same report, and a diagnostic with its line", () =>
      Effect.gen(function* () {
        const inline = yield* ParseEngine
        const worker = new LoopbackWorker()
        const engine = yield* makeWorkerEngine(() => worker, inline)
        yield* attachWorkerEndpoint(ParseProtocol, { Parse: (request) => inline.run(request) }, { port: worker.scope })
        assert.strictEqual(engine.kind, "worker")
        const request = telescopeWith("in the park")
        const direct = yield* inline.run(request)
        const relayed = yield* engine.run(request)
        assert.deepStrictEqual(relayed.report, direct.report)
        assert.isAbove(worker.posted, 0)
        const error = yield* Effect.flip(engine.run(grammarWith("E -> num\nT ->", "1")))
        assert.instanceOf(error, ParseFailed)
        assert.strictEqual(error.line, 2)
      }).pipe(Effect.scoped)
    )

    it.effect("falls back to the page's thread when the worker crashes before it is Ready", () =>
      Effect.gen(function* () {
        const inline = yield* ParseEngine
        const engine = yield* makeWorkerEngine(() => new StillbornWorker(), inline)
        assert.strictEqual(engine.kind, "worker")
        const request = telescopeWith()
        const run = yield* engine.run(request)
        assert.deepStrictEqual(run.report, (yield* inline.run(request)).report)
        // And again: a worker that never started is never retried.
        assert.strictEqual((yield* engine.run(request)).report.telemetry.parses, 2)
      }).pipe(Effect.scoped)
    )

    it.effect("fails every later run, without falling back, when the worker crashes after it was Ready", () =>
      Effect.gen(function* () {
        const inline = yield* ParseEngine
        const worker = new LoopbackWorker()
        const engine = yield* makeWorkerEngine(() => worker, inline)
        yield* attachWorkerEndpoint(ParseProtocol, { Parse: (request) => inline.run(request) }, { port: worker.scope })
        const request = telescopeWith()
        assert.strictEqual((yield* engine.run(request)).report.telemetry.parses, 2)
        assert.isAbove(worker.posted, 0, "the first run went through the worker")
        worker.crash()
        const first = yield* Effect.flip(engine.run(request))
        assert.instanceOf(first, ParseFailed)
        assert.match(first.message, /^The parse worker failed/)
        const second = yield* Effect.flip(engine.run(request))
        assert.strictEqual(second.message, first.message, "the failure is sticky")
      }).pipe(Effect.scoped)
    )
  })
})

describe("the parse engine through the worker protocol, on the wall clock", () => {
  // A real timer turn lets `Ready` cross to the page: live services, not the TestClock.
  it.live(
    "fails the first run, without falling back, when the worker crashes after Ready but before any run",
    () =>
      Effect.gen(function* () {
        const inline = yield* ParseEngine
        const worker = new LoopbackWorker()
        const engine = yield* makeWorkerEngine(() => worker, inline)
        yield* attachWorkerEndpoint(ParseProtocol, { Parse: (request) => inline.run(request) }, { port: worker.scope })
        // Let `Ready` cross to the page, then crash before anything asks the worker for a run.
        yield* Effect.promise(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))
        worker.crash()
        const first = yield* Effect.flip(engine.run(telescopeWith()))
        assert.instanceOf(first, ParseFailed)
        assert.match(first.message, /^The parse worker failed/)
        assert.strictEqual(worker.posted, 0, "no run reached the dead worker, and none ran inline instead")
      }).pipe(Effect.provide(ParseEngine.layerInline)),
    120_000
  )
})

/**
 * A Worker served in this thread: what the page posts is cloned to the worker's side on a microtask, as a browser
 * would structured-clone it, and the worker's answers come back the same way.
 */
class LoopbackWorker implements WorkerPort {
  posted = 0
  private readonly page = new EventTarget()
  private readonly inside = new EventTarget()

  readonly scope: WorkerEndpointPort = {
    postMessage: (message) => {
      const data = structuredClone(message)
      queueMicrotask(() => this.page.dispatchEvent(new MessageEvent("message", { data })))
    },
    addEventListener: (type, listener) => this.inside.addEventListener(type, (event) => listener(asPortEvent(event))),
    removeEventListener: () => {},
  }

  postMessage(message: unknown): void {
    this.posted++
    const data = structuredClone(message)
    queueMicrotask(() => this.inside.dispatchEvent(new MessageEvent("message", { data })))
  }
  terminate(): void {}
  addEventListener(type: "message" | "messageerror" | "error", listener: (event: WorkerPortEvent) => void): void {
    this.page.addEventListener(type, (event) => listener(asPortEvent(event)))
  }
  removeEventListener(): void {}
  /** The worker raises `error`, as an uncaught exception inside it would. */
  crash(): void {
    this.page.dispatchEvent(new Event("error"))
  }
}

/** A worker whose script never loads: it raises `error` before it can say `Ready`. */
class StillbornWorker implements WorkerPort {
  postMessage(): void {}
  terminate(): void {}
  addEventListener(type: "message" | "messageerror" | "error", listener: (event: WorkerPortEvent) => void): void {
    if (type === "error") queueMicrotask(() => listener({ type: "error" }))
  }
  removeEventListener(): void {}
}

const asPortEvent = (event: Event): WorkerPortEvent =>
  event instanceof MessageEvent ? { type: event.type, data: event.data } : { type: event.type }

describe("the step inspector's partition", () => {
  const groups = (...captures: ReadonlyArray<readonly [string, boolean]>) =>
    JSON.stringify({ groups: captures.map(([text, open]) => ({ text, open })) })
  it("names group 1's iterations, and marks the one the cursor is still inside as open", () => {
    assert.strictEqual(formatPartition(groups(["aaaaaaaaaaaa", true])), 'group 1: "aaaaaaaaaaaa" (open)')
    assert.strictEqual(
      formatPartition(groups(["aaa", false], ["aa", false], ["a", true])),
      'group 1: "aaa", "aa", "a" (open)'
    )
    assert.strictEqual(formatPartition(groups(["a", false], ["a", false])), 'group 1: "a", "a"')
    assert.strictEqual(formatPartition(JSON.stringify({ plain: "aaaaaaaa" })), 'matched so far: "aaaaaaaa"')
    assert.strictEqual(formatPartition(""), "(empty)")
    assert.strictEqual(formatPartition("matched"), "first match found")
    assert.strictEqual(formatPartition("branch_cap"), "branch cap")
  })
  it('prints captured delimiters as text: ( ) " \\ , and spaces never split a capture', () => {
    assert.strictEqual(formatPartition(groups([")(", false])), 'group 1: ")("')
    assert.strictEqual(formatPartition(groups(["(", false], [")", true])), 'group 1: "(", ")" (open)')
    assert.strictEqual(formatPartition(groups(['a", b', false])), 'group 1: "a\\", b"')
    assert.strictEqual(formatPartition(groups(["\\(", false])), 'group 1: "\\\\("')
    assert.strictEqual(formatPartition(JSON.stringify({ plain: "[x]" })), 'matched so far: "[x]"')
  })
  it("escapes a captured quote or backslash, so one capture never reads as two, and keeps runs of spaces", () => {
    // (......) on a", "b: one six-character capture, not "a" and "b".
    assert.strictEqual(formatPartition(groups(['a", "b', false])), String.raw`group 1: "a\", \"b"`)
    assert.strictEqual(formatPartition(groups(["a\\b", false])), String.raw`group 1: "a\\b"`)
    assert.strictEqual(formatPartition(groups(["a  b", false])), 'group 1: "a  b"')
    assert.strictEqual(formatPartition(groups([")(", false])), 'group 1: ")("')
    assert.strictEqual(formatPartition(JSON.stringify({ plain: 'say "hi"' })), String.raw`matched so far: "say \"hi\""`)
  })
})
