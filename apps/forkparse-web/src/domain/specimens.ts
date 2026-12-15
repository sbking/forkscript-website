import { Schema } from "effect"
import { absurd } from "effect/Function"

import { DefaultMaxBranches, specimenInputs } from "./parse.ts"
import type { ParseRequest, SpecimenId, SpecimenInput } from "./parse.ts"

export const specimenMeta: Record<
  SpecimenId,
  { readonly tab: string; readonly plate: string; readonly title: string; readonly kicker: string }
> = {
  telescope: {
    tab: "01 Telescope",
    plate: "PLATE 01",
    title: "Structural ambiguity",
    kicker: "Append a prepositional phrase and watch valid parses multiply along the Catalan numbers: 2, 5, 14, 42.",
  },
  timeflies: {
    tab: "02 Time Flies",
    plate: "PLATE 02",
    title: "Lexical & structural ambiguity",
    kicker: "Ambiguous words fork on their part of speech; prepositional phrases fork on where they attach.",
  },
  precedence: {
    tab: "03 Precedence",
    plate: "PLATE 03",
    title: "Operator precedence & dangling else",
    kicker: "An unlayered expression grammar yields 5 trees and 4 values until operator precedence collapses it to 1.",
  },
  redos: {
    tab: "04 ReDoS",
    plate: "PLATE 04",
    title: "Catastrophic backtracking",
    kicker:
      "Nested quantifiers fork exponentially on a mismatch; flatten the pattern to collapse thousands of paths to linear time.",
  },
}

export const telescopeSentence = "I saw the man with the telescope"

export const telescopePhrases: readonly string[] = ["in the park", "with a hat", "on the hill"]

export const telescopeLexicon = [
  "# word: Tag | Tag   (one line per word)",
  "# Pron · Det · Noun · Verb · Prep",
  "# (Penn Treebank tags like NN or VBD work too)",
  "i: Pron",
  "saw: Verb",
  "the: Det",
  "a: Det",
  "man: Noun",
  "telescope: Noun",
  "park: Noun",
  "hat: Noun",
  "hill: Noun",
  "dog: Noun",
  "with: Prep",
  "in: Prep",
  "on: Prep",
  "near: Prep",
].join("\n")

export const timefliesSentence = "time flies like an arrow"

export const timefliesPresets: readonly string[] = [
  "time flies like an arrow",
  "fruit flies like a banana",
  "flying planes can be dangerous",
  "buffalo buffalo buffalo buffalo buffalo buffalo buffalo buffalo",
]

export const timefliesLexicon = [
  "# word: Tag | Tag   (a word with two tags forks)",
  "# Noun · Verb · Prep · Det · Adj · Gerund · Aux",
  "time: Noun | Verb",
  "flies: Verb | Noun",
  "like: Prep | Verb",
  "an: Det",
  "a: Det",
  "arrow: Noun",
  "fruit: Noun",
  "banana: Noun",
  "flying: Adj | Gerund",
  "planes: Noun",
  "can: Aux",
  "be: Verb",
  "dangerous: Adj",
  "buffalo: Adj | Noun | Verb",
].join("\n")

export const GrammarVariantSchema = Schema.Literals(["ambiguous", "fixed", "dangling", "danglingFixed", "custom"])

export type GrammarVariant = typeof GrammarVariantSchema.Type

interface GrammarChoice {
  readonly value: Exclude<GrammarVariant, "custom">
  readonly label: string
  readonly grammar: string
  readonly input: string
}

export const grammarVariants: readonly [GrammarChoice, ...GrammarChoice[]] = [
  {
    value: "ambiguous",
    label: "Ambiguous Expr",
    grammar: ["# No precedence, no associativity", "E -> E + E | E * E | num"].join("\n"),
    input: "1 + 2 * 3 + 4",
  },
  {
    value: "fixed",
    label: "Fixed Precedence",
    grammar: [
      "# Layered: * binds tighter than +,",
      "# and both associate to the left",
      "E -> E + T | T",
      "T -> T * F | F",
      "F -> num | ( E )",
    ].join("\n"),
    input: "1 + 2 * 3 + 4",
  },
  {
    value: "dangling",
    label: "Dangling-Else",
    grammar: ["# Which if owns the else?", "S -> if C then S | if C then S else S | s1 | s2", "C -> a | b"].join("\n"),
    input: "if a then if b then s1 else s2",
  },
  {
    value: "danglingFixed",
    label: "Dangling-Else Fixed",
    grammar: [
      "# Matched/unmatched: else binds to the nearest if",
      "S -> M | U",
      "M -> if C then M else M | s1 | s2",
      "U -> if C then S | if C then M else U",
      "C -> a | b",
    ].join("\n"),
    input: "if a then if b then s1 else s2",
  },
]

