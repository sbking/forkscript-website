/**
 * The types the guest programs are written against. Only types: the guest files import them with `import type`, and
 * nothing here exists inside the ForkScript VM.
 */

/** A JSON value a generator may offer `gen.choose`. */
export type ChoiceValue = number | string

/** What a generator tracks: one character per plate cell, and polylines of cell indices. */
export interface GuestSnapshot {
  readonly cells: string
  readonly paths: ReadonlyArray<ReadonlyArray<number>>
  readonly marks: Readonly<Record<string, number>>
}

/**
 * The generator's handle on the solver. Every `choose` forks the whole program, mid-stack, into one copy-on-write
 * world per option; every `fail` rewinds the world it is in. A generator mutates its arrays freely and never undoes.
 */
export interface Gen {
  readonly seed: number
  /** A seeded number in [0, 1). Its state lives in the world, so a rewind replays the same draws. */
  random(): number
  /** A seeded integer in [0, limit). */
  int(limit: number): number
  /** A seeded shuffle, as a new array. */
  shuffle<T>(items: ReadonlyArray<T>): Array<T>
  /** Names the board the solver snapshots at every choice and failure. */
  track(cells: Array<string>, paths?: Array<Array<number>>): void
  /** Names a cell for the renderer, such as `entry` or `inlet`. */
  mark(name: string, cell: number): void
  /** Forks: returns each option in its own world, in order, until one world solves. Offer every real option. */
  choose<T extends ChoiceValue>(label: string, options: ReadonlyArray<T>, cell: number): T
  /**
   * Forks like `choose`, over a heuristic sample of the real options. A search that exhausts a sample found no
   * solution in it, and proves nothing: the solver reports it as incomplete.
   */
  sample<T extends ChoiceValue>(label: string, options: ReadonlyArray<T>, cell: number): T
  /** Rewinds this world: records the conflict at `cell` and aborts its continuation. */
  fail(reason: string, cell: number): never
  /**
   * Rewinds this world on a contradiction no choice can avoid, such as a sealed hall: the generator vouches that
   * every world fails, so an exhausted search is a proof even where it sampled.
   */
  unsat(reason: string, cell: number): never
}

/** What a generator reads: its sheet, the seed and the hard constraints the inspector toggles. */
export interface GenConfig {
  readonly sheet: string
  readonly seed: number
  readonly constraints: Readonly<Record<string, boolean>>
  readonly pinnedWalls?: ReadonlyArray<number>
}

/** What a generator may return: a caption for the solved plate, or nothing. */
export type GenSummary = string | { readonly caption?: string } | null | undefined | void

/** What the host binds as `request`. */
export interface SolveRequestBinding {
  readonly seed: number
  readonly maxNodes: number
  readonly config: GenConfig
}

/** One recorded step of the search. `s` indexes the snapshot table. */
export type GuestEvent =
  | {
      readonly k: "decide"
      readonly l: string
      readonly v: ChoiceValue
      readonly c: number
      readonly d: number
      readonly i: number
      readonly n: number
      readonly s: number
    }
  | {
      readonly k: "rewind"
      readonly l: string
      readonly v: ChoiceValue
      readonly c: number
      readonly d: number
      readonly u: number
      readonly s: number
    }
  | { readonly k: "fail"; readonly proof: boolean; readonly r: string; readonly c: number; readonly d: number; readonly s: number }
  | { readonly k: "solved"; readonly s: number }
  | { readonly k: "exhausted"; readonly s: number }
  | { readonly k: "budget"; readonly s: number }

/** What `solve` returns to the host. */
export interface GuestSolveResult {
  readonly status: "solved" | "unsatisfiable" | "budget_exhausted"
  /** The search is a proof: every choice offered all its options, or the generator vouched for a contradiction. */
  readonly complete: boolean
  /** Some `gen.sample` narrowed a choice to a heuristic subset: an exhausted search proves only through `gen.unsat`. */
  readonly sampled: boolean
  readonly nodes: number
  readonly forks: number
  readonly backtracks: number
  readonly undone: number
  readonly maxDepth: number
  readonly heat: Readonly<Record<string, number>>
  readonly events: ReadonlyArray<GuestEvent>
  readonly snaps: ReadonlyArray<GuestSnapshot>
  readonly final: number
  readonly caption: string | null
}

/** A generator entry, as `solve` calls it. */
export type Generate = (gen: Gen, config: GenConfig) => GenSummary
