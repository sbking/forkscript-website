/**
 * The four specimens: what the user controls on each plate (a Schema, so it hydrates and restores), how each opens,
 * and the input the guest engine parses. Grammars, lexicons and patterns are plain text the user can edit.
 */
import { Schema } from "effect"

import { DefaultMaxBranches, type ParseRequest, type SpecimenId, type SpecimenInput } from "./Parse.ts"

export const specimenMeta: Record<
  SpecimenId,
  { readonly tab: string; readonly plate: string; readonly title: string; readonly kicker: string }
> = {
  telescope: {
    tab: "01 Telescope",
    plate: "PLATE 01",
    title: "Structural ambiguity",
    kicker: "Append a prepositional phrase and watch the parses multiply: 2, 5, 14, 42.",
  },
  timeflies: {
    tab: "02 Time Flies",
    plate: "PLATE 02",
    title: "Lexical and structural ambiguity",
    kicker: "Ambiguous words fork on their tags; prepositional phrases fork where they attach.",
  },
  precedence: {
    tab: "03 Precedence",
    plate: "PLATE 03",
    title: "Operator precedence and the dangling else",
    kicker: "An ambiguous expression grammar yields 5 trees and 4 answers until you layer precedence.",
  },
  redos: {
    tab: "04 ReDoS",
    plate: "PLATE 04",
    title: "Catastrophic backtracking",
    kicker: "Nested quantifiers fork exponentially on a mismatch; flatten the regex for linear backtracking.",
  },
}

// ---------------------------------------------------------------------------------------------------------------
// 01 Telescope
// ---------------------------------------------------------------------------------------------------------------

export const telescopeSentence = "I saw the man with the telescope"

/** The phrases the plate appends, one click each. */
export const telescopePhrases: ReadonlyArray<string> = ["in the park", "with a hat", "on the hill"]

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

// ---------------------------------------------------------------------------------------------------------------
// 02 Time Flies
// ---------------------------------------------------------------------------------------------------------------

export const timefliesSentence = "time flies like an arrow"

export const timefliesPresets: ReadonlyArray<string> = [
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

// ---------------------------------------------------------------------------------------------------------------
// 03 Precedence
// ---------------------------------------------------------------------------------------------------------------

export const GrammarVariant = Schema.Literals(["ambiguous", "fixed", "dangling", "danglingFixed", "custom"])
export type GrammarVariant = typeof GrammarVariant.Type

/** The bundled grammars, each with the input it opens on. */
export const grammarVariants: ReadonlyArray<{
  readonly value: Exclude<GrammarVariant, "custom">
  readonly label: string
  readonly grammar: string
  readonly input: string
}> = [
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

// ---------------------------------------------------------------------------------------------------------------
// 04 ReDoS
// ---------------------------------------------------------------------------------------------------------------

export const RegexPreset = Schema.Literals(["evil", "fixed", "overlap"])
export type RegexPreset = typeof RegexPreset.Type

export const regexPresets: ReadonlyArray<{
  readonly value: RegexPreset
  readonly label: string
  readonly pattern: string
}> = [
  { value: "evil", label: "Evil", pattern: "(a+)+$" },
  { value: "fixed", label: "Fixed", pattern: "a+$" },
  { value: "overlap", label: "Overlap", pattern: "(a|aa)+$" },
]

export const evilPattern = "(a+)+$"
export const linearPattern = "a+$"

/** The subject lengths the selector offers. */
export const subjectLengths: ReadonlyArray<number> = [4, 6, 8, 10, 12, 14, 16]

/** The near-miss subject of length `n`: `n` a's and a `!` the `$` can't pass. */
export const subjectOf = (n: number): string => `${"a".repeat(n)}!`

/** The length a subject was picked with, when it is a near-miss subject. */
export const lengthOf = (subject: string): number | null => {
  const match = /^(a+)!$/.exec(subject)
  return match === null ? null : match[1]!.length
}

// ---------------------------------------------------------------------------------------------------------------
// The specimens' state
// ---------------------------------------------------------------------------------------------------------------

export const EnglishState = Schema.Struct({
  /** The sentence the plate parses. */
  sentence: Schema.String,
  /** The lexicon it parses under: the bundled one, or the user's last run edit. */
  lexicon: Schema.String,
})
export type EnglishState = typeof EnglishState.Type

export const PrecedenceState = Schema.Struct({
  variant: GrammarVariant,
  grammar: Schema.String,
  input: Schema.String,
})
export type PrecedenceState = typeof PrecedenceState.Type

export const RedosState = Schema.Struct({ pattern: Schema.String, input: Schema.String })
export type RedosState = typeof RedosState.Type

export const SpecimenStates = Schema.Struct({
  telescope: EnglishState,
  timeflies: EnglishState,
  precedence: PrecedenceState,
  redos: RedosState,
})
export type SpecimenStates = typeof SpecimenStates.Type

export const initialStates: SpecimenStates = {
  telescope: { sentence: telescopeSentence, lexicon: telescopeLexicon },
  timeflies: { sentence: timefliesSentence, lexicon: timefliesLexicon },
  precedence: { variant: "ambiguous", grammar: grammarVariants[0]!.grammar, input: grammarVariants[0]!.input },
  redos: { pattern: evilPattern, input: subjectOf(12) },
}

/** The text each specimen's Live editor holds: its lexicon, grammar or pattern. */
export const editableOf = (specimen: SpecimenId, states: SpecimenStates): string => {
  switch (specimen) {
    case "telescope":
      return states.telescope.lexicon
    case "timeflies":
      return states.timeflies.lexicon
    case "precedence":
      return states.precedence.grammar
    case "redos":
      return states.redos.pattern
  }
}

/** What the editor resets to. */
export const bundledEditable: Record<SpecimenId, string> = {
  telescope: telescopeLexicon,
  timeflies: timefliesLexicon,
  precedence: grammarVariants[0]!.grammar,
  redos: evilPattern,
}

export const inputOf = (specimen: SpecimenId, states: SpecimenStates): SpecimenInput => {
  switch (specimen) {
    case "telescope":
      return { _tag: "telescope", ...states.telescope }
    case "timeflies":
      return { _tag: "timeflies", ...states.timeflies }
    case "precedence":
      return { _tag: "precedence", grammar: states.precedence.grammar, input: states.precedence.input }
    case "redos":
      return { _tag: "redos", ...states.redos }
  }
}

export const requestOf = (specimen: SpecimenId, states: SpecimenStates): ParseRequest => ({
  input: inputOf(specimen, states),
  maxBranches: DefaultMaxBranches,
})
