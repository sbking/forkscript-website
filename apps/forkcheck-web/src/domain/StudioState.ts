import { UiStruct } from "@effect/ui"
/**
 * The studio's state Schemas and the pure functions over them: what a check run is, how its decision tree grows as
 * the user expands, inspects and probes it, and the small text helpers the views share.
 */
import {
  ActorFrame,
  type CheckOptionsInput,
  CheckResult,
  type Counterexample,
  ExpansionNode,
  findScenario,
  PrefixStats,
  ProbeResult,
  type Scenario,
  scenarios,
  SpineData,
  Strategy,
  type TraceEvent,
  Variant,
  variantOf,
} from "@forkscript-website/forkcheck-core"
import { Array as Arr, Hash, Option, Order, Record, Schema } from "effect"

export { Strategy, Variant }

export const Tab = Schema.Literals(["swimlane", "tree"])
export type Tab = typeof Tab.Type

export const TreeMode = Schema.Literals(["tree", "timeline"])
export type TreeMode = typeof TreeMode.Type

export const ThemeMode = Schema.Literals(["dark", "light"])
export type ThemeMode = typeof ThemeMode.Type

/** The rhythm grid overlay: off, the 24px baseline, or the 24×24 Swiss grid. */
export const RhythmGridMode = Schema.Literals(["off", "baseline", "swiss"])
export type RhythmGridMode = typeof RhythmGridMode.Type

export const nextRhythmGridMode = (mode: RhythmGridMode): RhythmGridMode =>
  mode === "off" ? "baseline" : mode === "baseline" ? "swiss" : "off"

/** A catalog scenario's id. Anything else in the URL decodes to the default scenario. */
export const ScenarioId = Schema.String.check(
  Schema.makeFilter((id: string) => Option.isSome(findScenario(id)) || `No scenario named "${id}"`)
)

export const defaultScenario: Scenario = scenarios[0]!

export const scenarioOf = (id: string): Scenario => Option.getOrElse(findScenario(id), () => defaultScenario)

/**
 * A model's source without its leading `import type { ... } from "..."` lines and the blank lines after them, so the
 * editor opens on the model itself. The model's `CheckAPI` parameter type needs no import: the ForkScript VM strips
 * types before it runs the model. Long comments and `m.assert` messages are wrapped to fit the editor (see
 * `wrapLongLines`). Idempotent: a clean source comes back unchanged.
 */
export const cleanModelSource = (source: string): string => {
  const lines = source.split("\n")
  let start = 0
  while (start < lines.length && /^\s*import\s+type\s*\{[^}]*\}\s*from\s*["'][^"']*["'];?\s*$/.test(lines[start]!))
    start++
  while (start > 0 && start < lines.length && lines[start]!.trim() === "") start++
  return wrapLongLines(lines.slice(start).map(renameModel)).join("\n")
}

/**
 * Catalog model functions whose names don't match their scenario's title, by the name the editor shows instead. The
 * `Cache Invalidation Race` model is `cacheStampede` in the catalog; the VM runs a model's default export whatever
 * its name, and the rename keeps every line where it was.
 */
export const MODEL_RENAMES: Readonly<Record<string, string>> = { cacheStampede: "cacheInvalidation" }

