import { assert, describe, it as standalone, layer } from "@effect/vitest"
import { attachWorkerEndpoint } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import type {
  PageWireMessage,
  WorkerEndpointPort,
  WorkerPort,
  WorkerPortEvent,
} from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Deferred, Effect, Predicate, Schema } from "effect"

import { DefaultMaxBranches, ParseFailed, ParseProtocol, specimenInputs } from "#domain/parse"
import type { ParseReport } from "#domain/parse"
import {
  grammarVariants,
  telescopeLexicon,
  telescopePhrases,
  timefliesLexicon,
  timefliesPresets,
} from "#domain/specimens"

import { describeFrame, formatPartition } from "../src/components/backtracking.ts"
import { makeWorkerEngine, ParseEngine } from "../src/services/parse-engine.ts"
import { present, catalan, grammarWith, parse, redosWith, requestWith, telescopeWith } from "./fixtures.ts"

const assertBookkeeping = (report: ParseReport) => {
  const t = report.telemetry
  assert.strictEqual(t.finallyRuns, t.parses + t.aborts, "one finally per finished or aborted branch")
  assert.strictEqual(t.catchRuns, 0, "k.abort() skips catch")
  assert.isAtMost(t.branches, t.maxBranches)
  assert.isAtLeast(t.resumes, t.forks, "every fork resumed at least once")

  if (report.regex !== null) {
    assert.strictEqual(t.parses, report.regex.matched ? 1 : 0, "a regex stops at its first match")
  }
}

const chain = (length: number) =>
  [...Array.from({ length }, (_, i) => `A${i} -> A${i + 1}`), `A${length} -> num`].join("\n")

const variant = (value: string) => present(grammarVariants.find((item) => item.value === value))

const timeflies = (sentence: string) =>
  requestWith(specimenInputs.timeflies.make({ sentence, lexicon: timefliesLexicon }))

type Listener = (event: WorkerPortEvent) => void

type Channel = Parameters<WorkerPort["addEventListener"]>[0]

class LoopbackWorker implements WorkerPort {
  posted = 0
  readonly ready = Deferred.makeUnsafe<boolean>()
  private readonly page = new Map<Channel, Set<Listener>>()
  private readonly inside = new Set<Listener>()

  readonly scope: WorkerEndpointPort = {
    postMessage: (message) => {
      const data = structuredClone(message)

      queueMicrotask(() => {
        for (const listener of this.page.get("message") ?? []) {
          listener({ type: "message", data })
        }

        if (Predicate.isTagged(data, "Ready")) {
          Deferred.doneUnsafe(this.ready, Effect.succeed(true))
        }
      })
    },
    addEventListener: (_type, listener) => {
      this.inside.add(listener)
    },
    removeEventListener: (_type, listener) => {
      this.inside.delete(listener)
    },
  }

  postMessage(message: PageWireMessage) {
    const data = structuredClone(message)
    this.posted += 1
    queueMicrotask(() => {
      for (const listener of this.inside) {
        listener({ type: "message", data })
      }
    })
  }

  addEventListener(type: Channel, listener: Listener) {
    const listeners = this.page.get(type) ?? new Set<Listener>()
    listeners.add(listener)
    this.page.set(type, listeners)
  }

  removeEventListener(type: Channel, listener: Listener) {
    this.page.get(type)?.delete(listener)
  }

  terminate() {
    this.page.clear()
    this.inside.clear()
  }

  crash() {
    for (const listener of this.page.get("error") ?? []) {
      listener({ type: "error" })
    }
  }
}

