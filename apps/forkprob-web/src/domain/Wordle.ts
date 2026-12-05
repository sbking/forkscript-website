import { Schema } from "effect"

/**
 * The Wordle demo's data and the pure functions the page uses around the VM's posterior: the curated lexicon, the
 * feedback rule (the same one the model runs), and the expected information gain of each next guess.
 */
import type { Mark, WordleInput } from "#forkprob"

import type { PosteriorEntry } from "./Engine.ts"

export const MarkSchema = Schema.Literals(["absent", "present", "exact"])

export const Clue = Schema.Struct({
  guess: Schema.String,
  marks: Schema.Array(MarkSchema),
})
export type Clue = typeof Clue.Type

/**
 * Real five-letter English words with relative answer frequencies. After the opening clues exactly seven survive:
 * MOIST, JOIST, POSIT, FOIST, JOUST, TOMBS and TOPSY.
 */
export const lexicon: ReadonlyArray<readonly [string, number]> = [
  ["MOIST", 9],
  ["POSIT", 5],
  ["JOIST", 4],
  ["FOIST", 3],
  ["JOUST", 3],
  ["TOMBS", 3],
  ["TOPSY", 2],
  ["CRANE", 6],
  ["SLOTH", 4],
  ["GHOST", 8],
  ["FROST", 7],
  ["HOIST", 5],
  ["STOMP", 4],
  ["BOOST", 6],
  ["ROAST", 5],
  ["TOAST", 6],
  ["COAST", 6],
  ["BEAST", 5],
  ["FEAST", 5],
  ["LEAST", 6],
  ["TRUST", 8],
  ["WORST", 6],
  ["FIRST", 9],
  ["BURST", 5],
  ["MIDST", 4],
  ["TWIST", 6],
  ["EXIST", 5],
  ["WAIST", 4],
  ["HEIST", 4],
  ["POINT", 8],
  ["JOINT", 6],
  ["PLANT", 6],
  ["SHINE", 6],
  ["BRAIN", 7],
  ["TRAIN", 7],
  ["STONE", 7],
  ["STORE", 7],
  ["STORY", 8],
  ["SWORD", 5],
  ["WORDS", 5],
  ["MOUSE", 6],
  ["HOUSE", 8],
  ["DOUBT", 6],
  ["SCOUT", 5],
  ["SHOUT", 6],
  ["SPOUT", 4],
  ["STOUT", 4],
  ["TROUT", 4],
  ["ABOUT", 9],
  ["ROUTE", 6],
  ["SOUTH", 7],
  ["MONTH", 7],
  ["TOOTH", 5],
  ["BOOTH", 4],
  ["PHOTO", 6],
  ["MOTTO", 4],
  ["DITTO", 3],
  ["OMITS", 3],
  ["VOMIT", 3],
  ["LIMIT", 6],
  ["MIGHT", 7],
  ["NIGHT", 8],
  ["LIGHT", 8],
  ["SIGHT", 6],
  ["TIGHT", 5],
  ["QUILT", 4],
  ["BUILT", 6],
  ["GUEST", 6],
  ["QUEST", 5],
  ["WRIST", 5],
  ["MUSTY", 3],
  ["DUSTY", 4],
  ["GUSTO", 3],
  ["PESTO", 3],
  ["BOGUS", 4],
  ["FOCUS", 6],
  ["BONUS", 5],
  ["BOSOM", 3],
  ["MOTIF", 4],
  ["TOPIC", 6],
  ["OPTIC", 4],
  ["PIVOT", 5],
  ["IDIOT", 4],
  ["POUTS", 3],
  ["DOTTY", 2],
  ["TIPSY", 3],
]

export const words: ReadonlyArray<string> = lexicon.map(([word]) => word)
export const isWord = (word: string): boolean => words.includes(word)

/** The seven words that survive the opening clues, with the default answer first for quick selection. */
export const openingSurvivorWords: ReadonlyArray<string> = words.slice(0, 7)

/** The remaining dictionary words in alphabetical order for the secret-word picker. */
export const otherDictionaryWords: ReadonlyArray<string> = [...words.slice(7)].sort((a, b) =>
  a < b ? -1 : a > b ? 1 : 0
)

/** The hidden answer the page scores new guesses against by default. */
export const hiddenAnswer = "MOIST"

/** Neutral gray marks for a newly added row in manual-colors mode. */
export const blankMarks: ReadonlyArray<Mark> = ["absent", "absent", "absent", "absent", "absent"]

/**
 * Picks a deterministic pseudo-random dictionary word different from `current` for the `Random` secret-word button,
 * keeping component updates pure and replayable.
 */
export const nextRandomSecret = (current: string | null, draw: number): string => {
  const pool = current === null ? words : words.filter((word) => word !== current)
  let h = ((draw + 1) * 0x9e3779b1) >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0
  const index = ((h ^ (h >>> 16)) >>> 0) % pool.length
  return pool[index] ?? words[0]!
}

