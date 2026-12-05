import type { Mark, Prob, WordleInput } from "#forkprob"

export function model(prob: Prob, input: WordleInput) {
  // Draw a hidden answer word, weighted by how common it is in English.
  const answer = prob.categorical(input.weights, input.words, "answer")

  // Each clue row eliminates every candidate whose feedback does not match.
  for (const clue of input.clues) {
    const matches = feedback(clue.guess, answer).every((mark, slot) => mark === clue.marks[slot])
    prob.observe(matches, clue.guess)
  }

  return answer
}

const WORD_LENGTH = 5
const ABSENT_MARK: Mark = "absent"
const PRESENT_MARK: Mark = "present"
const EXACT_MARK: Mark = "exact"

// Wordle feedback: mark exact positions first, then mark remaining letters as
// "present" while unmatched copies of that letter remain in the answer.
function feedback(guess: string, answer: string) {
  const marks: Array<Mark> = Array.from({ length: WORD_LENGTH }, () => ABSENT_MARK)
  const unmatched = new Map<string, number>()

  for (let slot = 0; slot < WORD_LENGTH; slot++) {
    const answerLetter = answer.charAt(slot)
    if (guess.charAt(slot) === answerLetter) {
      marks[slot] = EXACT_MARK
    } else {
      const count = unmatched.get(answerLetter) ?? 0
      unmatched.set(answerLetter, count + 1)
    }
  }

  for (let slot = 0; slot < WORD_LENGTH; slot++) {
    const guessLetter = guess.charAt(slot)
    const remaining = unmatched.get(guessLetter) ?? 0
    if (marks[slot] !== EXACT_MARK && remaining > 0) {
      marks[slot] = PRESENT_MARK
      unmatched.set(guessLetter, remaining - 1)
    }
  }

  return marks
}
