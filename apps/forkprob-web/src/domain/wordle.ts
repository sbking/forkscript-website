import { Array as Arr, Predicate, Schema } from "effect"

import type { Mark, WordleInput } from "#forkprob"

import type { PosteriorEntry } from "./engine.ts"
import { seededDraw } from "./seeded-draw.ts"

export const MarkSchema = Schema.Literals(["absent", "present", "exact"])

export const ClueSchema = Schema.Struct({
  guess: Schema.String,
  marks: Schema.Array(MarkSchema),
})

export type Clue = typeof ClueSchema.Type

export const lexicon: readonly (readonly [string, number])[] = [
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

export const words: readonly string[] = lexicon.map(([word]) => word)

export const isWord = (word: string): boolean => words.includes(word)

export const openingSurvivorWords: readonly string[] = words.slice(0, 7)

export const otherDictionaryWords: readonly string[] = words.slice(7).toSorted()

export const hiddenAnswer = "MOIST"

export const blankMarks: readonly Mark[] = ["absent", "absent", "absent", "absent", "absent"]

export const nextRandomSecret = (current: string | null, draw: number): string => {
  const pool = current === null ? words : words.filter((word) => word !== current)
  const index = seededDraw(draw + 1) % pool.length

  return pool[index] ?? Arr.getUnsafe(words, 0)
}

export const feedback = (guess: string, answer: string): Mark[] => {
  const marks: Mark[] = ["absent", "absent", "absent", "absent", "absent"]
  const unmatched = new Map<string, number>()

  for (let i = 0; i < 5; i += 1) {
    if (guess[i] === answer[i]) {
      marks[i] = "exact"
    } else {
      unmatched.set(answer[i] ?? "", (unmatched.get(answer[i] ?? "") ?? 0) + 1)
    }
  }

  for (let i = 0; i < 5; i += 1) {
    const left = unmatched.get(guess[i] ?? "") ?? 0

    if (marks[i] !== "exact" && left > 0) {
      marks[i] = "present"
      unmatched.set(guess[i] ?? "", left - 1)
    }
  }

  return marks
}

export const clueFor = (guess: string, answer: string | null = hiddenAnswer): Clue => ({
  guess,
  marks: answer === null ? [...blankMarks] : feedback(guess, answer),
})

export const rescoreClues = (clues: readonly Clue[], answer: string): Clue[] =>
  clues.map((clue) => ({ guess: clue.guess, marks: feedback(clue.guess, answer) }))

export const isExactClue = (clue: Clue): boolean =>
  clue.marks.length === 5 && clue.marks.every((mark) => mark === "exact")

export const solvedIn = (
  clues: readonly Clue[],
  secret: string | null,
  posterior: readonly PosteriorEntry[] | null
) => {
  const index = clues.findIndex(
    (clue) =>
      isExactClue(clue) &&
      (secret === null
        ? posterior === null || posterior.some((entry) => entry.value === clue.guess)
        : clue.guess === secret)
  )

  return index === -1 ? null : index + 1
}

export const openingClues: readonly Clue[] = [clueFor("CRANE"), clueFor("SLOTH")]

export const MAX_CLUES = 6

const marksCycle = { absent: "present", present: "exact", exact: "absent" } as const

export const nextMark = (mark: Mark): Mark => marksCycle[mark]

export const normalizeGuess = (text: string): string | null => {
  const word = text.trim().toUpperCase()

  return /^[A-Z]{5}$/u.test(word) ? word : null
}

export const wordleInput = (clues: readonly Clue[]): WordleInput => ({
  words,
  weights: lexicon.map(([, weight]) => weight),
  clues: clues.map((clue) => ({ guess: clue.guess, marks: clue.marks })),
})

export interface Recommendation {
  readonly word: string
  readonly gain: number
  readonly candidate: boolean
}

const answersOf = (posterior: readonly PosteriorEntry[]): { readonly word: string; readonly prob: number }[] =>
  posterior.flatMap((entry) => (Predicate.isString(entry.value) ? [{ word: entry.value, prob: entry.prob }] : []))

export const infoGain = (guess: string, posterior: readonly PosteriorEntry[]): number => {
  const patterns = new Map<string, number>()

  for (const answer of answersOf(posterior)) {
    const pattern = feedback(guess, answer.word).join(",")
    patterns.set(pattern, (patterns.get(pattern) ?? 0) + answer.prob)
  }

  let gain = 0

  for (const prob of patterns.values()) {
    if (prob > 0) {
      gain -= prob * Math.log2(prob)
    }
  }

  return Math.max(0, gain)
}

export const recommend = (posterior: readonly PosteriorEntry[], limit = 6): Recommendation[] => {
  const answers = answersOf(posterior)

  if (answers.length === 0) {
    return []
  }

  const possible = new Set(answers.map((answer) => answer.word))

  const pool = [
    ...new Set([...words, ...answers.map((answer) => answer.word).filter((word) => /^[A-Z]{5}$/u.test(word))]),
  ]

  const ranked = pool.map((word): Recommendation => ({
    word,
    gain: infoGain(word, posterior),
    candidate: possible.has(word),
  }))

  return ranked
    .toSorted(
      (a, b) => b.gain - a.gain || Number(b.candidate) - Number(a.candidate) || a.word.localeCompare(b.word, "en")
    )
    .slice(0, limit)
}