const renameModel = (line: string): string => {
  const match = /^export default function (\w+)\(/.exec(line)
  return match === null || !Object.hasOwn(MODEL_RENAMES, match[1]!)
    ? line
    : line.replace(match[1]!, MODEL_RENAMES[match[1]!]!)
}

/** The longest full-line `// ` comment the editor shows unwrapped: it fits the code column at 1280px wide. */
export const COMMENT_WRAP = 64
/** The longest template-literal line of an `m.assert` message the editor shows unwrapped. */
export const TEMPLATE_WRAP = 66

/**
 * A full-line `// ` comment longer than `COMMENT_WRAP`, wrapped at its spaces into `// ` lines at its indent: two
 * even lines when it fits in two, else as many full lines as it needs.
 */
const wrapComment = (line: string): ReadonlyArray<string> => {
  const match = /^(\s*)\/\/ (.*)$/.exec(line)
  if (match === null || line.length <= COMMENT_WRAP) return [line]
  const prefix = `${match[1]}// `
  // Two lines when it fits in two: broken where the halves come out most even, so neither is a stub.
  const words = match[2]!.split(" ")
  let best: ReadonlyArray<string> | null = null
  for (let i = 1; i < words.length; i++) {
    const pair = [prefix + words.slice(0, i).join(" "), prefix + words.slice(i).join(" ")]
    if (pair.some((part) => part.length > COMMENT_WRAP)) continue
    const longest = Math.max(pair[0]!.length, pair[1]!.length)
    if (best === null || longest < Math.max(best[0]!.length, best[1]!.length)) best = pair
  }
  if (best !== null) return best
  const wrapped: Array<string> = []
  let current = ""
  for (const word of match[2]!.split(" ")) {
    const next = current === "" ? word : `${current} ${word}`
    if (current !== "" && prefix.length + next.length > COMMENT_WRAP) {
      wrapped.push(prefix + current)
      current = word
    } else {
      current = next
    }
  }
  if (current !== "") wrapped.push(prefix + current)
  return wrapped
}

/**
 * A line holding one template literal longer than `TEMPLATE_WRAP`, split at a space in its text (never inside a
 * `${...}`) into two template literals joined by `+`: the same string, on two lines that fit. `null` when it has no
 * such space.
 */
const splitTemplate = (line: string, extraIndent: string): ReadonlyArray<string> | null => {
  const open = line.indexOf("`")
  const close = line.lastIndexOf("`")
  if (open < 0 || close <= open || line.slice(open + 1, close).includes("`")) return null
  const body = line.slice(open + 1, close)
  let depth = 0
  let parens = 0
  let best = -1
  // The last space that fits, preferring one outside a parenthesis in the text, so "(min v2)" stays whole.
  let bestOutside = -1
  for (let i = 0; i < body.length; i++) {
    if (body.startsWith("${", i)) depth++
    else if (body[i] === "}" && depth > 0) depth--
    else if (depth === 0 && body[i] === "(") parens++
    else if (depth === 0 && body[i] === ")" && parens > 0) parens--
    else if (body[i] === " " && depth === 0 && open + 1 + i + 1 + 3 <= TEMPLATE_WRAP) {
      best = i
      if (parens === 0) bestOutside = i
    }
  }
  if (bestOutside >= 0) best = bestOutside
  if (best < 0) return null
  const indent = /^\s*/.exec(line)![0] + extraIndent
  const head = `${line.slice(0, open + 1)}${body.slice(0, best + 1)}\` +`
  const tail = `${indent}\`${body.slice(best + 1)}${line.slice(close)}`
  const rest = tail.length > TEMPLATE_WRAP ? (splitTemplate(tail, "") ?? [tail]) : [tail]
  return [head, ...rest]
}

/**
 * Wraps the lines a bundled model would otherwise run past the editor's right edge: long full-line comments, and a
 * long template literal in an `m.assert(...)` or `m.step(...)` call, its message or its event. All stay the same
 * program: a comment is still a comment, and the message or event is still the same string. Every view reads the wrapped text, so line numbers agree.
 */
const wrapLongLines = (lines: ReadonlyArray<string>): ReadonlyArray<string> => {
  const out: Array<string> = []
  let inAssert = false
  const assertCall = /\b(?:check|model|m)\.assert\(/
  const stepCall = /\b(?:check|model|m)\.step\(/
  for (const line of lines) {
    const trimmed = line.trim()
    const opensAssert = assertCall.test(line)
    if (opensAssert && /\b(?:check|model|m)\.assert\($/.test(trimmed)) inAssert = true
    if (inAssert && trimmed.startsWith(")")) inAssert = false
    if (trimmed.startsWith("// ")) out.push(...wrapComment(line))
    else if ((inAssert || opensAssert) && line.length > TEMPLATE_WRAP) {
      out.push(
        ...(splitTemplate(line, opensAssert && !/\b(?:check|model|m)\.assert\($/.test(trimmed) ? "  " : "") ?? [line])
      )
    } else if (stepCall.test(line) && line.length > TEMPLATE_WRAP) {
      out.push(...(splitTemplate(line, "  ") ?? [line]))
    } else out.push(line)
  }
  return out
}

/**
 * The bundled source of a scenario's variant, as the editor shows it and every check runs it: `cleanModelSource`
 * of the catalog's text. The bundled check, the editor, the diff, the trace lines and the stack pins all read this
 * one text, so their line numbers agree.
 */
export const bundledSource = (id: string, variant: Variant): string =>
  cleanModelSource(variantOf(scenarioOf(id), variant).source)

export const counterpartOf = (variant: Variant): Variant => (variant === "buggy" ? "fixed" : "buggy")

/**
 * The search budget the editor's run bar sets. `findAll` keeps searching past the first counterexample, so every
 * failing path is counted and the decision tree can draw where failures concentrate.
 */
export const SearchOptions = Schema.Struct({
  strategy: Strategy,
  maxBranches: Schema.Int,
  maxDepth: Schema.Int,
  findAll: Schema.Boolean,
})
export type SearchOptions = typeof SearchOptions.Type

export const defaultSearchOptions: SearchOptions = { strategy: "bfs", maxBranches: 4096, maxDepth: 48, findAll: false }

/** How many counterexamples a Find All search keeps before it stops with `maxCounterexamples`. */
export const FIND_ALL_COUNTEREXAMPLES = 64

/** The engine's check options for a studio budget: a Find All search keeps up to 64 counterexamples. */
export const checkOptionsOf = (options: SearchOptions): CheckOptionsInput => ({
  strategy: options.strategy,
  maxBranches: options.maxBranches,
  maxDepth: options.maxDepth,
  ...(options.findAll ? { findAll: true, maxCounterexamples: FIND_ALL_COUNTEREXAMPLES } : {}),
})

/** Identifies one check: the source and the budget it ran with. Two runs with one fingerprint show the same tree. */
export const fingerprintOf = (source: string, options: SearchOptions): string =>
  `${options.strategy}:${options.maxBranches}:${options.maxDepth}:${options.findAll ? "all" : "first"}:${(
    Hash.string(source) >>> 0
  ).toString(36)}`

/** Playback speeds, as the speed button labels them (`0.5×`, `1×`, `2×`). */
export const PlaybackSpeed = Schema.Literals(["0.5", "1", "2"])
export type PlaybackSpeed = typeof PlaybackSpeed.Type

/** The speed button's cycle: `1× → 2× → 0.5× → 1×`. */
export const nextPlaybackSpeed = (speed: PlaybackSpeed): PlaybackSpeed =>
  speed === "1" ? "2" : speed === "2" ? "0.5" : "1"

/**
 * What a narrow screen shows under the verdict: the trace (the swimlane), the code, or the decision tree. A wide
 * screen shows the editor and the result side by side and ignores it.
 */
export const MobileView = Schema.Literals(["trace", "code", "tree"])
export type MobileView = typeof MobileView.Type

/** How long playback rests on each trace event at each speed. */
export const playbackIntervalMs: Record<PlaybackSpeed, number> = { "0.5": 1200, "1": 650, "2": 320 }

/** A check that couldn't produce a verdict, and the model line it points at when it points at one. */
export class CheckFailed extends Schema.TaggedError<CheckFailed, { readonly brand: unique symbol }>()("CheckFailed", {
  message: Schema.String,
  line: Schema.NullOr(Schema.Int),
}) {}

/**
 * A finished check as the studio shows it: the verdict, the path it opens on (the shortest counterexample, else the
 * first passing branch) replayed with every fork's options, and the top of the decision tree.
 */
export const StudioRun = Schema.Struct({
  fingerprint: Schema.String,
  /**
   * The model source it checked. A tree slice (a replayed path, an expansion, a probe) runs this source under this
   * fingerprint, so a slice can never pair one model's source with another run's fingerprint.
   */
  source: Schema.String,
  /** The budget it was checked with: a Find All run counts every failing path, a first-counterexample run doesn't. */
  options: SearchOptions,
  result: CheckResult,
  spine: Schema.NullOr(SpineData),
  nodes: Schema.Array(ExpansionNode),
})
export type StudioRun = typeof StudioRun.Type

/** The latest check the editor ran: its verdict, or why it has none. */
export const RunRecord = Schema.Struct({
  fingerprint: Schema.String,
  source: Schema.String,
  run: Schema.NullOr(StudioRun),
  failure: Schema.NullOr(Schema.Struct({ message: Schema.String, line: Schema.NullOr(Schema.Int) })),
})
export type RunRecord = typeof RunRecord.Type

/** A bounded search from one tree prefix, and the prefix it was rooted at. */
export const ProbeRecord = Schema.Struct({
  key: Schema.String,
  result: ProbeResult,
})
export type ProbeRecord = typeof ProbeRecord.Type

/** A tree camera: where the tree's origin sits in the viewport, and its scale. */
export const TreeCamera = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  scale: Schema.Finite,
})
export type TreeCamera = typeof TreeCamera.Type

/**
 * What the user has done to one run's decision tree: the nodes fetched so far (keyed by comma-joined branch path),
 * the subtrees they collapsed, the selected node and the path replayed to it, probe results, and the swimlane step.
 * It belongs to the run with `fingerprint`, and a new run starts from `initialExploration`. The camera is the
 * decision tree view's own state.
 */
export const Exploration = Schema.Struct({
  fingerprint: Schema.String,
  nodes: Schema.Record(Schema.String, ExpansionNode),
  collapsed: Schema.Array(Schema.String),
  selectedKey: Schema.String,
  spine: Schema.NullOr(SpineData),
  prefixStats: PrefixStats,
  probe: Schema.NullOr(ProbeRecord),
  selectedStep: Schema.Int,
})
export type Exploration = typeof Exploration.Type

export const emptyExploration: Exploration = {
  fingerprint: "",
  nodes: {},
  collapsed: [],
  selectedKey: "",
  spine: null,
  prefixStats: {},
  probe: null,
  selectedStep: 0,
}

// ---------------------------------------------------------------------------
// Branch paths and tree nodes
// ---------------------------------------------------------------------------

export const keyOfPath = (path: ReadonlyArray<number>): string => path.join(",")

export const pathOfKey = (key: string): ReadonlyArray<number> => (key === "" ? [] : key.split(",").map(Number))

export const parentKeyOf = (path: ReadonlyArray<number>): string | null =>
  path.length === 0 ? null : keyOfPath(path.slice(0, -1))

/** The key itself and every prefix of it, the root `""` included. */
export const ancestorsOfKey = (key: string): ReadonlySet<string> => {
  const keys = new Set([""])
  if (key === "") return keys
  const parts = key.split(",")
  for (let i = 1; i <= parts.length; i++) keys.add(parts.slice(0, i).join(","))
  return keys
}

export const isLeafKind = (kind: ExpansionNode["kind"]): boolean =>
  kind === "pass" || kind === "fail" || kind === "pruned" || kind === "truncated"

const lastIndex = (node: ExpansionNode): number => node.branchPath[node.branchPath.length - 1] ?? 0
export const byBranchIndex: Order.Order<ExpansionNode> = Order.mapInput(Order.Number, lastIndex)

/** Merges fetched nodes into the tree, keeping the richer of two descriptions of one node. */
export const mergeNodes = (
  nodes: Record.ReadonlyRecord<string, ExpansionNode>,
  incoming: ReadonlyArray<ExpansionNode>
): Record.ReadonlyRecord<string, ExpansionNode> => {
  const next: Record<string, ExpansionNode> = { ...nodes }
  for (const node of incoming) {
    const previous = next[node.key]
    next[node.key] =
      previous === undefined
        ? node
        : UiStruct.evolve(node, {
            kind: node.kind !== "pending" ? node.kind : previous.kind,
            prompt: node.prompt || previous.prompt,
            message: node.message || previous.message,
            edgeLabel: node.edgeLabel || previous.edgeLabel,
            actor: node.actor ?? previous.actor,
            isTrue: node.isTrue || previous.isTrue,
            isFalse: node.isFalse || previous.isFalse,
            childrenCount: Math.max(previous.childrenCount, node.childrenCount),
            expanded: previous.expanded || node.expanded,
          })
  }
  return next
}

/** Adds a replayed path to the tree: each fork with all its options, and the leaf it ended at. */
export const spliceSpine = (
  nodes: Record.ReadonlyRecord<string, ExpansionNode>,
  spine: SpineData
): Record.ReadonlyRecord<string, ExpansionNode> => {
  let next = nodes
  const known = (key: string) => next[key]
  for (const fork of spine.spine) {
    const key = keyOfPath(fork.prefixBefore)
    const existing = known(key)
    next = mergeNodes(next, [
      {
        key,
        parentKey: parentKeyOf(fork.prefixBefore),
        branchPath: fork.prefixBefore,
        depth: fork.prefixBefore.length,
        kind: fork.kind,
        edgeLabel: existing?.edgeLabel ?? "",
        prompt: fork.prompt,
        actor: existing?.actor ?? null,
        isTrue: existing?.isTrue ?? false,
        isFalse: existing?.isFalse ?? false,
        message: "",
        childrenCount: fork.options.length,
        expanded: true,
      },
    ])
    const pending = fork.options.flatMap((option): Array<ExpansionNode> => {
      const branchPath = [...fork.prefixBefore, option.index]
      const childKey = keyOfPath(branchPath)
      return known(childKey) !== undefined
        ? []
        : [
            {
              key: childKey,
              parentKey: key,
              branchPath,
              depth: branchPath.length,
              kind: "pending",
              edgeLabel: option.label,
              prompt: "",
              actor: option.actor,
              isTrue: option.isTrue,
              isFalse: option.isFalse,
              message: "",
              childrenCount: 0,
              expanded: false,
            },
          ]
    })
    next = mergeNodes(next, pending)
  }
  const terminal = spine.terminal
  const leafKey = keyOfPath(terminal.branchPath)
  const existing = known(leafKey)
  return mergeNodes(next, [
    {
      key: leafKey,
      parentKey: parentKeyOf(terminal.branchPath),
      branchPath: terminal.branchPath,
      depth: terminal.branchPath.length,
      kind: terminal.kind,
      edgeLabel: existing?.edgeLabel ?? "",
      prompt: "",
      actor: existing?.actor ?? null,
      isTrue: existing?.isTrue ?? false,
      isFalse: existing?.isFalse ?? false,
      message: terminal.message,
      childrenCount: 0,
      expanded: true,
    },
  ])
}

/** Where the trace on screen was recorded: the `explore` search itself (`search`) or a linear `inspectPath` replay (`inspect`). */
export type TraceSource = "search" | "inspect"

/**
 * The trace the swimlane shows together with where it came from: if the selected path matches a counterexample
 * recorded by `explore`, prefer that recorded trace (`source: "search"`) so VM Peek describes the `Search.branch`
 * execution that actually produced it; otherwise use the inspected spine's trace (`source: "inspect"`), which
 * `inspectPath` replayed linearly.
 */
export const activeTraceWithSourceOf = (
  exploration: Exploration,
  result: CheckResult | null
): { readonly trace: ReadonlyArray<TraceEvent>; readonly source: TraceSource } => {
  if (exploration.spine !== null) {
    const spine = exploration.spine
    const shownKey = keyOfPath(spine.terminal.branchPath)
    const recorded =
      spine.terminal.kind === "fail"
        ? result?.counterexamples.find(
            (counterexample) =>
              keyOfPath(counterexample.branchPath) === shownKey &&
              counterexample.message === spine.terminal.message &&
              counterexample.trace.length === spine.trace.length &&
              JSON.stringify(counterexample.trace) === JSON.stringify(spine.trace)
          )
        : undefined
    if (recorded !== undefined) return { trace: recorded.trace, source: "search" }
    return { trace: spine.trace, source: "inspect" }
  }
  const first = result?.counterexamples[0]
  return first !== undefined ? { trace: first.trace, source: "search" } : { trace: [], source: "search" }
}

/** The trace the swimlane shows: the recorded counterexample's when matched, else the selected path's. */
export const activeTraceOf = (exploration: Exploration, result: CheckResult | null): ReadonlyArray<TraceEvent> =>
  activeTraceWithSourceOf(exploration, result).trace

/** The branch path of the trace the swimlane shows: the selected path's, else the first counterexample's. */
export const activePathOf = (exploration: Exploration, result: CheckResult | null): ReadonlyArray<number> =>
  exploration.spine?.terminal.branchPath ?? result?.counterexamples[0]?.branchPath ?? []

/** The failing path the trace shows, when it shows one. */
export const activeFailureOf = (
  exploration: Exploration,
  result: CheckResult | null
): Counterexample | { readonly message: string; readonly decisions: ReadonlyArray<number> } | null => {
  if (exploration.spine !== null) {
    return exploration.spine.terminal.kind === "fail"
      ? { message: exploration.spine.terminal.message, decisions: exploration.spine.terminal.decisions }
      : null
  }
  return result?.counterexamples[0] ?? null
}

/**
 * How the trace on screen ended: on a failure, on a path that passed, where the search's budget (its depth or branch
 * limit) stopped it, or where `m.assume()` pruned it. Neither a bounded trace nor a pruned one reads as passing: the
 * search didn't see the first through, and the model itself discarded the second.
 */
export type TraceOutcome = "fail" | "pass" | "truncated" | "pruned"

export const traceOutcomeOf = (exploration: Exploration, result: CheckResult | null): TraceOutcome => {
  if (activeFailureOf(exploration, result) !== null) return "fail"
  if (exploration.spine?.terminal.kind === "pruned") return "pruned"
  // A path that ran to completion passed, even when the search as a whole stopped at its budget: the verdict says
  // the budget ran out, the trace says this path passed.
  if (exploration.spine?.terminal.kind === "pass") return "pass"
  if (exploration.spine?.terminal.kind === "truncated" || result?.status === "TRUNCATED") return "truncated"
  return "pass"
}

/**
 * Whether the path on screen is the run's first counterexample: the failure the search stopped on (or, under Find
 * All, the first it kept), rather than a failing leaf the user replayed from the tree after the search.
 */
export const isFirstSearchFailureOf = (exploration: Exploration, result: CheckResult | null): boolean => {
  const first = result?.counterexamples[0]?.branchPath
  return first !== undefined && keyOfPath(activePathOf(exploration, result)) === keyOfPath(first)
}

/** A run's tree as the studio first shows it: the top of the tree, with the opening path spliced in and selected. */
export const initialExploration = (run: StudioRun): Exploration => {
  const withSlice = mergeNodes({}, run.nodes)
  const nodes = run.spine === null ? withSlice : spliceSpine(withSlice, run.spine)
  const base = UiStruct.evolve(emptyExploration, {
    fingerprint: run.fingerprint,
    nodes,
    selectedKey: run.spine === null ? "" : keyOfPath(run.spine.terminal.branchPath),
    spine: run.spine,
    prefixStats: run.result.prefixStats,
  })
  return UiStruct.evolve(base, { selectedStep: Math.max(0, activeTraceOf(base, run.result).length - 1) })
}

/**
 * Whether `exploration` still draws `run`'s tree as it opened: no subtree collapsed and no node fetched beyond the
 * opening map and path. Selecting a node or stepping the trace leaves it so.
 */
export const isOpeningTree = (exploration: Exploration, run: StudioRun): boolean => {
  if (exploration.fingerprint !== run.fingerprint) return true
  if (exploration.collapsed.length > 0) return false
  const opening = initialExploration(run).nodes
  return Object.keys(exploration.nodes).every((key) => opening[key]?.expanded === exploration.nodes[key]!.expanded)
}

/** The exploration for `run`: the user's, when it belongs to this run, else a fresh one. */
export const explorationFor = (exploration: Exploration, run: StudioRun): Exploration =>
  exploration.fingerprint === run.fingerprint ? exploration : initialExploration(run)

/** Applies a replayed path: splices it into the tree, selects `selectKey`, and moves the swimlane to its end. */
export const applySpine = (exploration: Exploration, spine: SpineData, selectKey: string): Exploration =>
  UiStruct.evolve(exploration, {
    nodes: (nodes) => spliceSpine(nodes, spine),
    spine,
    selectedKey: selectKey,
    selectedStep: Math.max(0, spine.trace.length - 1),
  })

/**
 * Records a probe of the subtree under `key` for the inspector, and merges its outcome counts into the tree's. A
 * Find All run's counts already cover every path it searched, which a 400-branch probe can't improve: with `keepRun`,
 * the run's counts stay as they are (the heatmap with them), and the probe only fills in prefixes the run never
 * counted. Otherwise the probe's fresher counts win.
 */
export const applyProbe = (
  exploration: Exploration,
  key: string,
  result: ProbeResult,
  keepRun: boolean = false
): Exploration => {
  const stats = Record.filter(
    result.prefixStats,
    (_, statKey) => key === "" || statKey === key || statKey.startsWith(`${key},`)
  )
  return UiStruct.evolve(exploration, {
    prefixStats: (prefixStats) => Record.union(prefixStats, stats, (counted, probed) => (keepRun ? counted : probed)),
    probe: { key, result },
  })
}

export const childrenOf = (nodes: Record.ReadonlyRecord<string, ExpansionNode>, key: string): Array<ExpansionNode> =>
  Arr.sort(
    Record.values(nodes).filter((node) => node.parentKey === key),
    byBranchIndex
  )

export const isCollapsedNode = (exploration: Exploration, node: ExpansionNode): boolean =>
  !isLeafKind(node.kind) &&
  (exploration.collapsed.includes(node.key) || !node.expanded || childrenOf(exploration.nodes, node.key).length === 0)

// ---------------------------------------------------------------------------
// Source lines
// ---------------------------------------------------------------------------

/**
 * Remembers a pure function's last result, so a view that re-renders with unchanged text (a drag, a caret move)
 * doesn't recompute a diff or a highlight. One entry: the editor shows one source at a time.
 */
export const memoizeLast = <Args extends ReadonlyArray<string>, A>(f: (...args: Args) => A): ((...args: Args) => A) => {
  let last: { readonly args: Args; readonly value: A } | undefined
  return (...args) => {
    if (last !== undefined && last.args.length === args.length && last.args.every((arg, i) => arg === args[i])) {
      return last.value
    }
    const value = f(...args)
    last = { args, value }
    return value
  }
}

const isCommentLine = (line: string): boolean => /^\s*(?:\/\/|\/\*|\*)/.test(line)

/** A line that runs: neither blank nor a comment. */
export const isCodeLine = (line: string): boolean => line.trim() !== "" && !isCommentLine(line)

const indentOf = (line: string): number => line.length - line.trimStart().length

/**
 * 1-based line numbers of `current` that differ from `other`: a longest-common-subsequence line diff, plus the
 * statement a comment-only change sits on. Where `other` puts code in place of lines of `current` that are only
 * comments (a fix's guard where the buggy model's `// Bug:` note was), the change is to the statement after them: the
 * same text, but `other` runs it under that code. That statement is marked too, the first code line after the
 * comments in the same block, so the gutter never marks only a comment.
 */
export const changedLines = memoizeLast((current: string, other: string): ReadonlyArray<number> => {
  const a = current.split("\n").map((line) => line.trimEnd())
  const b = other.split("\n").map((line) => line.trimEnd())
  const table = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i]![j] = a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!)
    }
  }
  const changed = new Set<number>()
  // The run of unmatched lines being walked: where it starts in `current`, and whether `other` has code in it.
  let hunk: { readonly from: number; otherCode: boolean } | null = null
  const close = (end: number) => {
    const run = hunk
    hunk = null
    if (run === null || !run.otherCode || end === run.from || a.slice(run.from, end).some(isCodeLine)) return
    // The statement the comments sat on: still in their block (as deep as they are), and not the block's close.
    const next = a.findIndex((line, index) => index >= end && isCodeLine(line))
    if (next >= 0 && indentOf(a[next]!) >= indentOf(a[run.from]!) && !/^[}\])]/.test(a[next]!.trimStart())) {
      changed.add(next + 1)
    }
  }
  for (let i = 0, j = 0; i < a.length;) {
    if (j < b.length && a[i] === b[j]) {
      close(i)
      i++
      j++
    } else if (j < b.length && table[i]![j + 1]! > table[i + 1]![j]!) {
      hunk ??= { from: i, otherCode: false }
      if (isCodeLine(b[j]!)) hunk.otherCode = true
      j++
    } else {
      hunk ??= { from: i, otherCode: false }
      changed.add(i + 1)
      i++
    }
  }
  close(a.length)
  return [...changed].sort((x, y) => x - y)
})

