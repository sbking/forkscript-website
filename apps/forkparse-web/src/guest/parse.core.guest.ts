/**
 * ForkParse core guest runtime: the `Parse` algebraic effect, multiverse handler, shared limits, diagnostics, and
 * syntax tree builders.
 *
 * Every parser runs as plain imperative code with a mutable cursor (`pos++`), loops, and local arrays. Where a
 * grammar is ambiguous it calls `Parse.choose(count, ...)`, and where a path is impossible it calls `Parse.fail(...)`:
 *
 * - `Parse.choose` resumes the delimited continuation `k` once per alternative in its own copy-on-write heap.
 * - `Parse.fail` calls `k.abort(reason)` so the dead branch unwinds and runs its `finally` block without triggering
 *   `catch`.
 * - `Fx.shared` cells track cross-branch telemetry and enforce the branch cap cleanly.
 */
import type { FxGlobal, SharedCell } from "@forkscript-website/forkscript-runtime"
import type { Frame, FrameKind, FrameOp, RegexPath, Telemetry, TreeNode } from "../domain/Parse.ts"

declare const Fx: FxGlobal

/** What kind of fork a `Parse.choose()` represents: a regex quantifier, or a choice among alternatives. */
export type ForkOp = "quantifier" | "alternation"

/** Optional trace metadata a regex fork attaches for the backtracking flame-strip. */
export interface ForkMeta {
  readonly op: ForkOp
  readonly partition: string
}

/** A completed branch's endpoint and trace partition, logged when a parse succeeds. */
export interface Leaf {
  readonly end: number
  readonly partition: string
}

/** Run telemetry and sampled backtracking trace produced by `explore`. */
export interface ExplorationLog {
  frames: Array<Frame>
  frameTotal: number
  /** Quantifier forks resumed across the run. */
  quantifierForks: number
  /**
   * One representative path per bucket of `stride` consecutive paths so the flame-strip spans the whole run:
   * `paths[index]` stands for paths `index * stride` through `(index + 1) * stride - 1`, keeping the deepest rewind.
   */
  paths: Array<RegexPath>
  pathTotal: number
  stride: number
  /** Shallowest fork resumed since the previous path ended. */
  divergedAt: number
  reach: number
}

export interface Exploration<T> {
  readonly results: ReadonlyArray<T>
  readonly telemetry: Telemetry
  readonly log: ExplorationLog
}

export type ExploreMode = "all" | "first"

/** A diagnostic about user-edited text, caught at `runParse`'s boundary. */
export interface Diagnostic {
  readonly diagnostic: true
  readonly message: string
  readonly line: number | null
}

// `Fx.define` is type-only (no runtime arity): each handler clause's formal parameters determine where `k` lands.
const Parse = Fx.define<{
  // Resumes once per option, with its index.
  choose(count: number, label: string, pos: number, meta?: ForkMeta): number
  // Unwinds only this branch; others go on.
  fail(reason: string, pos: number, detail?: string): never
}>("Parse")

const MaxBranchesCap = 8192
const ReadingLimit = 64
const FrameLimit = 320
const PathLimit = 56
/**
 * Maximum nonterminals one BNF derivation or phrases one English parse may nest before reporting `depthCapped`.
 * The VM serializes values up to 32 levels deep and each tree level adds 2, so capping here prevents serialization
 * overflow.
 */
const DepthLimit = 12
/** Maximum tree depth that can cross the VM boundary cleanly (report root is 4 deep, +2 per tree level). */
const TreeLevels = 14

function diagnose(message: string, line: number | null): never {
  const error: Diagnostic = { diagnostic: true, message, line }
  throw error
}

function isDiagnostic(value: unknown): value is Diagnostic {
  return (
    typeof value === "object" &&
    value !== null &&
    "diagnostic" in value &&
    value.diagnostic === true
  )
}

/**
 * Runs `body` under the `Parse` handler: each `Parse.choose` resumes `k` once per alternative, and each
 * `Parse.fail` aborts `k`. `leafOf` reports where a finished branch ended for the path log.
 */
