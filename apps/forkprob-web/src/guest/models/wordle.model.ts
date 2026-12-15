import type {
  Mark, Prob, WordleInput
} from "#forkprob"

export function model(
  prob: Prob, input: WordleInput
) {
  // Common words are more likely answers.
  const { weights, words } = input
  const answer = prob.categorical(
    weights, words, "answer"
  )

  // Keep only answers that match every tile.
  for (const clue of input.clues) {
    const marks = feedback(clue.guess, answer)
    const matches = marks.every(
      (mark, slot) => mark === clue.marks[slot]
    )
    prob.observe(matches, clue.guess)
  }

  return answer
}

const WORD_LENGTH = 5
const ABSENT_MARK: Mark = "absent"
const PRESENT_MARK: Mark = "present"
const EXACT_MARK: Mark = "exact"

// Match exact positions first. Each other letter
// can use only one remaining copy in the answer.
function feedback(guess: string, answer: string) {
  const marks: Array<Mark> = Array.from(
    { length: WORD_LENGTH }, () => ABSENT_MARK
  )
  const unmatched = new Map<string, number>()

  for (let slot = 0; slot < WORD_LENGTH; slot++) {
    const letter = answer.charAt(slot)
    if (guess.charAt(slot) === letter) {
      marks[slot] = EXACT_MARK
    } else {
      const count = unmatched.get(letter) ?? 0
      unmatched.set(letter, count + 1)
    }
  }

  for (let slot = 0; slot < WORD_LENGTH; slot++) {
    if (marks[slot] === EXACT_MARK) continue
    const letter = guess.charAt(slot)
    const remaining = unmatched.get(letter) ?? 0
    if (remaining > 0) {
      marks[slot] = PRESENT_MARK
      unmatched.set(letter, remaining - 1)
    }
  }

  return marks
}