layer(ParseEngine.layerInline)("the parse engine", (it) => {
  describe("01 telescope: PP attachment", () => {
    it.effect("walks the Catalan numbers 1, 2, 5, 14, 42 as prepositional phrases are added", () =>
      Effect.gen(function* walksCatalanNumbersPrepositionalPhrasesAre() {
        const counts: number[] = []

        const none = yield* parse(
          requestWith(specimenInputs.telescope.make({ sentence: "I saw the man", lexicon: telescopeLexicon }))
        )

        counts.push(none.report.telemetry.parses)

        for (let k = 0; k <= telescopePhrases.length; k += 1) {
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
      Effect.gen(function* glossesTwoReadingsTelescopeTheirTrees() {
        const { report } = yield* parse(telescopeWith())
        const glosses = report.readings.map((reading) => reading.gloss)
        assert.sameMembers(glosses, ["I used the telescope to see the man", "The man had the telescope"])
        const hosts = report.readings.map((reading) => reading.attachments[0]?.host)
        assert.sameMembers(hosts, ["VP", "NP"])

        for (const reading of report.readings) {
          assert.match(JSON.stringify(reading.tree), /attach PP to (?:NP|VP)/u)
        }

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
        Effect.gen(function* findsCatalanKReadingsTelescope() {
          const run = yield* parse(telescopeWith(...phrases))
          assert.strictEqual(run.report.telemetry.parses, catalan(phrases.length + 2))
          assertBookkeeping(run.report)
        }),
      { arbitrary: { runs: 10 } }
    )
  })

  describe("02 time flies: lexical and structural ambiguity", () => {
    it.effect("finds the four readings of “time flies like an arrow”, each with its own tags", () =>
      Effect.gen(function* findsFourReadingsTimeFliesLike() {
        const { report } = yield* parse(timeflies("time flies like an arrow"))
        assertBookkeeping(report)
        assert.strictEqual(report.telemetry.parses, 4)
        assert.sameMembers(
          report.readings.map((reading) => reading.tags.join(" ")),
          ["Noun Verb Prep Det Noun", "Noun Noun Verb Det Noun", "Verb Noun Prep Det Noun", "Verb Noun Prep Det Noun"]
        )
        const imperatives = report.readings.filter((reading) => reading.tags[0] === "Verb")
        assert.sameMembers(
          imperatives.map((reading) => reading.attachments[0]?.host),
          ["NP", "VP"]
        )
        assert.isTrue(report.readings.some((reading) => reading.gloss.includes("compound noun")))
        assert.isAbove(report.telemetry.aborts, report.telemetry.parses)
      })
    )

    it.effect("finds two readings for “fruit flies like a banana” and “flying planes can be dangerous”", () =>
      Effect.gen(function* findsTwoReadingsFruitFliesLike() {
        for (const sentence of ["fruit flies like a banana", "flying planes can be dangerous"]) {
          const { report } = yield* parse(timeflies(sentence))
          assertBookkeeping(report)
          assert.strictEqual(report.telemetry.parses, 2, sentence)
        }
      })
    )

    it.effect("parses the 8-word buffalo preset cleanly with canonical and structural readings", () =>
      Effect.gen(function* parsesWordBuffaloPresetCleanlyCanonical() {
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
          present(report.readings[0]).gloss,
          "Bison from Buffalo that bison from Buffalo bully, themselves bully bison from Buffalo"
        )
        assert.strictEqual(
          present(report.readings[2]).gloss,
          "Bison from Buffalo bully bison from Buffalo that bison from Buffalo bully"
        )
        assert.strictEqual(new Set(report.readings.map((reading) => reading.gloss)).size, 6)
        assert.strictEqual(new Set(report.readings.map((reading) => reading.bracket)).size, 6)
      })
    )

    it.effect("parses shorter 3-word and 5-word buffalo variants cleanly", () =>
      Effect.gen(function* parsesShorterWordWordBuffaloVariants() {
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
      Effect.gen(function* readsPennTreebankTagsSameParts() {
        const penn = timefliesLexicon
          .replaceAll(/\bNoun\b/gu, "NN")
          .replaceAll(/\bVerb\b/gu, "VB")
          .replaceAll(/\bPrep\b/gu, "IN")
          .replaceAll(/\bDet\b/gu, "DT")
          .replaceAll(/\bAdj\b/gu, "JJ")
          .replaceAll(/\bGerund\b/gu, "VBG")
          .replaceAll(/\bAux\b/gu, "MD")

        for (const sentence of timefliesPresets) {
          const short = yield* parse(timeflies(sentence))
          const long = yield* parse(requestWith(specimenInputs.timeflies.make({ sentence, lexicon: penn })))
          assert.deepStrictEqual(
            long.report.readings.map((reading) => reading.gloss),
            short.report.readings.map((reading) => reading.gloss)
          )
          assert.strictEqual(long.report.telemetry.forks, short.report.telemetry.forks, sentence)
        }
      })
    )

    it.effect("reads an unknown word as a noun, and reports a bad lexicon line", () =>
      Effect.gen(function* readsUnknownWordNounReportsBad() {
        const { report } = yield* parse(timeflies("time flies like a zeppelin"))
        assert.isFalse(present(report.tokens[4]).known)
        assert.strictEqual(report.telemetry.parses, 4)

        const error = yield* Effect.flip(
          parse(requestWith(specimenInputs.timeflies.make({ sentence: "time", lexicon: "time: NN\nflies VBZ" })))
        )

        assert.instanceOf(error, ParseFailed)
        assert.strictEqual(error.line, 2)
      })
    )

    it.effect("stops a modal chain at the depth limit with a clean report, keeping readings that fit", () =>
      Effect.gen(function* stopsModalChainAtDepthLimit() {
        const fits = yield* parse(timeflies(`planes ${"can ".repeat(11)}be`))
        assert.strictEqual(fits.report.telemetry.parses, 1)
        assert.isFalse(fits.report.telemetry.depthCapped)
        assertBookkeeping(fits.report)
        const deep = yield* parse(timeflies(`planes ${"can ".repeat(15)}be`))
        assert.strictEqual(deep.report.tokens.length, 17)
        assert.strictEqual(deep.report.telemetry.parses, 0)
        assert.isTrue(deep.report.telemetry.depthCapped, "the missing reading is reported, not a RangeError")
        assertBookkeeping(deep.report)
        const { report } = yield* parse(timeflies("time flies like an arrow"))
        assert.isFalse(report.telemetry.depthCapped)
      })
    )
  })

  describe("03 precedence: a BNF interpreter", () => {
    it.effect("finds the five bracketings of 1 + 2 * 3 + 4 under the ambiguous grammar, with their values", () =>
      Effect.gen(function* findsFiveBracketingsUnderAmbiguousGrammar() {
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
      Effect.gen(function* findsOneParseUnderLayeredGrammar() {
        const fixed = yield* parse(grammarWith(variant("fixed").grammar, variant("fixed").input))
        assert.strictEqual(fixed.report.telemetry.parses, 1)
        assert.strictEqual(present(fixed.report.readings[0]).value, 11)
        const dangling = yield* parse(grammarWith(variant("dangling").grammar, variant("dangling").input))
        assert.strictEqual(dangling.report.telemetry.parses, 2)
        assert.sameMembers(
          dangling.report.readings.map((reading) => reading.gloss),
          ["if a then (if b then s1 else s2)", "if a then (if b then s1) else s2"]
        )
        const nearest = yield* parse(grammarWith(variant("danglingFixed").grammar, variant("danglingFixed").input))
        assert.strictEqual(nearest.report.telemetry.parses, 1)
        assert.strictEqual(present(nearest.report.readings[0]).gloss, "if a then (if b then s1 else s2)")

        for (const run of [fixed, dangling, nearest]) {
          assertBookkeeping(run.report)
        }
      })
    )

    it.effect("terminates on left and unary recursion, failing the repeated (rule, span) instead of looping", () =>
      Effect.gen(function* terminatesLeftUnaryRecursionFailingRepeated() {
        const { report } = yield* parse(grammarWith("E -> E | E + E | num", "1 + 2 + 3"))
        assert.strictEqual(report.telemetry.parses, 2)
        assertBookkeeping(report)
        assert.isAbove(report.telemetry.aborts, 0)
        assert.isFalse(report.telemetry.depthCapped, "a repeated (rule, span) isn't the depth cap")
      })
    )

    it.effect("reads a quoted symbol as a terminal, even when a rule has its name", () =>
      Effect.gen(function* readsQuotedSymbolTerminalEvenRule() {
        const grammar = "S -> 'A' A\nA -> num"
        const { report } = yield* parse(grammarWith(grammar, "A 1"))
        assert.strictEqual(report.telemetry.parses, 1)
        const [literal, rule] = present(report.readings[0]).tree.children
        assert.strictEqual(literal?.label, "A")
        assert.strictEqual(literal?.word, "A")
        assert.lengthOf(literal?.children ?? [], 0, "a terminal leaf")
        assert.strictEqual(rule?.label, "A")
        assert.strictEqual(rule?.children[0]?.word, "1")
        const number = yield* parse(grammarWith(grammar, "1 1"))
        assert.strictEqual(number.report.telemetry.parses, 0)
        assertBookkeeping(number.report)
      })
    )

    it.effect("matches num and id as token classes, never as the words num and id, and 'num' only as that word", () =>
      Effect.gen(function* matchesNumIdTokenClassesNever() {
        const ambiguous = variant("ambiguous").grammar
        const word = yield* parse(grammarWith(ambiguous, "num + 1"))
        assert.strictEqual(word.report.telemetry.parses, 0, "the word num is not a number")
        assertBookkeeping(word.report)
        const both = "S -> num | 'num'"
        const literal = yield* parse(grammarWith(both, "num"))
        assert.strictEqual(literal.report.telemetry.parses, 1)
        assert.strictEqual(present(literal.report.readings[0]).tree.children[0]?.word, "num")
        const number = yield* parse(grammarWith(both, "7"))
        assert.strictEqual(number.report.telemetry.parses, 1)
        assert.strictEqual(present(number.report.readings[0]).tree.children[0]?.word, "7")
        assert.strictEqual((yield* parse(grammarWith("S -> id '=' num", "x = 1"))).report.telemetry.parses, 1)
        assert.strictEqual((yield* parse(grammarWith("S -> id '=' num", "1 = 1"))).report.telemetry.parses, 0)
        assert.strictEqual((yield* parse(grammarWith("S -> let id", "let x"))).report.telemetry.parses, 1)
        assert.strictEqual((yield* parse(grammarWith("S -> let id", "var x"))).report.telemetry.parses, 0)
      })
    )

    it.effect("reads a quoted '|' or '#' as a literal token, not an alternative or a comment", () =>
      Effect.gen(function* readsQuoted() {
        const bar = yield* parse(grammarWith("S -> '|' | num # a comment", "|"))
        assert.strictEqual(bar.report.telemetry.parses, 1)
        assert.strictEqual(present(bar.report.readings[0]).tree.children[0]?.word, "|")
        assert.strictEqual((yield* parse(grammarWith("S -> '|' | num # a comment", "7"))).report.telemetry.parses, 1)
        const hash = yield* parse(grammarWith('S -> "#" num', "# 1"))
        assert.strictEqual(hash.report.telemetry.parses, 1)
        assert.deepStrictEqual(
          present(hash.report.readings[0]).tree.children.map((child) => child.word),
          ["#", "1"]
        )
        const primed = yield* parse(grammarWith("E -> T E'\nE' -> + T | '#'\nT -> num", "1 + 2"))
        assert.strictEqual(primed.report.telemetry.parses, 1)
        assertBookkeeping(primed.report)
      })
    )

    it.effect("parses a deep acyclic unary chain, and says so when a derivation passes the depth limit", () =>
      Effect.gen(function* parsesDeepAcyclicUnaryChainSays() {
        const deep = yield* parse(grammarWith(chain(10), "7"))
        assert.strictEqual(deep.report.telemetry.parses, 1)
        assert.strictEqual(present(deep.report.readings[0]).tree.children[0]?.label, "A1")
        assert.strictEqual(present(deep.report.readings[0]).value, 7)
        assert.isFalse(deep.report.telemetry.depthCapped)
        assertBookkeeping(deep.report)
        const tooDeep = yield* parse(grammarWith(chain(40), "7"))
        assert.strictEqual(tooDeep.report.telemetry.parses, 0)
        assert.isTrue(tooDeep.report.telemetry.depthCapped, "the missing parse is reported, not silently dropped")
        assertBookkeeping(tooDeep.report)
      })
    )

    it.effect("reports a grammar it can't read at its line", () =>
      Effect.gen(function* reportsGrammarItCan() {
        const empty = yield* Effect.flip(parse(grammarWith("E -> num\nT -> | num", "1")))
        assert.strictEqual(empty.line, 2)
        assert.match(empty.message, /Empty alternative for T/u)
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
        Effect.gen(function* findsCatalanKBracketingsKOperators() {
          const k = Math.min(ops.length, digits.length - 1)

          if (k === 0) {
            return
          }

          const tokens: string[] = [String(digits[0])]

          for (let i = 0; i < k; i += 1) {
            tokens.push(present(ops[i]), String(digits[i + 1]))
          }

          const input = tokens.join(" ")
          const ambiguous = yield* parse(grammarWith(variant("ambiguous").grammar, input))
          assert.strictEqual(ambiguous.report.telemetry.parses, catalan(k), input)
          assert.strictEqual(new Set(ambiguous.report.readings.map((reading) => reading.gloss)).size, catalan(k))
          assertBookkeeping(ambiguous.report)
          const layered = yield* parse(grammarWith(variant("fixed").grammar, input))
          assert.strictEqual(layered.report.telemetry.parses, 1, input)

          const expected = input
            .split(" + ")
            .reduce((sum, term) => sum + term.split(" * ").reduce((p, d) => p * Number(d), 1), 0)

          assert.strictEqual(present(layered.report.readings[0]).value, expected, input)
        }),
      { arbitrary: { runs: 10 } }
    )
  })

  describe("04 ReDoS: the backtracking matcher", () => {
    for (const n of [4, 6, 8, 10] as const) {
      it.effect(`explores 2^(${n} + 1) − 1 paths for (a+)+$ on a^${n}!`, () =>
        Effect.gen(function* exploresNPaths() {
          const { report } = yield* parse(redosWith("(a+)+$", `${"a".repeat(n)}!`))
          assert.strictEqual(report.telemetry.branches, 2 ** (n + 1) - 1, `n = ${n}`)
          assert.isFalse(report.telemetry.capped)
          assert.isFalse(report.regex?.matched)
          assertBookkeeping(report)
        })
      )
    }

    it.effect("stops cleanly at the cap from n = 11 and plots the exponential vs linear curves", () =>
      Effect.gen(function* stopsCleanlyAtCap() {
        const { report } = yield* parse(redosWith("(a+)+$", `${"a".repeat(12)}!`))
        assert.isTrue(report.telemetry.capped)
        assert.strictEqual(report.telemetry.branches, DefaultMaxBranches)
        assertBookkeeping(report)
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
      Effect.gen(function* fixesEvilRegexExploresNPaths() {
        const { report } = yield* parse(redosWith("a+$", `${"a".repeat(12)}!`))
        assert.strictEqual(report.telemetry.branches, 13)
        assert.isFalse(report.telemetry.capped)
        assert.strictEqual(report.regex?.reach, 12)
        assertBookkeeping(report)
      })
    )

    it.effect("stops at the first match, aborting the alternatives left, as a real engine does", () =>
      Effect.gen(function* stopsAtFirstMatchAbortingAlternatives() {
        const { report } = yield* parse(redosWith("(a+)+$", "aaaa"))
        assert.isTrue(report.regex?.matched)
        assert.strictEqual(report.regex?.matchEnd, 4)
        assert.strictEqual(report.telemetry.parses, 1)
        assertBookkeeping(report)
        const overlap = yield* parse(redosWith("(a|aa)+$", "aaaaaa"))
        assert.isTrue(overlap.report.regex?.matched)
        assert.strictEqual(
          formatPartition(present(overlap.report.regex.paths.at(-1)).partition),
          `group 1: ${Array.from({ length: 6 }, () => '"a"').join(", ")}`
        )
      })
    )

    it.effect("counts quantifier forks over the whole run, past the frame log's limit", () =>
      Effect.gen(function* countsQuantifierForksOverWholeRun() {
        const { report } = yield* parse(redosWith("(a|a)(a|a)(a|a)(a|a)(a|a)(a|a)(a|a)b|a+", `${"a".repeat(12)}!`))
        const regex = present(report.regex)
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
          present(bundled.report.regex).quantifierForks,
          present(bundled.report.regex).frames.filter((frame) => frame.kind === "resume" && frame.op === "quantifier")
            .length,
          "below the limit, the count is the logged quantifier resumes"
        )
        const alternation = yield* parse(redosWith("a|b", "ab"))
        assert.strictEqual(present(alternation.report.regex).quantifierForks, 0)
        assertBookkeeping(report)
      })
    )

    it.effect("logs frames and paths: each path resumed from a fork and ended where it failed", () =>
      Effect.gen(function* logsFramesPathsPathResumedFork() {
        const { report } = yield* parse(redosWith("(a+)+$", `${"a".repeat(4)}!`))
        const regex = present(report.regex)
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
          regex.paths.find((path) => /^group 1: "a+"(?:, "a+")+$/u.test(formatPartition(path.partition))),
          "some path split the a's"
        )
        const long = present((yield* parse(redosWith("(a+)+$", `${"a".repeat(12)}!`))).report.regex)
        assert.isAbove(long.pathStride, 1)
        assert.isTrue(long.frames.some((frame, index) => frame.step > index))

        for (const path of long.paths) {
          const terminal = present(
            long.frames.find(
              (frame) => frame.pathIndex === path.pathIndex && frame.kind === (path.matched ? "match" : "abort")
            )
          )

          assert.strictEqual(terminal.partition, path.partition)
          assert.strictEqual(terminal.pos, path.end)
        }

        assert.isAtLeast(long.paths.length, 28)
        assert.isBelow(long.paths.length, 56)
        assert.isBelow(Math.min(...long.paths.map((path) => path.fork)), 3, "late paths fork near the start")
      })
    )

    it.effect("keeps each bucket's deepest rewind, with that path's own fork: (a+)+$ on aⁿ!", () =>
      Effect.gen(function* keepsBucket() {
        for (const n of [8, 12]) {
          const regex = present((yield* parse(redosWith("(a+)+$", `${"a".repeat(n)}!`))).report.regex)
          const stride = regex.pathStride
          assert.isAbove(stride, 1, "the sample merges paths")

          for (const [index, path] of regex.paths.entries()) {
            assert.strictEqual(Math.floor(path.pathIndex / stride), index)
          }

          const prefix = regex.frames.filter((frame, index) => frame.step === index)

          const ended = (pathIndex: number) =>
            prefix.some((frame) => (frame.kind === "abort" || frame.kind === "match") && frame.pathIndex === pathIndex)

          const ownFork = (pathIndex: number) => {
            const resumes = prefix.filter((frame) => frame.kind === "resume" && frame.pathIndex === pathIndex)
            assert.isAbove(resumes.length, 0, `path #${pathIndex + 1} resumed in the logged frames`)

            return Math.min(...resumes.map((frame) => frame.pos))
          }

          let compared = 0

          for (const [index, path] of regex.paths.entries()) {
            if (ended(path.pathIndex)) {
              assert.strictEqual(path.fork, ownFork(path.pathIndex), `path #${path.pathIndex + 1}`)
            }

            for (let other = index * stride; other < (index + 1) * stride; other += 1) {
              if (!ended(other)) {
                continue
              }

              assert.isAtLeast(ownFork(other), path.fork, `n = ${n}, row ${index}: path #${other + 1}`)
              compared += 1
            }
          }

          if (n === 8) {
            assert.isAbove(compared, 2 * stride, "the log covers whole buckets")
          }
        }
      })
    )

    it.effect('prints a captured ( or ) as text, never a delimiter: (..) on )( captures ")("', () =>
      Effect.gen(function* printsCapturedOrTextNeverDelimiter() {
        const regex = present((yield* parse(redosWith("(..)", ")("))).report.regex)
        assert.isTrue(regex.matched)
        assert.strictEqual(formatPartition(present(regex.paths.at(-1)).partition), 'group 1: ")("')
        const match = present(regex.frames.find((frame) => frame.kind === "match"))
        assert.strictEqual(formatPartition(match.partition), 'group 1: ")("')

        for (const frame of regex.frames) {
          assert.notInclude(formatPartition(frame.partition), '"", ""')
        }
      })
    )

    it.effect("finishes a first match before the cap: a|b on a with a cap of one matched, uncapped", () =>
      Effect.gen(function* finishesFirstMatchBeforeCapB() {
        const { report } = yield* parse(requestWith(specimenInputs.redos.make({ pattern: "a|b", input: "a" }), 1))
        assert.isTrue(report.regex?.matched)
        assert.isFalse(report.telemetry.capped)
        assert.strictEqual(report.telemetry.branches, 1)
        assertBookkeeping(report)
        const cut = yield* parse(requestWith(specimenInputs.redos.make({ pattern: "a|b|c", input: "c" }), 1))
        assert.isFalse(cut.report.regex?.matched)
        assert.isTrue(cut.report.telemetry.capped)
      })
    )

    it.effect("says why it cut a fork's untried options: the first match, never the cap, for a|b on a", () =>
      Effect.gen(function* saysWhyItCutFork() {
        const { report } = yield* parse(redosWith("a|b", "a"))
        const cuts = present(report.regex).frames.filter((frame) => frame.kind === "cut")
        assert.lengthOf(cuts, 1)
        assert.strictEqual(present(cuts[0]).partition, "matched")
        assert.strictEqual(describeFrame(present(cuts[0])), "matched: skipped untried options for a|b")
        assert.notMatch(describeFrame(present(cuts[0])), /cap/u)
        assert.isFalse(report.telemetry.capped)
        const capped = yield* parse(requestWith(specimenInputs.redos.make({ pattern: "a|b|c", input: "c" }), 1))
        const stopped = present(capped.report.regex).frames.filter((frame) => frame.kind === "cut")
        assert.isAbove(stopped.length, 0)

        for (const frame of stopped) {
          assert.strictEqual(frame.partition, "branch_cap")
          assert.match(describeFrame(frame), /^branch cap: stopped untried options for /u)
        }
      })
    )

    it.effect("labels every frame with its path, its operation and the partition it owns", () =>
      Effect.gen(function* labelsEveryFramePathOperationPartition() {
        const { report } = yield* parse(redosWith("(a|aa)+$", "aaaa!"))
        const regex = present(report.regex)
        assert.strictEqual(regex.pathStride, 1)

        for (const [index, path] of regex.paths.entries()) {
          assert.strictEqual(path.pathIndex, index)
        }

        const ends = regex.frames.filter((frame) => frame.kind === "abort" || frame.kind === "match")
        assert.deepStrictEqual(
          ends.map((frame) => frame.pathIndex),
          regex.paths.map((path) => path.pathIndex)
        )

        for (let i = 1; i < regex.frames.length; i += 1) {
          assert.isAtLeast(
            present(regex.frames[i]).pathIndex,
            present(regex.frames[i - 1]).pathIndex,
            "frames run path by path"
          )
        }

        const resumes = regex.frames.filter((frame) => frame.kind === "resume")
        assert.sameMembers([...new Set(resumes.map((frame) => frame.op))], ["quantifier", "alternation"])

        for (const frame of resumes) {
          assert.strictEqual(frame.label, frame.op === "alternation" ? "a|aa" : "(a|aa)+")
        }

        const second = present(resumes.find((frame) => frame.op === "alternation" && frame.alt === 1))
        assert.match(formatPartition(second.partition), /^group 1: (?:"a+", )*"a*" \(open\)$/u)

        for (const frame of regex.frames) {
          if (frame.kind === "abort") {
            assert.notStrictEqual(frame.op, "match")
          }
        }
      })
    )

    it.effect("reports a pattern it can't read", () =>
      Effect.gen(function* reportsPatternItCan() {
        const error = yield* Effect.flip(parse(redosWith("(a+", "aaa")))
        assert.match(error.message, /Unclosed group/u)
        const repeat = yield* Effect.flip(parse(redosWith("*a", "aaa")))
        assert.match(repeat.message, /Nothing to repeat/u)

        for (const lazy of ["^a+?$", "a*?", "a??"]) {
          const refused = yield* Effect.flip(parse(redosWith(lazy, "aaa")))
          assert.instanceOf(refused, ParseFailed)
          assert.match(refused.message, /Lazy quantifiers \(\+\?, \*\?, \?\?\) aren't supported/u, lazy)
        }

        for (const stacked of ["a++a$", "a*+", "a?+", "a+*", "a**", "a?*"]) {
          const refused = yield* Effect.flip(parse(redosWith(stacked, "aaa")))
          assert.instanceOf(refused, ParseFailed)
          assert.match(refused.message, /Stacked or possessive quantifiers \(like \+\+\) aren't supported/u, stacked)
        }

        const multiLine = yield* Effect.flip(parse(redosWith("a\nb)", "ab")))
        assert.instanceOf(multiLine, ParseFailed)
        assert.strictEqual(multiLine.line, 2)
        assert.strictEqual(multiLine.message, "Unmatched )")
      })
    )

    it.effect("still runs an explicitly grouped nested repeat, (a+)+$, as before", () =>
      Effect.gen(function* stillRunsExplicitlyGroupedNestedRepeat() {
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
      Effect.gen(function* keepsMatchingPathPathSampleCompacts() {
        const { report } = yield* parse(redosWith("a*b|a+b|a", "a".repeat(26)))
        const regex = present(report.regex)
        assert.isTrue(regex.matched)
        const match = regex.paths.find((path) => path.matched)
        assert.isDefined(match, "the match survived compaction")
        assert.strictEqual(match?.pathIndex, 55)
        assert.strictEqual(regex.paths.at(-1)?.pathIndex, 55, "and is still the last path drawn")
        assertBookkeeping(report)
      })
    )

    for (let n = 1; n <= 10; n += 1) {
      it.effect(`counts all nested and linear paths below the cap at n = ${n}`, () =>
        Effect.gen(function* countPaths() {
          const subject = `${"a".repeat(n)}!`
          const evil = yield* parse(redosWith("(a+)+$", subject))
          const linear = yield* parse(redosWith("a+$", subject))
          assert.strictEqual(evil.report.telemetry.branches, 2 ** (n + 1) - 1)
          assert.strictEqual(linear.report.telemetry.branches, n + 1)
          assertBookkeeping(evil.report)
          assertBookkeeping(linear.report)
        })
      )
    }

    it.effect.prop(
      "never explores past any cap, and always unwinds what it cut",
      { cap: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 400 })) },
      ({ cap }) =>
        Effect.gen(function* neverExploresPastAnyCapAlways() {
          const { report } = yield* parse(
            requestWith(specimenInputs.redos.make({ pattern: "(a|aa)+$", input: `${"a".repeat(10)}!` }), cap)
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
      Effect.gen(function* arrivesItLeftSameReportDiagnostic() {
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
      Effect.gen(function* fallsBackPage() {
        const inline = yield* ParseEngine
        const worker = new LoopbackWorker()
        const engine = yield* makeWorkerEngine(() => worker, inline)
        worker.crash()
        assert.strictEqual(engine.kind, "worker")
        const request = telescopeWith()
        const run = yield* engine.run(request)
        assert.deepStrictEqual(run.report, (yield* inline.run(request)).report)
        assert.strictEqual((yield* engine.run(request)).report.telemetry.parses, 2)
      }).pipe(Effect.scoped)
    )

    it.effect("fails every later run, without falling back, when the worker crashes after it was Ready", () =>
      Effect.gen(function* failsEveryLaterRunWithoutFalling() {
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
        assert.match(first.message, /^The parse stopped/u)
        const second = yield* Effect.flip(engine.run(request))
        assert.strictEqual(second.message, first.message, "the failure is sticky")
      }).pipe(Effect.scoped)
    )
  })
})

describe("the parse engine through the worker protocol, on the wall clock", () => {
  standalone.live(
    "fails the first run, without falling back, when the worker crashes after Ready but before any run",
    () =>
      Effect.gen(function* failsFirstRunWithoutFallingBack() {
        const inline = yield* ParseEngine
        const worker = new LoopbackWorker()
        const engine = yield* makeWorkerEngine(() => worker, inline)
        yield* attachWorkerEndpoint(ParseProtocol, { Parse: (request) => inline.run(request) }, { port: worker.scope })
        yield* Deferred.await(worker.ready)
        worker.crash()
        const first = yield* Effect.flip(engine.run(telescopeWith()))
        assert.instanceOf(first, ParseFailed)
        assert.match(first.message, /^The parse stopped/u)
        assert.strictEqual(worker.posted, 0, "no run reached the dead worker, and none ran inline instead")
      }).pipe(Effect.provide(ParseEngine.layerInline))
  )
})

const groups = (...captures: readonly (readonly [string, boolean])[]) =>
  JSON.stringify({ groups: captures.map(([text, open]) => ({ text, open })) })

describe("the step inspector's partition", () => {
  standalone("names group 1's iterations, and marks the one the cursor is still inside as open", () => {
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
  standalone('prints captured delimiters as text: ( ) " \\ , and spaces never split a capture', () => {
    assert.strictEqual(formatPartition(groups([")(", false])), 'group 1: ")("')
    assert.strictEqual(formatPartition(groups(["(", false], [")", true])), 'group 1: "(", ")" (open)')
    assert.strictEqual(formatPartition(groups(['a", b', false])), 'group 1: "a\\", b"')
    assert.strictEqual(formatPartition(groups(["\\(", false])), 'group 1: "\\\\("')
    assert.strictEqual(formatPartition(JSON.stringify({ plain: "[x]" })), 'matched so far: "[x]"')
  })
  standalone(
    "escapes a captured quote or backslash, so one capture never reads as two, and keeps runs of spaces",
    () => {
      assert.strictEqual(formatPartition(groups(['a", "b', false])), String.raw`group 1: "a\", \"b"`)
      assert.strictEqual(formatPartition(groups(["a\\b", false])), String.raw`group 1: "a\\b"`)
      assert.strictEqual(formatPartition(groups(["a  b", false])), 'group 1: "a  b"')
      assert.strictEqual(formatPartition(groups([")(", false])), 'group 1: ")("')
      assert.strictEqual(
        formatPartition(JSON.stringify({ plain: 'say "hi"' })),
        String.raw`matched so far: "say \"hi\""`
      )
    }
  )
})