function explore<T>(
  body: () => T,
  mode: ExploreMode,
  leafOf: (value: T) => Leaf,
  maxBranches: number
): Exploration<T> {
  const cap = Math.max(1, Math.min(maxBranches, MaxBranchesCap))
  const stats = Fx.shared({
    forks: 0,
    resumes: 0,
    aborts: 0,
    finallyRuns: 0,
    catchRuns: 0,
    branches: 0,
    parses: 0,
    capped: false,
  })
  const log: SharedCell<ExplorationLog> = Fx.shared<ExplorationLog>({
    frames: [],
    frameTotal: 0,
    quantifierForks: 0,
    paths: [],
    pathTotal: 0,
    stride: 1,
    divergedAt: -1,
    reach: 0,
  })

  /** Logs one event of path `pathIndex` (0-based). */
  function recordFrame(
    kind: FrameKind,
    op: FrameOp,
    pathIndex: number,
    pos: number,
    label: string,
    alt: number,
    partition: string
  ): void {
    const step = log.value.frameTotal++
    if (log.value.frames.length < FrameLimit) {
      log.value.frames.push({
        step,
        kind,
        op,
        pathIndex,
        pos,
        label,
        alt,
        partition,
      })
    }
  }

  /**
   * Whether `candidate` represents its bucket better than `kept`: a first match always wins, and otherwise the path
   * that rewound deepest (smallest fork index) wins so sampling never hides deep rewinds.
   */
  function isDeeper(candidate: RegexPath, kept: RegexPath): boolean {
    if (mode === "first" && (candidate.matched || kept.matched)) return candidate.matched
    return candidate.fork >= 0 && (kept.fork < 0 || candidate.fork < kept.fork)
  }

  function recordPath(end: number, partition: string, matched: boolean): void {
    const pathIndex = log.value.pathTotal++
    log.value.reach = Math.max(log.value.reach, end)
    // Every path consumes its own fork so a sampled row never inherits a skipped path's shallower fork.
    const fork = log.value.divergedAt
    log.value.divergedAt = -1
    const row: RegexPath = { pathIndex, end, fork, partition, matched }
    const stride = log.value.stride
    const keptCount = log.value.paths.length
    const previous = keptCount > 0 ? log.value.paths[keptCount - 1] : undefined
    if (
      previous !== undefined &&
      Math.floor(previous.pathIndex / stride) === Math.floor(pathIndex / stride)
    ) {
      if (isDeeper(row, previous)) log.value.paths[keptCount - 1] = row
      return
    }
    log.value.paths.push(row)
    if (log.value.paths.length >= PathLimit) {
      // Merge adjacent buckets into pairs twice as wide, keeping the deeper rewind of each pair.
      const merged: Array<RegexPath> = []
      for (let bucketIndex = 0; bucketIndex < log.value.paths.length; bucketIndex += 2) {
        const first = log.value.paths[bucketIndex]
        const second = log.value.paths[bucketIndex + 1]
        if (first !== undefined) {
          merged.push(second !== undefined && isDeeper(second, first) ? second : first)
        }
      }
      log.value.paths = merged
      log.value.stride = stride * 2
    }
  }

  /** The first-match search is done: no other branch may run. */
  const done = () => mode === "first" && stats.value.parses > 0

  /** No more options may run: the first match is in, or the branch cap was hit. */
  function stopped(): boolean {
    if (done()) return true
    if (stats.value.branches < cap) return false
    stats.value.capped = true
    return true
  }

  function noteResume(
    pos: number,
    label: string,
    meta: ForkMeta | undefined,
    alt: number
  ): void {
    const op: ForkOp = meta?.op ?? "alternation"
    const partition = meta?.partition ?? ""
    stats.value.resumes++
    if (op === "quantifier") log.value.quantifierForks++
    const seen = log.value.divergedAt
    if (seen < 0 || pos < seen) log.value.divergedAt = pos
    recordFrame("resume", op, log.value.pathTotal, pos, label, alt, partition)
  }

  function noteCut(pos: number, label: string, tried: number, why: string): void {
    stats.value.aborts++
    recordFrame("cut", "abort", Math.max(0, log.value.pathTotal - 1), pos, label, tried, why)
  }

  /** A dead end: only this branch unwinds; sibling branches continue. */
  function noteDeadEnd(reason: string, pos: number, detail = ""): void {
    stats.value.aborts++
    stats.value.branches++
    recordFrame("abort", "abort", log.value.pathTotal, pos, reason, 0, detail)
    recordPath(pos, detail, false)
  }

  function noteMatch(leaf: Leaf): void {
    stats.value.parses++
    stats.value.branches++
    recordFrame("match", "match", log.value.pathTotal, leaf.end, "match", 0, leaf.partition)
    recordPath(leaf.end, leaf.partition, true)
  }

  const handler = Fx.handler(Parse, {
    choose: (count, label, pos, meta, k) => {
      stats.value.forks++
      const found: Array<T> = []
      let alt = 0
      // The rest of the parse, once per option: each its own world.
      for (; alt < count && !stopped(); alt++) {
        noteResume(pos, label, meta, alt)
        for (const value of k.resume(alt)) found.push(value)
      }
      if (alt < count) {
        // Options never tried unwind too: their finally blocks run.
        const why = done() ? "matched" : "branch_cap"
        noteCut(pos, label, alt, why)
        k.abort(why)
      }
      return found
    },
    fail: (reason, pos, detail, k) => {
      noteDeadEnd(reason, pos, detail)
      k.abort(reason)
      return []
    },
    return: (value: T): Array<T> => {
      noteMatch(leafOf(value))
      return [value]
    },
  })

  /** The parser, inside the cleanup a pruned branch still runs. */
  function guarded(): T {
    try {
      return body()
    } catch (error) {
      stats.value.catchRuns++
      throw error
    } finally {
      stats.value.finallyRuns++
    }
  }
  const results = Fx.use(handler).run(guarded)
  return {
    results,
    telemetry: { ...stats.value, depthCapped: false, maxBranches: cap },
    log: log.value,
  }
}