const lineIndexOf = (lines: ReadonlyArray<string>, predicate: (line: string) => boolean): number => {
  const index = lines.findIndex(predicate)
  return index < 0 ? 0 : index + 1
}

/** The model line a tree node or trace event points at, or 0 when none matches. */
export const findSourceLine = (source: string, kind: string, text: string): number => {
  if (source === "") return 0
  const lines = source.split("\n")
  const receivers = receiversOf(source)
  const hasCall = (line: string, method: string): boolean => callPattern(receivers, method).test(line)
  if (kind === "choice" && text !== "") {
    const exact = lineIndexOf(lines, (line) => line.includes(text))
    if (exact > 0) return exact
    const words = text.split(/\s+/).slice(-2).join(" ")
    if (words.length >= 6) {
      const approx = lineIndexOf(
        lines,
        (line) => (hasCall(line, "maybe") || hasCall(line, "choose")) && line.includes(words)
      )
      if (approx > 0) return approx
    }
  }
  if (kind === "async") return lineIndexOf(lines, (line) => hasCall(line, "exploreAsync"))
  if (kind === "fail") return lineIndexOf(lines, (line) => hasCall(line, "assert"))
  if (kind === "step" && text !== "") {
    // A step's event text is a template literal in the model: match its longest literal run.
    const literal =
      text
        .split(/\$\{|\}|\d+/)
        .map((part) => part.trim())
        .sort((x, y) => y.length - x.length)[0] ?? ""
    if (literal.length >= 6) return lineIndexOf(lines, (line) => hasCall(line, "step") && line.includes(literal))
  }
  return 0
}

