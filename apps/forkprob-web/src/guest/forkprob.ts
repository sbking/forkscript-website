/**
 * The types a forkprob model is written against, imported as `#forkprob`. Types only: a model's `import type` line
 * is dropped when it is compiled for the ForkScript VM, where `p` is the engine's `Prob` effect.
 */

/**
 * The probabilistic effect. Each call performs an algebraic effect operation; whichever handler the engine installs
 * (exact enumeration, importance sampling or SMC) decides what it returns, by resuming the model's continuation.
 */
export interface Prob {
  /** `true` with probability `p`. */
  flip(p: number, label?: string): boolean
  /** One of `values`, with probability proportional to its weight. */
  categorical<T>(weights: ReadonlyArray<number>, values: ReadonlyArray<T>, label?: string): T
  /** An integer from `lo` to `hi` inclusive, uniformly. */
  uniformInt(lo: number, hi: number, label?: string): number
  /** Hard evidence: a world where `condition` is false is pruned with `k.abort()`. */
  observe(condition: boolean, label?: string): void
  /** Soft evidence: multiplies the world's weight by `exp(logWeight)`. */
  factor(logWeight: number, label?: string): void
}

export type Mark = "absent" | "present" | "exact"

export type WordleInput = {
  /** The lexicon, upper case, with relative answer frequencies. */
  readonly words: ReadonlyArray<string>
  readonly weights: ReadonlyArray<number>
  readonly clues: ReadonlyArray<{ readonly guess: string; readonly marks: ReadonlyArray<Mark> }>
}

export type SonarPing = {
  readonly x: number
  readonly y: number
  /** The noisy distance reading. */
  readonly d: number
  /** The step the ping was taken at. */
  readonly t: number
}

export type SonarInput = {
  readonly size: number
  readonly sigma: number
  /** How many times the submarine has moved. */
  readonly steps: number
  readonly pings: ReadonlyArray<SonarPing>
}

export type MedicalInput = {
  readonly kind: "medical"
  readonly prevalence: number
  readonly sensitivity: number
  readonly falsePositive: number
  readonly positives: number
}

export type MontyInput = {
  readonly kind: "monty"
  readonly doors: number
  readonly pick: number
  readonly opened: number
  /** How strongly the host prefers the lowest-numbered goat door when he has a choice: 0.5 is a fair coin. */
  readonly hostBias: number
}

export type BayesInput = MedicalInput | MontyInput

export type Match = {
  readonly winner: number
  readonly loser: number
  readonly decisive: boolean
}

export type TrueSkillInput = {
  readonly players: ReadonlyArray<string>
  readonly tiers: number
  readonly matches: ReadonlyArray<Match>
}