export const variantOf = (value: GrammarVariant) => grammarVariants.find((variant) => variant.value === value)

export const RegexPresetSchema = Schema.Literals(["evil", "fixed", "overlap"])

export type RegexPreset = typeof RegexPresetSchema.Type

export const regexPresets: readonly {
  readonly value: RegexPreset
  readonly label: string
  readonly pattern: string
}[] = [
  { value: "evil", label: "Evil", pattern: "(a+)+$" },
  { value: "fixed", label: "Fixed", pattern: "a+$" },
  { value: "overlap", label: "Overlap", pattern: "(a|aa)+$" },
]

export const evilPattern = "(a+)+$"

export const linearPattern = "a+$"

export const subjectLengths: readonly number[] = [4, 6, 8, 10, 12, 14, 16]

export const subjectOf = (n: number): string => `${"a".repeat(n)}!`

export const lengthOf = (subject: string): number | null => {
  const nearMiss = /^a+!$/u.test(subject)

  return nearMiss ? subject.length - 1 : null
}

export const EnglishStateSchema = Schema.Struct({
  sentence: Schema.String,
  lexicon: Schema.String,
})

export type EnglishState = typeof EnglishStateSchema.Type

export const PrecedenceStateSchema = Schema.Struct({
  variant: GrammarVariantSchema,
  grammar: Schema.String,
  input: Schema.String,
})

export type PrecedenceState = typeof PrecedenceStateSchema.Type

export const RedosStateSchema = Schema.Struct({ pattern: Schema.String, input: Schema.String })

export type RedosState = typeof RedosStateSchema.Type

export const SpecimenStatesSchema = Schema.Struct({
  telescope: EnglishStateSchema,
  timeflies: EnglishStateSchema,
  precedence: PrecedenceStateSchema,
  redos: RedosStateSchema,
})

export type SpecimenStates = typeof SpecimenStatesSchema.Type

export const initialStates: SpecimenStates = {
  telescope: { sentence: telescopeSentence, lexicon: telescopeLexicon },
  timeflies: { sentence: timefliesSentence, lexicon: timefliesLexicon },
  precedence: { variant: "ambiguous", grammar: grammarVariants[0].grammar, input: grammarVariants[0].input },
  redos: { pattern: evilPattern, input: subjectOf(12) },
}

export const editableOf = (specimen: SpecimenId, states: SpecimenStates): string => {
  switch (specimen) {
    case "telescope": {
      return states.telescope.lexicon
    }

    case "timeflies": {
      return states.timeflies.lexicon
    }

    case "precedence": {
      return states.precedence.grammar
    }

    case "redos": {
      return states.redos.pattern
    }

    default: {
      return absurd<never>(specimen)
    }
  }
}

export const bundledEditable: Record<SpecimenId, string> = {
  telescope: telescopeLexicon,
  timeflies: timefliesLexicon,
  precedence: grammarVariants[0].grammar,
  redos: evilPattern,
}

export const inputOf = (specimen: SpecimenId, states: SpecimenStates): SpecimenInput => {
  switch (specimen) {
    case "telescope": {
      return specimenInputs.telescope.make(states.telescope)
    }

    case "timeflies": {
      return specimenInputs.timeflies.make(states.timeflies)
    }

    case "precedence": {
      return specimenInputs.precedence.make({ grammar: states.precedence.grammar, input: states.precedence.input })
    }

    case "redos": {
      return specimenInputs.redos.make(states.redos)
    }

    default: {
      return absurd<never>(specimen)
    }
  }
}

export const requestOf = (specimen: SpecimenId, states: SpecimenStates): ParseRequest => ({
  input: inputOf(specimen, states),
  maxBranches: DefaultMaxBranches,
})

export const guideBySpecimen = {
  telescope: {
    watch: "In the first reading you use the telescope. In the second, the man has it.",
    next: "Turn on Compare, then add “in the park” to see five possible attachments.",
  },
  timeflies: {
    watch: "The verb can move from “flies” to “like” or “time”. The colored tags show which words change roles.",
    next: "Select a row in the matrix, then try “fruit flies like a banana”.",
  },
  precedence: {
    watch: "The same expression has five trees but only four values. Two trees evaluate to 11.",
    next: "Select Fixed Precedence, then compare the two dangling-else grammars.",
  },
  redos: {
    watch: "The final ! forces the nested quantifiers to retry earlier splits. Each red bar ends at a failed match.",
    next: "Select a path, then use Fix Evil Regex to compare its growth with a+$.",
  },
} satisfies Record<SpecimenId, { readonly watch: string; readonly next: string }>