/**
 * The model line for one trace event, so a swimlane step highlights its source: the line the guest recorded for it
 * (the `m.*` call that produced it, or where a scheduled actor resumes), else a match in the source text for a trace
 * recorded without lines.
 */
export const sourceLineOfEvent = (source: string, event: TraceEvent | undefined): number => {
  if (event === undefined) return 0
  if (event.line !== undefined && event.line > 0) return event.line
  switch (event.kind) {
    case "choice":
      return findSourceLine(source, "choice", event.label)
    case "async":
      return findSourceLine(source, "async", "")
    case "assert":
      return findSourceLine(source, "fail", event.message)
    case "step":
      return findSourceLine(source, "step", event.event)
    case "schedule":
      return 0
  }
}

// ---------------------------------------------------------------------------
// Counts and lanes
// ---------------------------------------------------------------------------

export const formatCount = (n: number): string => {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 10_000) return `${Math.round(n / 1000)}k`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`
  return String(n)
}

export const laneTones = ["lane-0", "lane-1", "lane-2", "lane-3", "lane-4"] as const
export const laneColors = ["#8fb4ff", "#62c48d", "#edb04c", "#d396f0", "#f0896f"] as const

export const laneToneOf = (actors: ReadonlyArray<string>, actor: string | null): string => {
  const index = actor === null ? -1 : actors.indexOf(actor)
  return laneTones[Math.max(0, index) % laneTones.length]!
}

export const laneColorOf = (actors: ReadonlyArray<string>, actor: string | null): string => {
  const index = actor === null ? -1 : actors.indexOf(actor)
  return laneColors[Math.max(0, index) % laneColors.length]!
}

/** A trace event the swimlane numbers: an actor's logged step. Choices, schedules and asserts are unnumbered banners. */
export type NumberedStep = Extract<TraceEvent, { readonly kind: "step" }>

export const isNumberedStep = (event: TraceEvent): event is NumberedStep => event.kind === "step"

/**
 * The steps the swimlane numbers 1, 2, 3… on a trace, in order: every one, or those before `end` (a fork's
 * `traceIndex`, so a fork counts the steps that led to it). The inspector counts these too, so its step count is the
 * swimlane's last number.
 */
export const numberedStepsOf = (
  trace: ReadonlyArray<TraceEvent>,
  end: number = trace.length
): ReadonlyArray<NumberedStep> => trace.slice(0, end).filter(isNumberedStep)

/** The actors in order of their first step on a trace. */
export const actorsOfTrace = (trace: ReadonlyArray<TraceEvent>): ReadonlyArray<string> =>
  Arr.dedupe(trace.flatMap((event) => (isNumberedStep(event) ? [event.actor as string] : [])))

/**
 * The lane order the editor's pins and the inspector's stacks color by: the swimlane's lanes first, so an actor has
 * the same color everywhere, then any spawned actor that hasn't logged a step yet.
 */
export const laneActorsOf = (trace: ReadonlyArray<TraceEvent>, actors: ReadonlyArray<string>): ReadonlyArray<string> =>
  Arr.dedupe([...actorsOfTrace(trace), ...actors])

/**
 * An actor's frame as the stack pins and the inspector show it: exactly the guest's frame and its four statuses. The
 * guest records frames at each trace event and none after a path's last one, so the studio never guesses past them.
 */
export const StudioFrame = ActorFrame
export type StudioFrame = ActorFrame

/**
 * Every spawned actor's frame at a trace event, exactly as the guest recorded it there, statuses included. At a
 * scheduler pick the guest records the frames just before the picked actor resumes, so the picked actor still reads
 * as it was parked (`yielded`, say); the inspector marks it as the pick's actor beside that recorded status rather
 * than rewriting it.
 *
 * The last event of a path is no exception. The guest records nothing after it, so an actor recorded running there
 * stays running: the inspector labels those frames as the actors at that step, not as how the path ended.
 */
export const liveFramesAt = (trace: ReadonlyArray<TraceEvent>, step: number): ReadonlyArray<StudioFrame> =>
  trace[step]?.frames ?? []

/** The actor a scheduler pick resumes at a trace event, for the inspector to mark: `null` at any other event. */
export const scheduledActorAt = (trace: ReadonlyArray<TraceEvent>, step: number): number | null => {
  const event = trace[step]
  return event?.kind === "schedule" ? event.actorId : null
}

/**
 * How a failure event failed:
 *
 * - `assert`: an `m.assert` in the model;
 * - `check`: an `m.exploreAsync` check callback that returned a message;
 * - `deadlock`: the scheduler found every remaining actor blocked, none ready to run;
 * - `ambiguous`: a failure on a line holding more than one call that could have raised it, and the run doesn't say
 *   which: an `m.assert()` beside an `m.exploreAsync()` check, or a deadlock-worded failure, with an actor blocked,
 *   on a line that calls `m.join()` beside an `m.assert()`, or that calls an `m.exploreAsync()` check;
 * - `invariant`: another invariant check, when nothing says it was either of the first two.
 *
 * The guest records the line of the `m.*` call behind a failure. A failure on a line that calls `m.assert()` and
 * neither `m.join()` nor `m.exploreAsync()` is that assertion's, whatever its message says: a model may word its own
 * message like the scheduler's while a daemon is parked. Otherwise a deadlock is the scheduler's: its message opens
 * with the scheduler's own words (`DEADLOCK_PREFIX`) and it is recorded with at least one actor still blocked in
 * `m.waitUntil`, on a line with no `m.assert()` or `m.exploreAsync()` (its `m.join()`, or none at all). A failure
 * on a line holding more than one call that could have raised it is `ambiguous`, and the studio names none of them.
 * Otherwise the source line says which. A failure is put down to `m.exploreAsync` or `m.assert` only when the model
 * calls it.
 *
 * A call is found in a line's code, not a line comment, a block comment (one spanning lines too) or a string's
 * words, however it is spaced (`m.assert (`, `m . join(`), through optional chaining (`m?.assert(`) or bracket access
 * (`m["assert"](`), on `m` or on whatever name the model gives its `CheckAPI` parameter.
 */
export type FailureOrigin = "assert" | "check" | "deadlock" | "ambiguous" | "invariant"

/** How the guest's scheduler words a deadlock, before the blocked actors' names. */
export const DEADLOCK_PREFIX = "Deadlock: join() can't finish; blocked in waitUntil(...) forever:"

/** Whether a failure is the scheduler's deadlock: its own message, with an actor still blocked in `m.waitUntil`. */
export const isSchedulerDeadlock = (event: TraceEvent | undefined): boolean =>
  event !== undefined &&
  event.kind === "assert" &&
  event.message.startsWith(DEADLOCK_PREFIX) &&
  (event.frames ?? []).some((frame) => frame.status === "waiting")

/**
 * Each line of `source` as code alone: its line comment and every block comment dropped (one opened on an
 * earlier line, or left unclosed, included), while a comment marker inside a `'...'`, `"..."` or `` `...` `` literal
 * stays part of that literal. A template literal's `${...}` expressions are code, not words: each is lifted out of
 * the template, whose text closes before it and reopens after it, so `` `retry ${m.choose("flag", [1])}` `` keeps
 * the call `m.choose("flag", [1])` between two template-text segments, with any nested template, string, comment or
 * brace inside the expression read as code reads it. A template's text spanning lines is closed at each line's end
 * and reopened on the next, so every line's literals stay balanced for `withoutStrings`.
 */
const codeLinesOf = (source: string): Array<string> => {
  const lines: Array<string> = []
  let line = ""
  let quote: string | null = null
  let block = false
  // One entry per open `${...}`: how many of its own `{` are still unclosed.
  const expressions: Array<number> = []
  for (let at = 0; at < source.length; at++) {
    const char = source[at]!
    if (char === "\n") {
      // A quote or apostrophe literal ends with its line; a template's text carries on to the next.
      lines.push(quote === "`" ? `${line}\`` : line)
      line = quote === "`" ? "`" : ""
      if (quote !== "`") quote = null
    } else if (block) {
      if (char === "*" && source[at + 1] === "/") {
        block = false
        line += " "
        at++
      }
    } else if (quote === "`" && char === "$" && source[at + 1] === "{") {
      // The template's text so far closes; the expression is read as code until its own `}`.
      line += "` "
      quote = null
      expressions.push(0)
      at++
    } else if (quote !== null) {
      line += char
      if (char === "\\" && source[at + 1] !== undefined && source[at + 1] !== "\n") line += source[++at]
      else if (char === quote) quote = null
    } else if (char === "/" && source[at + 1] === "/") {
      while (at + 1 < source.length && source[at + 1] !== "\n") at++
    } else if (char === "/" && source[at + 1] === "*") {
      block = true
      at++
    } else if (char === "}" && expressions.length > 0 && expressions[expressions.length - 1] === 0) {
      // The `${...}` ends: its template's text reopens.
      expressions.pop()
      line += " `"
      quote = "`"
    } else {
      if (expressions.length > 0 && char === "{") expressions[expressions.length - 1]!++
      else if (expressions.length > 0 && char === "}") expressions[expressions.length - 1]!--
      if (char === '"' || char === "'" || char === "`") quote = char
      line += char
    }
  }
  lines.push(quote === "`" ? `${line}\`` : line)
  return lines
}

/** `code` with its string literals' contents blanked, so words in a message never read as a call. */
const withoutStrings = (code: string): string => code.replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, "$1$1")

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** The names a model calls the API by: `check`, `m`, and its `CheckAPI` parameter's own name. */
export const receiversOf = (source: string): ReadonlyArray<string> => {
  const names = new Set(["check", "m"])
  for (const match of source.matchAll(/([A-Za-z_$][\w$]*)\s*:\s*CheckAPI\b/g)) names.add(match[1]!)
  return [...names]
}

/** The primary CheckAPI handle name declared by `source`, defaulting to `check`. */
export const primaryReceiverOf = (source: string): string =>
  /([A-Za-z_$][\w$]*)\s*:\s*CheckAPI\b/.exec(source)?.[1] ?? "check"

/** Matches a call of `method` on one of `receivers`, however spaced, or through optional chaining (`m?.assert(`). */
const callPattern = (receivers: ReadonlyArray<string>, method: string): RegExp =>
  new RegExp(`(?<![\\w$.])(?:${receivers.map(escapeRegExp).join("|")})\\s*\\??\\.\\s*${method}\\s*(?:\\?\\.\\s*)?\\(`)

/** Which of the `m.*` calls behind a failure a piece of model code makes. */
const callsIn = (code: string, receivers: ReadonlyArray<string>) => {
  // String contents are blanked, but bracket access names its method in one: `m["assert"](` reads as `m.assert(`.
  const plain = withoutStrings(code.replace(/(?:\?\.)?\[\s*(["'`])(assert|join|exploreAsync)\1\s*\]/g, ".$2"))
  return {
    assert: callPattern(receivers, "assert").test(plain),
    join: callPattern(receivers, "join").test(plain),
    exploreAsync: callPattern(receivers, "exploreAsync").test(plain),
  }
}

/**
 * Which of `methods` the model's code on line `line` (1-based) calls on its `CheckAPI`, read as `failureOriginOf`
 * reads a failure's line: comments and string contents ignored, however the call is spaced or accessed. An unknown or
 * missing line calls none.
 */
export const lineCallsOf = <Method extends string>(
  source: string,
  line: number | undefined,
  methods: ReadonlyArray<Method>
): ReadonlySet<Method> => {
  const at = line !== undefined && line > 0 ? codeLinesOf(source)[line - 1] : undefined
  if (at === undefined) return new Set()
  const receivers = receiversOf(source)
  const names = methods.map(escapeRegExp).join("|")
  const plain = withoutStrings(at.replace(new RegExp(`(?:\\?\\.)?\\[\\s*(["'\`])(${names})\\1\\s*\\]`, "g"), ".$2"))
  return new Set(methods.filter((method) => callPattern(receivers, escapeRegExp(method)).test(plain)))
}

export const failureOriginOf = (
  event: TraceEvent | undefined,
  previous: TraceEvent | undefined,
  source: string
): FailureOrigin => {
  if (event === undefined || event.kind !== "assert") return "assert"
  const calls = lineCallsOf(source, event.line, ["assert", "join", "exploreAsync"])
  const lineHasAssert = calls.has("assert")
  const lineHasCheck = calls.has("exploreAsync")
  // An `m.assert()` and an `m.exploreAsync()` check on one line: either could have failed, and the run doesn't say which.
  if (lineHasAssert && lineHasCheck) return "ambiguous"
  // The model's own assertion, on a line with no `m.join()` the scheduler could have failed at, is always an
  // assertion: even one whose message copies the scheduler's words while a daemon is parked.
  if (lineHasAssert && !calls.has("join")) return "assert"
  // The scheduler's words with an actor blocked: its deadlock, unless the line also holds an `m.assert()` beside the
  // `m.join()`, or an `m.exploreAsync()` check, when either could have raised it and the run doesn't say which.
  if (isSchedulerDeadlock(event)) return lineHasAssert || lineHasCheck ? "ambiguous" : "deadlock"
  if (lineHasAssert) return "assert"
  if (lineHasCheck) return "check"
  const model = callsIn(codeLinesOf(source).join("\n"), receiversOf(source))
  if (previous?.kind === "async") {
    // Only attribute to `m.exploreAsync` when BOTH events carry the exact same positive source line; unlocated
    // destructured calls (`const { exploreAsync, assert } = m`) cannot be distinguished from a check callback.
    return typeof event.line === "number" && event.line > 0 && previous.line === event.line && !model.assert
      ? "check"
      : "invariant"
  }
  if (model.assert && model.exploreAsync) return "invariant"
  if (model.assert) return "assert"
  // An `m.exploreAsync` check failure always follows its own `async` event immediately; when a non-async event
  // precedes an unlocated failure, it cannot be attributed to an `m.exploreAsync` callback.
  if (model.exploreAsync && previous === undefined) return "check"
  return "invariant"
}

/**
 * What the swimlane's failure banner and the timeline's failing leaf call a failure, and the words its accessible
 * label opens with: an assertion only when the model's `m.assert` raised it, a deadlock only when the scheduler did,
 * and otherwise only that the branch failed.
 */
export const failureLabelOf = (origin: FailureOrigin): { readonly title: string; readonly label: string } => {
  switch (origin) {
    case "assert":
      return { title: "ASSERTION FAILED", label: "Assertion failed" }
    case "deadlock":
      return { title: "DEADLOCK", label: "Deadlock" }
    case "check":
    case "ambiguous":
    case "invariant":
      return { title: "BRANCH FAILED", label: "Branch failed" }
  }
}

/**
 * A failure's accessible label: `label`, then the failure's message, unless the message already opens with that
 * label (the scheduler's `Deadlock: ...`), so a screen reader announces it once.
 */
export const failureAriaLabelOf = (label: string, message: string): string =>
  message.startsWith(`${label}:`) ? message : `${label}: ${message}`