// ---- Syntax tree builders ---------------------------------------------------------------------------------------

function leafNode(label: string, word: string, at: number, fork: string | null): TreeNode {
  return { label, word, start: at, end: at + 1, fork, children: [] }
}

function phrase(label: string, children: ReadonlyArray<TreeNode>, fork: string | null): TreeNode {
  const first = children[0]
  const last = children[children.length - 1]
  const start = first === undefined ? 0 : first.start
  const end = last === undefined ? start : last.end
  return { label, word: null, start, end, fork, children }
}

function bracketOf(node: TreeNode): string {
  if (node.word === node.label) return node.word
  if (node.word !== null) return `[${node.label} ${node.word}]`
  return `[${node.label} ${node.children.map(bracketOf).join(" ")}]`
}

function levelsOf(node: TreeNode): number {
  let deepest = 0
  for (const child of node.children) {
    deepest = Math.max(deepest, levelsOf(child))
  }
  return deepest + 1
}

function wordsOf(node: TreeNode): Array<string> {
  if (node.word !== null) return [node.word]
  const words: Array<string> = []
  for (const child of node.children) words.push(...wordsOf(child))
  return words
}

/** Shared module contract for sibling guest files (never imported at runtime). */
export interface ParseCoreExports {
  readonly Parse: typeof Parse
  readonly DepthLimit: typeof DepthLimit
  readonly TreeLevels: typeof TreeLevels
  readonly ReadingLimit: typeof ReadingLimit
  readonly diagnose: typeof diagnose
  readonly isDiagnostic: typeof isDiagnostic
  readonly explore: typeof explore
  readonly leafNode: typeof leafNode
  readonly phrase: typeof phrase
  readonly bracketOf: typeof bracketOf
  readonly levelsOf: typeof levelsOf
  readonly wordsOf: typeof wordsOf
}