/** The feedback Wordle shows for `guess` when the answer is `answer` (duplicate letters as Wordle counts them). */
export const feedback = (guess: string, answer: string): Array<Mark> => {
  const marks: Array<Mark> = ["absent", "absent", "absent", "absent", "absent"]
  const unmatched = new Map<string, number>()
  for (let i = 0; i < 5; i++) {
    if (guess[i] === answer[i]) marks[i] = "exact"
    else unmatched.set(answer[i] ?? "", (unmatched.get(answer[i] ?? "") ?? 0) + 1)
  }
  for (let i = 0; i < 5; i++) {
    const left = unmatched.get(guess[i] ?? "") ?? 0
    if (marks[i] !== "exact" && left > 0) {
      marks[i] = "present"
      unmatched.set(guess[i] ?? "", left - 1)
    }
  }
  return marks
}

/** The clue a guess gets against `answer` (or all-absent tiles when `answer` is `null` in manual-colors mode). */
export const clueFor = (guess: string, answer: string | null = hiddenAnswer): Clue => ({
  guess,
  marks: answer === null ? [...blankMarks] : feedback(guess, answer),
})

/** Re-scores every existing clue row on the board against a newly chosen secret word. */
export const rescoreClues = (clues: ReadonlyArray<Clue>, answer: string): Array<Clue> =>
  clues.map((clue) => ({ guess: clue.guess, marks: feedback(clue.guess, answer) }))

/** Whether a clue row is an exact five-green match. */
export const isExactClue = (clue: Clue): boolean =>
  clue.marks.length === 5 && clue.marks.every((mark) => mark === "exact")

/** The two clues the demo opens with. */
export const openingClues: ReadonlyArray<Clue> = [clueFor("CRANE"), clueFor("SLOTH")]

/** At most this many clue rows, as in the game. */
export const MAX_CLUES = 6

/** Absent, then present, then exact, then absent again: what a tile click does. */
export const nextMark = (mark: Mark): Mark => (mark === "absent" ? "present" : mark === "present" ? "exact" : "absent")

/** A typed guess as a clue word: five letters A to Z, upper case, or `null`. */
export const normalizeGuess = (text: string): string | null => {
  const word = text.trim().toUpperCase()
  return /^[A-Z]{5}$/.test(word) ? word : null
}

/** The VM model's input for a set of clues. */
export const wordleInput = (clues: ReadonlyArray<Clue>): WordleInput => ({
  words,
  weights: lexicon.map(([, weight]) => weight),
  clues: clues.map((clue) => ({ guess: clue.guess, marks: clue.marks })),
})

/** One recommended next guess and the information it is expected to give. */
export interface Recommendation {
  readonly word: string
  /** Expected entropy reduction in bits: the entropy of the feedback pattern under the posterior. */
  readonly gain: number
  /** Whether the guess could itself be the answer. */
  readonly candidate: boolean
}

/** The answers a posterior holds: each string outcome and its probability. */
const answersOf = (posterior: ReadonlyArray<PosteriorEntry>): Array<{ readonly word: string; readonly prob: number }> =>
  posterior.flatMap((entry) => (typeof entry.value === "string" ? [{ word: entry.value, prob: entry.prob }] : []))

/**
 * The expected information gain `E[ΔH]` of guessing `guess` under the posterior, in bits. The feedback is a function
 * of the answer, so the expected drop in entropy is the entropy of the feedback pattern.
 */
export const infoGain = (guess: string, posterior: ReadonlyArray<PosteriorEntry>): number => {
  const patterns = new Map<string, number>()
  for (const answer of answersOf(posterior)) {
    const pattern = feedback(guess, answer.word).join(",")
    patterns.set(pattern, (patterns.get(pattern) ?? 0) + answer.prob)
  }
  let gain = 0
  for (const prob of patterns.values()) if (prob > 0) gain -= prob * Math.log2(prob)
  return Math.max(0, gain)
}

/**
 * Ranks every lexicon word, and every five-letter answer the posterior holds that the lexicon lacks (an edited model's
 * `ZEBRA`), as a next guess by its expected information gain under the VM's posterior. Ties prefer words that could
 * still be the answer.
 */
export const recommend = (posterior: ReadonlyArray<PosteriorEntry>, limit = 6): Array<Recommendation> => {
  const answers = answersOf(posterior)
  if (answers.length === 0) return []
  const possible = new Set(answers.map((answer) => answer.word))
  const pool = [
    ...new Set([...words, ...answers.map((answer) => answer.word).filter((word) => /^[A-Z]{5}$/.test(word))]),
  ]
  const ranked = pool.map((word): Recommendation => ({
    word,
    gain: infoGain(word, posterior),
    candidate: possible.has(word),
  }))
  ranked.sort(
    (a, b) =>
      b.gain - a.gain || Number(b.candidate) - Number(a.candidate) || (a.word < b.word ? -1 : a.word > b.word ? 1 : 0)
  )
  return ranked.slice(0, limit)
}
