export interface CheckAPI {
  /**
   * Spawn a concurrent actor fiber. Each actor runs with its own live call
   * stack and local variables; ForkScript explores every interleaving at
   * `m.yield()` and `m.waitUntil(...)` points.
   */
  spawn(actor: string, body: () => void): void

  /**
   * Run all currently spawned actors across every interleaving until they
   * complete (called automatically when the model returns if omitted).
   */
  join(): void

  /**
   * Yield control from the current actor so other actors can interleave here.
   * Optionally records a timeline step on the current actor's swimlane first.
   */
  yield(event?: string, detail?: unknown): void

  /**
   * Suspend the current actor until `condition()` returns true.
   */
  waitUntil(condition: () => boolean): void

  /**
   * Record a labeled event in the execution timeline (and snapshot watched
   * state). Pass `(event)` to log on the current actor, or `(actor, event, detail?)`
   * to log on a specific swimlane such as `'storage'` or `'cache'`.
   */
  step(event: string): void
  step(actor: string, event: string, detail?: unknown): void

  /**
   * Nondeterministically pick one value from `options`. ForkScript explores
   * every option with isolated Copy-on-Write mutable state.
   */
  choose<T>(label: string, options: readonly T[]): T

  /**
   * Nondeterministic boolean (`false` then `true`) for fault injection:
   * crashes, packet drops, lease expiries, retries, timeouts.
   */
  maybe(label: string): boolean

  /**
   * Explore every legal Promise microtask interleaving of an `async` function
   * via ForkScript's delimited Promise scheduler.
   */
  exploreAsync<T>(
    fn: () => Promise<T>,
    check: (value: T, schedule: number[]) => string | null,
    options?: { maxBranches?: number },
  ): void

  /**
   * Assert a safety invariant at any point in any actor. Fails immediately
   * with the shortest interleaving and fault trace that violated it.
   */
  assert(condition: boolean, message: string): void

  /**
   * Discard the current branch without recording a failure.
   */
  assume(condition: boolean): void

  /**
   * Register a reader for shared state so every step and assertion failure
   * automatically captures a snapshot and computes field-by-field diffs.
   */
  watch(readState: () => unknown): void
}

export type Strategy = 'bfs' | 'dfs'

export interface Options {
  vm?: 'ts' | 'rust'
  strategy: Strategy
  maxBranches: number
  maxDepth: number
  maxCounterexamples: number
  findAll: boolean
  replayDecisions?: number[]
  recordTree?: boolean
  maxTreeNodes?: number
}

export interface SnapshotDiff {
  canonical: string
  diffs: string[]
}

export type TraceEvent =
  | {
      kind: 'step'
      actor: string
      event: string
      detail?: string
      snapshot?: SnapshotDiff
    }
  | {
      kind: 'choice'
      label: string
      index: number
      value: string
      optionsCount: number
    }
  | {
      kind: 'schedule'
      actor: string
      index: number
      readyActors: string[]
    }
  | {
      kind: 'async'
      schedule: number[]
      value: string
    }
  | {
      kind: 'assert'
      message: string
      snapshot?: SnapshotDiff
    }

export interface Counterexample {
  message: string
  depth: number
  decisions: number[]
  actors: string[]
  trace: TraceEvent[]
}

export interface TreeNode {
  id: number
  parentId: number | null
  kind: 'root' | 'choice' | 'schedule' | 'pass' | 'fail' | 'pruned' | 'truncated'
  edgeLabel: string
  label: string
  depth: number
  decisions: number[]
  message?: string
  trace?: TraceEvent[]
}

export interface Metrics {
  branches: number
  completed: number
  assumptionsPruned: number
  scheduleForks: number
  choiceForks: number
  maxDepthReached: number
  elapsedMs: number
}

export interface Result {
  status: 'PASS' | 'COUNTEREXAMPLE' | 'TRUNCATED' | 'ERROR'
  truncated: boolean
  reasons: string[]
  actors: string[]
  metrics: Metrics
  counterexamples: Counterexample[]
  tree?: TreeNode[]
  error?: string
}
